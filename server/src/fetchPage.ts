import http from 'http'
import https from 'https'
import { lookup as dnsLookup } from 'dns'
import { BlockList, isIP, type LookupFunction } from 'net'
import { createBrotliDecompress, createGunzip, createInflate } from 'zlib'
import type { Readable } from 'stream'
import { HttpError } from './security.js'

/**
 * Fetching a web page whose address came from a user. The server may sit next to things that user
 * must not reach (the database, cloud metadata, a router's admin page), so only public internet
 * addresses are ever connected to. The check is made on the address actually being connected to,
 * for every hop of a redirect, so neither DNS nor a redirect can point it somewhere else.
 */

const MAX_BYTES = 3 * 1024 * 1024
const MAX_REDIRECTS = 5
const TIMEOUT_MS = 10_000

const reserved = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) reserved.addSubnet(net, bits, 'ipv4')
// Within public IPv6 space: protocol assignments (including Teredo), documentation, and 6to4, which can wrap a private IPv4 address.
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) reserved.addSubnet(net, bits, 'ipv6')
const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')

export function isPublicAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return !reserved.check(address, 'ipv4')
  return family === 6 && globalV6.check(address, 'ipv6') && !reserved.check(address, 'ipv6')
}

class BlockedAddress extends Error {}

/** DNS lookup that refuses names leading anywhere but the public internet. */
const publicLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, found) => {
    if (err) { callback(err, '', 0); return }
    if (found.length === 0 || !found.every(a => isPublicAddress(a.address))) { callback(new BlockedAddress(), '', 0); return }
    if (options.all) callback(null, found)
    else callback(null, found[0].address, found[0].family)
  })
}

/** Parse a link typed or pasted by a user; `null` when it is not a web address. */
export function parseLink(text: string): URL | null {
  const t = text.trim()
  if (!t || t.length > 4000 || /\s/.test(t)) return null
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^[^/]*\.[^/]*:\d/.test(t) ? t : `https://${t}`)
    if (!/^https?:$/.test(url.protocol) || !/\.|^\[/.test(url.hostname)) return null
    return url
  } catch { return null }
}

function open(url: URL, signal: AbortSignal): Promise<http.IncomingMessage> {
  // An address written directly in the link never goes through DNS, so it is checked here.
  const literal = url.hostname.replace(/^\[|\]$/g, '')
  if (isIP(literal) && !isPublicAddress(literal)) throw new BlockedAddress()
  if (url.port || url.username || url.password) throw new BlockedAddress()
  return new Promise((resolve, reject) => {
    (url.protocol === 'https:' ? https : http).get(url, {
      agent: false, signal, lookup: publicLookup,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Folio reference lookup)',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
        'Accept-Language': 'en;q=0.9,*;q=0.5',
        'Accept-Encoding': 'gzip, br, deflate',
      },
    }, resolve).on('error', reject)
  })
}

async function readBody(res: http.IncomingMessage): Promise<Buffer> {
  const encoding = String(res.headers['content-encoding'] ?? '').toLowerCase().trim()
  const decoder = encoding === 'gzip' || encoding === 'x-gzip' ? createGunzip() : encoding === 'br' ? createBrotliDecompress() : encoding === 'deflate' ? createInflate() : null
  let body: Readable = res
  if (decoder) {
    res.on('error', e => decoder.destroy(e))
    body = res.pipe(decoder)
  }
  const chunks: Buffer[] = []
  let size = 0
  // Everything of interest is near the top, so an oversized page is cut short rather than refused.
  for await (const chunk of body as AsyncIterable<Buffer>) {
    chunks.push(chunk)
    if ((size += chunk.length) >= MAX_BYTES) break
  }
  return Buffer.concat(chunks).subarray(0, MAX_BYTES)
}

function decode(body: Buffer, contentType: string): string {
  const label = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1]
    ?? /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(body.subarray(0, 4096).toString('latin1'))?.[1] ?? 'utf-8'
  try { return new TextDecoder(label).decode(body) } catch { return new TextDecoder().decode(body) }
}

/** Fetch a public web page. Throws an HttpError worded for the user when it cannot be read. */
export async function fetchPage(link: URL): Promise<{ html: string; url: URL }> {
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  let url = link
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await open(url, signal)
      const status = res.statusCode ?? 0
      if (status >= 300 && status < 400 && res.headers.location) {
        res.destroy()
        url = new URL(res.headers.location, url)
        if (!/^https?:$/.test(url.protocol)) throw new BlockedAddress()
        continue
      }
      const type = String(res.headers['content-type'] ?? '')
      if (status !== 200) {
        res.destroy()
        throw new HttpError(422, status === 404 || status === 410 ? 'That page does not exist' : `That website would not let the page be read (it answered ${status})`)
      }
      if (type && !/html/i.test(type)) {
        res.destroy()
        throw new HttpError(422, /pdf/i.test(type) ? 'That link is a PDF, so its details cannot be read' : 'That link is not a web page')
      }
      try { return { html: decode(await readBody(res), type), url } } finally { res.destroy() }
    }
    throw new HttpError(422, 'That link redirects too many times')
  } catch (e) {
    if (e instanceof HttpError) throw e
    if (e instanceof BlockedAddress) throw new HttpError(422, 'That address cannot be looked up from this server')
    if (signal.aborted) throw new HttpError(422, 'That website took too long to answer')
    throw new HttpError(422, 'Could not reach that website')
  }
}
