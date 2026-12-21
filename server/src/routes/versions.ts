import { Router, type Request } from 'express'
import { h, HttpError } from '../security.js'
import { listVersions, getVersion, snapshotVersion } from '../documents.js'
import { readDocument, editDocument } from '../hocuspocus.js'
import { me, access } from './common.js'

/** Version history: automatic text snapshots that can be previewed and restored. */
export const versions = Router()
const router = versions

const version = async (req: Request, docId: string) => {
  const v = /^\d{1,12}$/.test(String(req.params.version)) ? await getVersion(docId, Number(String(req.params.version))) : undefined
  if (!v) throw new HttpError(404, 'Version not found')
  return v
}

router.get('/docs/:id/versions', h(async (req, res) => {
  res.json({ versions: await listVersions((await access(req)).doc.id) })
}))

router.get('/docs/:id/versions/:version', h(async (req, res) => {
  res.json({ version: await version(req, (await access(req)).doc.id) })
}))

router.post('/docs/:id/versions/:version/restore', h(async (req, res) => {
  const { doc } = await access(req, 'editor')
  const v = await version(req, doc.id)
  // Keep what is about to be replaced, so a restore can itself be undone.
  await snapshotVersion(doc.id, (await readDocument(doc.id)).content, me(req).name, true)
  await editDocument(doc.id, me(req), y => {
    const text = y.getText('content')
    text.delete(0, text.length)
    text.insert(0, v.content)
  })
  res.json({ ok: true })
}))
