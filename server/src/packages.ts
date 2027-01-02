import { typstVersion } from './compiler.js'

/**
 * The newest version of each package on Typst Universe, for telling people when a document imports
 * an older one. The whole list is fetched and looked through here, so which packages a document
 * uses is not sent anywhere. Nothing is fetched until a document that imports packages is opened.
 */

const INDEX_URL = 'https://packages.typst.org/preview/index.json'
/** How long a list is used before asking for a newer one (a short "not changed" answer, most of the time). */
const FRESH_MS = 60 * 60 * 1000
/** After failing, e.g. on a server without internet access. */
const RETRY_MS = 15 * 60 * 1000
const TIMEOUT_MS = 30_000

type Version = readonly [number, number, number]
const parse = (v: unknown): Version | null => {
  const m = typeof v === 'string' ? /^(\d{1,9})\.(\d{1,9})\.(\d{1,9})$/.exec(v) : null
  return m && [Number(m[1]), Number(m[2]), Number(m[3])]
}
const compare = (a: Version, b: Version): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

/** The newest version of each package that works with this Typst (any, if its own version is not known). */
export function newest(index: unknown, typst: string | null): Map<string, string> {
  const own = parse(typst)
  const found = new Map<string, Version>()
  if (!Array.isArray(index)) throw new Error('The package list is not a list')
  for (const entry of index as { name?: unknown; version?: unknown; compiler?: unknown }[]) {
    const version = parse(entry?.version)
    if (!version || typeof entry.name !== 'string') continue
    // The oldest Typst the package works with. Some leave out the last number ("0.13").
    const needs = parse(entry.compiler) ?? parse(`${entry.compiler}.0`)
    if (own && needs && compare(needs, own) > 0) continue
    const best = found.get(entry.name)
    if (!best || compare(version, best) > 0) found.set(entry.name, version)
  }
  return new Map([...found].map(([name, version]) => [name, version.join('.')]))
}

let list: Map<string, string> | null = null
let etag: string | null = null
let nextCheck = 0
let checking: Promise<void> | null = null

async function check(): Promise<void> {
  try {
    const res = await fetch(INDEX_URL, { headers: list && etag ? { 'If-None-Match': etag } : {}, signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (res.status === 304) await res.body?.cancel()
    else if (!res.ok) { await res.body?.cancel(); throw new Error(`it answered ${res.status}`) }
    else {
      list = newest(await res.json(), await typstVersion())
      etag = res.headers.get('etag')
    }
    nextCheck = Date.now() + FRESH_MS
  } catch (e) {
    nextCheck = Date.now() + RETRY_MS
    console.warn('[folio] could not check for new Typst packages:', (e as Error).message)
  }
}

/**
 * The newest version of each of these packages, leaving out unknown ones. An outdated list is used
 * as it is while a newer one is fetched; only the very first request has to wait for it.
 */
export async function latestVersions(names: string[]): Promise<Record<string, string>> {
  if (Date.now() >= nextCheck) checking ??= check().finally(() => { checking = null })
  if (!list) await checking
  const known = names.flatMap(name => { const v = list?.get(name); return v ? [[name, v] as const] : [] })
  return Object.fromEntries(known)
}
