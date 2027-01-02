import { Router, type Request } from 'express'
import { h, str, rateLimit } from '../security.js'
import { createFolder, deleteFolder, listFolders, moveFolder, ownFolder, renameFolder, MAX_FOLDER_NAME } from '../folders.js'
import { me, byUser } from './common.js'

/** The folders a user keeps their own documents in. Documents are moved with PATCH /docs/:id. */
export const folders = Router()

const nameOf = (v: unknown): string => str(typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : v, 'Name', 1, MAX_FOLDER_NAME)
const folderId = async (req: Request): Promise<string> => (await ownFolder(me(req).id, String(req.params.folderId)))!

folders.get('/folders', h(async (req, res) => {
  res.json({ folders: await listFolders(me(req).id) })
}))

folders.post('/folders', rateLimit('folders', 300, 3600_000, byUser), h(async (req, res) => {
  const parentId = await ownFolder(me(req).id, req.body.parentId ?? null)
  res.status(201).json({ folder: await createFolder(me(req).id, nameOf(req.body.name), parentId) })
}))

folders.patch('/folders/:folderId', h(async (req, res) => {
  const { name, parentId } = req.body as { name?: unknown; parentId?: unknown }
  const id = await folderId(req)
  if (name !== undefined) await renameFolder(me(req).id, id, nameOf(name))
  if (parentId !== undefined) await moveFolder(me(req).id, id, await ownFolder(me(req).id, parentId))
  res.json({ ok: true })
}))

folders.delete('/folders/:folderId', h(async (req, res) => {
  await deleteFolder(me(req).id, await folderId(req))
  res.json({ ok: true })
}))
