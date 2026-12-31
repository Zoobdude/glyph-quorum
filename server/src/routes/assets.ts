import express, { Router, type Request } from 'express'
import { randomBytes } from 'crypto'
import { existsSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'fs'
import { extname, join } from 'path'
import { h, HttpError, rateLimit } from '../security.js'
import { getAssetsDir, touchAssets } from '../compiler.js'
import { keepDocument } from '../documents.js'
import { byUser, access } from './common.js'

/** Files uploaded to a document (images, bibliographies) that its Typst source can reference. */
export const assets = Router()
const router = assets

const ASSET_TYPES: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.bib': 'text/plain; charset=utf-8',
}
// Strict allow-list: no path separators, quotes or control characters can ever reach the filesystem or Typst source.
const ASSET_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,99}$/
const MAX_ASSET_BYTES = 20 * 1024 * 1024
/** Read in full by the server for every compile, unlike the other types. Thousands of references fit. */
const MAX_BIB_BYTES = 5 * 1024 * 1024
const MAX_ASSETS = 200
const MAX_DOC_BYTES = 250 * 1024 * 1024

function assetName(req: Request): string {
  return validName(req.params.name)
}

function validName(name: unknown): string {
  if (typeof name !== 'string') throw new HttpError(400, 'Missing file name')
  if (!ASSET_NAME_RE.test(name) || !(extname(name).toLowerCase() in ASSET_TYPES)) {
    throw new HttpError(400, 'Unsupported file. Use letters, numbers, spaces, dots, dashes; types: png, jpg, gif, webp, svg, pdf, bib.')
  }
  return name
}

function listAssets(docId: string): { name: string; size: number; modified: number }[] {
  const dir = getAssetsDir(docId)
  return readdirSync(dir)
    .filter(f => ASSET_NAME_RE.test(f) && extname(f).toLowerCase() in ASSET_TYPES)
    .map(f => { const s = statSync(join(dir, f)); return { name: f, size: s.size, modified: Math.round(s.mtimeMs) } })
    .sort((a, b) => a.name.localeCompare(b.name))
}

router.get('/docs/:id/assets', h(async (req, res) => {
  res.json({ files: listAssets((await access(req)).doc.id) })
}))

router.get('/docs/:id/assets/:name', h(async (req, res) => {
  const { doc } = await access(req)
  const name = assetName(req)
  // Uploaded files are untrusted (SVG can carry script): serve them inert.
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
  res.setHeader('Content-Type', ASSET_TYPES[extname(name).toLowerCase()])
  res.setHeader('Content-Disposition', `${req.query.download !== undefined ? 'attachment' : 'inline'}; filename="${name}"`)
  res.setHeader('Cache-Control', 'private, no-cache')
  res.sendFile(name, { root: getAssetsDir(doc.id), dotfiles: 'deny' }, err => {
    if (err && !res.headersSent) res.status(404).json({ error: 'File not found' })
  })
}))

router.put('/docs/:id/assets/:name',
  rateLimit('upload', 240, 60_000, byUser),
  express.raw({ type: () => true, limit: MAX_ASSET_BYTES }),
  h(async (req, res) => {
    const { doc } = await access(req, 'editor')
    const name = assetName(req)
    const body = req.body as unknown
    if (!Buffer.isBuffer(body) || body.length === 0) throw new HttpError(400, 'Empty upload')
    if (extname(name).toLowerCase() === '.bib' && body.length > MAX_BIB_BYTES) throw new HttpError(413, 'A .bib file can be at most 5 MB')

    const existing = listAssets(doc.id)
    // ?create: a new file only (e.g. a pasted image), never a silent replacement.
    if (req.query.create !== undefined && existing.some(f => f.name.toLowerCase() === name.toLowerCase())) {
      throw new HttpError(409, `A file called ${name} already exists`)
    }
    const others = existing.filter(f => f.name !== name)
    if (others.length >= MAX_ASSETS) throw new HttpError(400, `A document can hold at most ${MAX_ASSETS} files`)
    if (others.reduce((n, f) => n + f.size, 0) + body.length > MAX_DOC_BYTES) throw new HttpError(413, 'This document is out of storage space')

    // Write-then-rename so a compile never sees a half-written file.
    const dir = getAssetsDir(doc.id)
    const tmp = join(dir, `.upload-${randomBytes(6).toString('hex')}`)
    writeFileSync(tmp, body)
    renameSync(tmp, join(dir, name))
    touchAssets(doc.id)
    await keepDocument(doc.id)
    res.json({ ok: true, name })
  }))

/** Rename a file. The extension must stay the same, so its type (and how Typst reads it) cannot change. */
router.post('/docs/:id/assets/:name/rename', h(async (req, res) => {
  const { doc } = await access(req, 'editor')
  const from = assetName(req)
  const to = validName(req.body?.to)
  if (extname(to).toLowerCase() !== extname(from).toLowerCase()) throw new HttpError(400, 'A renamed file must keep its extension')
  const dir = getAssetsDir(doc.id)
  if (!existsSync(join(dir, from))) throw new HttpError(404, 'File not found')
  if (to !== from) {
    // Case-only renames are allowed; anything else must not overwrite an existing file.
    const clash = readdirSync(dir).some(f => f !== from && f.toLowerCase() === to.toLowerCase())
    if (clash) throw new HttpError(409, `A file called ${to} already exists`)
    renameSync(join(dir, from), join(dir, to))
    touchAssets(doc.id)
  }
  res.json({ ok: true, name: to })
}))

router.delete('/docs/:id/assets/:name', h(async (req, res) => {
  const { doc } = await access(req, 'editor')
  const path = join(getAssetsDir(doc.id), assetName(req))
  if (existsSync(path)) unlinkSync(path)
  touchAssets(doc.id)
  res.json({ ok: true })
}))
