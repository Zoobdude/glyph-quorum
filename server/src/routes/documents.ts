import { Router } from 'express'
import type { User } from '../auth.js'
import { h, str, HttpError, rateLimit } from '../security.js'
import {
  listDocuments, isListView, createDocument, cleanTitle, renameDocument, trashDocument, setLinkAccess,
  moveDocument, starDocument, markOpened, isStarred, deleteDocument, copyDocument, listMembers,
  keepDocument, discardStaleDrafts,
} from '../documents.js'
import { ownFolder } from '../folders.js'
import { touchAssets } from '../compiler.js'
import { hocuspocus, readDocument, editDocument, reauthorize } from '../hocuspocus.js'
import { me, byUser, access, MAX_CONTENT } from './common.js'

/** The file manager: list, create, open, rename, star, trash, delete and copy documents. */
export const documents = Router()
const router = documents

router.get('/docs', h(async (req, res) => {
  const view = req.query.view ?? 'mine'
  if (!isListView(view)) throw new HttpError(400, 'Unknown view')
  res.json({ docs: await listDocuments(me(req).id, view) })
}))

router.post('/docs', rateLimit('create', 120, 3600_000, byUser), h(async (req, res) => {
  const title = cleanTitle(typeof req.body.title === 'string' ? req.body.title : '')
  const content = typeof req.body.content === 'string' ? req.body.content : ''
  if (content.length > MAX_CONTENT) throw new HttpError(413, 'Document is too large')
  const folderId = await ownFolder(me(req).id, req.body.folderId ?? null)
  await discardStaleDrafts(me(req).id, id => hocuspocus.documents.has(id))
  const id = await createDocument(me(req).id, title, content.replace(/\r\n/g, '\n'), undefined,
    { draft: req.body.draft === true, template: req.body.template === true, folderId })
  res.status(201).json({ id })
}))

router.get('/docs/:id', h(async (req, res) => {
  const { doc, role } = await access(req)
  await markOpened(me(req).id, doc.id)
  const { owner } = await listMembers(doc)
  res.json({ doc: { ...doc, folderId: role === 'owner' ? doc.folderId : null, role, starred: await isStarred(me(req).id, doc.id), ownerName: (owner as User | undefined)?.name ?? '' } })
}))

router.patch('/docs/:id', h(async (req, res) => {
  const body = req.body as { title?: unknown; starred?: unknown; trashed?: unknown; linkAccess?: unknown; folderId?: unknown }
  const { doc } = await access(req)

  await keepDocument(doc.id)
  if (body.starred !== undefined) await starDocument(me(req).id, doc.id, body.starred === true)

  if (body.title !== undefined) {
    await access(req, 'editor')
    const title = cleanTitle(str(body.title, 'Title', 1, 200))
    await renameDocument(doc.id, title)
    // Mirror into the shared document so everyone with it open sees the new title immediately.
    await editDocument(doc.id, me(req), y => y.getMap('settings').set('title', title))
  }
  if (body.folderId !== undefined) {
    await access(req, 'owner')
    await moveDocument(doc.id, await ownFolder(me(req).id, body.folderId))
  }
  if (body.linkAccess !== undefined) {
    await access(req, 'owner')
    if (body.linkAccess !== 'none' && body.linkAccess !== 'viewer' && body.linkAccess !== 'editor') throw new HttpError(400, 'Invalid link access')
    await setLinkAccess(doc.id, body.linkAccess)
    reauthorize(doc.id)
  }
  if (body.trashed !== undefined) {
    await access(req, 'owner')
    await trashDocument(doc.id, body.trashed === true)
    reauthorize(doc.id)
  }
  res.json({ ok: true })
}))

router.delete('/docs/:id', h(async (req, res) => {
  const { doc } = await access(req, 'owner')
  reauthorize(doc.id)
  await deleteDocument(doc.id)
  touchAssets(doc.id)
  res.json({ ok: true })
}))

router.post('/docs/:id/copy', rateLimit('create', 120, 3600_000, byUser), h(async (req, res) => {
  const { doc } = await access(req)
  // `as`: 'template' saves this as one of my templates; 'document' starts a new document from a template.
  const { as, title } = req.body as { as?: unknown; title?: unknown; folderId?: unknown }
  const options =
    as === 'template' ? { template: true, title: cleanTitle(typeof title === 'string' ? title : doc.title) }
    : as === 'document' ? { draft: true, title: doc.title, folderId: await ownFolder(me(req).id, req.body.folderId ?? null) }
    : {}
  if (as === 'document') await discardStaleDrafts(me(req).id, id => hocuspocus.documents.has(id))
  res.status(201).json({ id: await copyDocument(doc, me(req).id, (await readDocument(doc.id)).state, options) })
}))
