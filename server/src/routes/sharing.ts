import { Router } from 'express'
import { findUserByEmail } from '../auth.js'
import { h, HttpError, rateLimit } from '../security.js'
import { listMembers, setMember, removeMember, memberCount, keepDocument, MAX_MEMBERS } from '../documents.js'
import { reauthorize } from '../hocuspocus.js'
import { me, byUser, access, email } from './common.js'

/** Who can open a document. Every change drops live connections so new permissions apply immediately. */
export const sharing = Router()
const router = sharing

router.get('/docs/:id/members', h(async (req, res) => {
  const { doc, role } = await access(req)
  const { owner, members } = await listMembers(doc)
  // Someone who only has the link sees who is here, but not how to contact them.
  const invited = role === 'owner' || members.some(m => m.id === me(req).id)
  const shown = <P extends { email: string }>(person: P): P => (invited ? person : { ...person, email: '' })
  res.json({ owner: owner && shown(owner), members: members.map(shown), linkAccess: doc.linkAccess })
}))

router.put('/docs/:id/members', rateLimit('share', 60, 3600_000, byUser), h(async (req, res) => {
  const { doc } = await access(req, 'owner')
  const role = req.body.role
  if (role !== 'viewer' && role !== 'editor') throw new HttpError(400, 'Invalid role')
  const target = await findUserByEmail(email(req.body.email))
  if (!target) throw new HttpError(404, 'No account with that email — ask them to sign up first')
  if (target.id === doc.ownerId) throw new HttpError(400, 'That person already owns this document')
  if (await memberCount(doc.id) >= MAX_MEMBERS) throw new HttpError(400, 'This document has reached its sharing limit')
  await setMember(doc.id, target.id, role)
  await keepDocument(doc.id)
  reauthorize(doc.id)
  res.json(await listMembers(doc))
}))

router.delete('/docs/:id/members/:userId', h(async (req, res) => {
  const { doc, role } = await access(req)
  // Owners can remove anyone; other people can only remove themselves.
  if (role !== 'owner' && req.params.userId !== me(req).id) throw new HttpError(403, 'Only the owner can do that')
  await removeMember(doc.id, String(req.params.userId))
  reauthorize(doc.id)
  res.json({ ok: true })
}))
