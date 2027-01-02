import { Router, type Request } from 'express'
import { h, HttpError, rateLimit } from '../security.js'
import { getThumb, saveThumb, type DocRow, type Role } from '../documents.js'
import { compileTypst, jumpTypst, placementsTypst, jumpAvailable, citedKeys, BUSY, type CompileRequest } from '../compiler.js'
import { readDocument } from '../hocuspocus.js'
import { normaliseStyle } from '../citationStyles.js'
import { me, byUser, access, MAX_CONTENT } from './common.js'

/** Typst output: the live PDF preview and the first-page thumbnails shown in the file manager. */
export const render = Router()
const router = render

/** What to compile, from a request to render the text in someone's editor. */
async function toCompile(req: Request, { doc, role }: { doc: DocRow; role: Role }): Promise<CompileRequest> {
  const { content, citationStyle, useLibrary } = req.body as Record<string, unknown>
  if (typeof content !== 'string') throw new HttpError(400, 'content required')
  if (content.length > MAX_CONTENT) throw new HttpError(413, 'Document is too large to compile')
  const request: CompileRequest = { docId: doc.id, content, citationStyle: normaliseStyle(citationStyle), useLibrary: useLibrary !== false, userId: me(req).id }
  if (role !== 'viewer' || !request.useLibrary) return request
  // Compiling a citation reveals the reference behind it. Someone who cannot edit the document gets
  // only what the document itself cites, not whatever else they ask for from its authors' libraries.
  const saved = await readDocument(doc.id)
  const cited = citedKeys(saved.content)
  return { ...request, useLibrary: saved.useLibrary, withhold: [...citedKeys(content)].filter(key => !cited.has(key)).sort() }
}

router.post('/docs/:id/compile', rateLimit('compile', 90, 60_000, byUser), h(async (req, res) => {
  const result = await compileTypst(await toCompile(req, await access(req)))
  if (!result.ok) { res.status(result.error === BUSY ? 503 : 422).json({ error: result.error }); return }
  res.type('application/pdf').send(result.data)
}))

/** What is under a point on a page of the compiled document: a place in the source, a link, or nothing. */
router.post('/docs/:id/jump', rateLimit('jump', 120, 60_000, byUser), h(async (req, res) => {
  const request = await toCompile(req, await access(req))
  const { page, x, y } = req.body as Record<string, unknown>
  if (!Number.isInteger(page) || (page as number) < 1 || !Number.isFinite(x) || !Number.isFinite(y)) throw new HttpError(400, 'page, x and y required')
  if (!jumpAvailable()) throw new HttpError(501, 'Click-to-source is not installed on this server')
  try {
    res.json(await jumpTypst({ ...request, page: page as number, x: x as number, y: y as number }))
  } catch (e) {
    // Most often the document no longer compiles; the preview already says why.
    res.status(422).json({ error: (e as Error).message })
  }
}))

/** Where each part of the source is on the pages, so the preview can follow the cursor. */
router.post('/docs/:id/placements', rateLimit('placements', 90, 60_000, byUser), h(async (req, res) => {
  const request = await toCompile(req, await access(req))
  if (!jumpAvailable()) throw new HttpError(501, 'Click-to-source is not installed on this server')
  try {
    res.json({ placements: await placementsTypst(request) })
  } catch (e) {
    res.status(422).json({ error: (e as Error).message })
  }
}))

router.get('/docs/:id/thumbnail', h(async (req, res) => {
  const { doc } = await access(req)
  let thumb = await getThumb(doc.id)
  if (!thumb || thumb.version !== doc.updatedAt) {
    const { content, citationStyle, useLibrary } = await readDocument(doc.id)
    const result = await compileTypst({ docId: doc.id, content, citationStyle, useLibrary, format: 'png', userId: me(req).id })
    if (result.ok || result.error !== BUSY) await saveThumb(doc.id, doc.updatedAt, result.ok ? result.data : null)
    thumb = await getThumb(doc.id)
  }
  if (!thumb?.png) { res.status(404).end(); return }
  // The client asks for ?v=<updatedAt>, so a matching render can be cached for good.
  res.setHeader('Cache-Control', thumb.version === Number(req.query.v) ? 'private, max-age=31536000, immutable' : 'private, no-cache')
  res.type('image/png').send(thumb.png)
}))
