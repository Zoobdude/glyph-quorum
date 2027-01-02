import { Router, type Request } from 'express'
import { h, str, HttpError, rateLimit } from '../security.js'
import { copyDocument, cleanTitle } from '../documents.js'
import { listVersions, getVersion, currentVersion, nameVersion, countNamed, MAX_NAMED, MAX_VERSION_NAME } from '../versions.js'
import { readDocument, editDocument, restoreDocument } from '../hocuspocus.js'
import { me, byUser, access } from './common.js'

/**
 * Version history: see, name, copy and restore earlier versions of a document. For editors only:
 * text that was taken out before a document was shared is not for everyone it is shared with.
 */
export const versions = Router()
const router = versions

const version = async (req: Request, docId: string) => {
  const v = /^\d{1,9}$/.test(String(req.params.version)) ? await getVersion(docId, Number(String(req.params.version))) : undefined
  if (!v) throw new HttpError(404, 'Version not found')
  return v
}

const versionName = (v: unknown): string => str(v, 'Name', 1, MAX_VERSION_NAME).replace(/[\u0000-\u001f\u007f]/g, ' ')

const roomForName = async (docId: string) => {
  if (await countNamed(docId) >= MAX_NAMED) throw new HttpError(400, `A document can have up to ${MAX_NAMED} named versions. Remove a name you no longer need first.`)
}

const changes = rateLimit('versions', 60, 60_000, byUser)

/** `current` is the version the document is at now, or null if it has changed since the last one was saved. */
router.get('/docs/:id/versions', h(async (req, res) => {
  const { doc } = await access(req, 'editor')
  const [versions, current] = [await listVersions(doc.id), await currentVersion(doc.id, await readDocument(doc.id))]
  res.json({ versions, current: current?.id ?? null })
}))

/** Name the document as it is now. */
router.post('/docs/:id/versions', changes, h(async (req, res) => {
  const { doc } = await access(req, 'editor')
  const name = versionName(req.body.name)
  const find = async () => currentVersion(doc.id, await readDocument(doc.id))
  let current = await find()
  // Saving the document also brings its history up to date.
  if (!current) { await editDocument(doc.id, me(req), () => {}); current = await find() }
  if (!current) throw new HttpError(409, 'There is nothing to save yet, or the document is being changed right now. Try again.')
  if (current.name === null) await roomForName(doc.id)
  await nameVersion(doc.id, current.id, name)
  res.status(201).json({ id: current.id })
}))

router.get('/docs/:id/versions/:version', h(async (req, res) => {
  res.json({ version: await version(req, (await access(req, 'editor')).doc.id) })
}))

/** Name a version, or take its name away with null. */
router.patch('/docs/:id/versions/:version', changes, h(async (req, res) => {
  const { doc } = await access(req, 'editor')
  const v = await version(req, doc.id)
  const name = req.body.name === null ? null : versionName(req.body.name)
  if (name !== null && v.name === null) await roomForName(doc.id)
  await nameVersion(doc.id, v.id, name)
  res.json({ ok: true })
}))

router.post('/docs/:id/versions/:version/restore', changes, h(async (req, res) => {
  const { doc } = await access(req, 'editor')
  await restoreDocument(doc.id, me(req), await version(req, doc.id))
  res.json({ ok: true })
}))

/** Start a new document from a version. */
router.post('/docs/:id/versions/:version/copy', rateLimit('create', 120, 3600_000, byUser), h(async (req, res) => {
  const { doc } = await access(req, 'editor')
  const v = await version(req, doc.id)
  const { state } = await readDocument(doc.id)
  res.status(201).json({ id: await copyDocument(doc, me(req).id, state, { title: cleanTitle(`Copy of ${doc.title}`), version: v }) })
}))
