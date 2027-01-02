import { createHash, randomBytes, randomInt } from 'crypto'
import { readdirSync, statSync } from 'fs'
import { join } from 'path'
import { db, dialect, newId, ASSETS_DIR, now, ms, msOrNull } from './db.js'
import { signOutEverywhere, liveUserCount, type User } from './auth.js'
import { deleteDocument } from './documents.js'
import { hocuspocus, reauthorize } from './hocuspocus.js'

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

/** A random password that is easy to read out or type: 4 groups of 4 unambiguous characters (~80 bits). */
export function temporaryPassword(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  let out = ''
  for (let i = 0; i < 16; i++) out += alphabet[randomInt(alphabet.length)] + (i % 4 === 3 && i < 15 ? '-' : '')
  return out
}

// ── Users ────────────────────────────────────────────────────────────────────

export interface AdminUserRow extends Omit<User, 'spellLanguage'> {
  createdAt: number
  lastLoginAt: number | null
  disabledAt: number | null
  documents: number
  storage: number
}

export type UserRecord = Omit<User, 'spellLanguage'> & { disabledAt: number | null }

export async function getUser(id: string): Promise<UserRecord | undefined> {
  const u = await db.user.findUnique({ where: { id }, select: { id: true, email: true, name: true, color: true, role: true, disabledAt: true } })
  return u ? { ...u, role: u.role as User['role'], disabledAt: msOrNull(u.disabledAt) } : undefined
}
export const activeAdminCount = (): Promise<number> => db.user.count({ where: { role: 'admin', disabledAt: null } })

// Walking every asset folder is not free, so storage figures are cached briefly.
let storageCache: { at: number; byDoc: Map<string, number> } | null = null
function storageByDoc(): Map<string, number> {
  if (storageCache && Date.now() - storageCache.at < 60_000) return storageCache.byDoc
  const byDoc = new Map<string, number>()
  for (const dir of readdirSync(ASSETS_DIR)) {
    let total = 0
    try { for (const f of readdirSync(join(ASSETS_DIR, dir))) total += statSync(join(ASSETS_DIR, dir, f)).size } catch {}
    byDoc.set(dir, total)
  }
  storageCache = { at: Date.now(), byDoc }
  return byDoc
}

export async function listUsers(): Promise<AdminUserRow[]> {
  const byDoc = storageByDoc()
  const [users, docs] = await Promise.all([
    db.user.findMany({
      orderBy: { createdAt: 'asc' },
      select: { id: true, email: true, name: true, color: true, role: true, createdAt: true, lastLoginAt: true, disabledAt: true, _count: { select: { documents: true } } },
    }),
    db.document.findMany({ select: { id: true, ownerId: true } }),
  ])
  const byOwner = new Map<string, number>()
  for (const d of docs) byOwner.set(d.ownerId, (byOwner.get(d.ownerId) ?? 0) + (byDoc.get(d.id) ?? 0))
  return users.map(({ _count, ...u }) => ({
    ...u, role: u.role as User['role'], createdAt: ms(u.createdAt), lastLoginAt: msOrNull(u.lastLoginAt), disabledAt: msOrNull(u.disabledAt),
    documents: _count.documents, storage: byOwner.get(u.id) ?? 0,
  }))
}

export async function setRole(userId: string, role: User['role']): Promise<void> { await db.user.update({ where: { id: userId }, data: { role } }) }
export async function setName(userId: string, name: string): Promise<void> { await db.user.update({ where: { id: userId }, data: { name } }) }

export async function setDisabled(userId: string, disabled: boolean): Promise<void> {
  await db.user.update({ where: { id: userId }, data: { disabledAt: disabled ? now() : null } })
  if (disabled) await signOutEverywhere(userId)
}

/**
 * Delete an account. Its documents are either handed to `transferTo` or deleted with it.
 * Documents shared with the user simply lose that member.
 */
export async function deleteUser(userId: string, transferTo: string | null): Promise<{ transferred: number; deleted: number }> {
  await signOutEverywhere(userId)
  const owned = (await db.document.findMany({ where: { ownerId: userId }, select: { id: true } })).map(r => r.id)
  if (transferTo) {
    await db.$transaction([
      db.document.updateMany({ where: { ownerId: userId }, data: { ownerId: transferTo, folderId: null } }),
      // The new owner no longer needs to be a member of documents they now own.
      db.docMember.deleteMany({ where: { userId: transferTo, document: { ownerId: transferTo } } }),
      db.user.delete({ where: { id: userId } }),
    ])
    // Live editors re-connect and are re-authorised against the new owner.
    for (const id of owned) reauthorize(id)
    return { transferred: owned.length, deleted: 0 }
  }
  for (const id of owned) { reauthorize(id); await deleteDocument(id) }
  await db.user.delete({ where: { id: userId } })
  storageCache = null
  return { transferred: 0, deleted: owned.length }
}

// ── Overview ─────────────────────────────────────────────────────────────────

async function databaseBytes(): Promise<number> {
  const rows = dialect === 'postgres'
    ? await db.$queryRawUnsafe<{ bytes: bigint }[]>('SELECT pg_database_size(current_database()) AS bytes')
    : await db.$queryRawUnsafe<{ bytes: bigint }[]>('SELECT page_count * page_size AS bytes FROM pragma_page_count(), pragma_page_size()')
  return Number(rows[0]?.bytes ?? 0)
}

export async function overview() {
  const at = Date.now()
  const week = BigInt(at - 7 * 86400_000)
  const [users, admins, disabled, activeWeek, documents, trashed, editedWeek, sessions, database] = await Promise.all([
    db.user.count(),
    db.user.count({ where: { role: 'admin' } }),
    db.user.count({ where: { disabledAt: { not: null } } }),
    db.user.count({ where: { lastLoginAt: { gt: week } } }),
    db.document.count({ where: { trashedAt: null } }),
    db.document.count({ where: { trashedAt: { not: null } } }),
    db.document.count({ where: { updatedAt: { gt: week } } }),
    db.session.count({ where: { expiresAt: { gt: BigInt(at) } } }),
    databaseBytes(),
  ])
  let files = 0
  for (const v of storageByDoc().values()) files += v
  return {
    users, admins, disabled, activeWeek, documents, trashed, editedWeek, sessions,
    liveUsers: liveUserCount(),
    openDocuments: hocuspocus.getDocumentsCount(),
    storage: { database, files },
    database: dialect,
    uptime: Math.round(process.uptime()),
    version: process.env.npm_package_version ?? '0.1.0',
  }
}

// ── Invites ──────────────────────────────────────────────────────────────────

export interface Invite {
  id: string
  email: string | null
  role: User['role']
  createdBy: string | null
  createdAt: number
  expiresAt: number
  maxUses: number
  uses: number
  revokedAt: number | null
}

const INVITE_SELECT = {
  id: true, email: true, role: true, createdAt: true, expiresAt: true, maxUses: true, uses: true, revokedAt: true,
  creator: { select: { name: true } },
} as const
type InviteRow = { id: string; email: string | null; role: string; createdAt: bigint; expiresAt: bigint; maxUses: number; uses: number; revokedAt: bigint | null; creator: { name: string } | null }
const toInvite = ({ creator, ...i }: InviteRow): Invite => ({
  ...i, role: i.role as User['role'], createdBy: creator?.name ?? null,
  createdAt: ms(i.createdAt), expiresAt: ms(i.expiresAt), revokedAt: msOrNull(i.revokedAt),
})

async function pruneInvites() {
  try { await db.invite.deleteMany({ where: { expiresAt: { lt: BigInt(Date.now() - 30 * 86400_000) } } }) }
  catch (e) { console.warn('[folio] could not prune invites:', e) }
}
setInterval(pruneInvites, 3600_000).unref()

export async function createInvite(by: User, opts: { email: string | null; role: User['role']; days: number; maxUses: number }): Promise<{ invite: Invite; token: string }> {
  const token = randomBytes(24).toString('base64url')
  const at = Date.now()
  const row = await db.invite.create({
    data: {
      tokenHash: sha256(token), id: newId(), email: opts.email?.toLowerCase() ?? null, role: opts.role, createdBy: by.id,
      createdAt: BigInt(at), expiresAt: BigInt(at + opts.days * 86400_000), maxUses: opts.maxUses,
    },
    select: INVITE_SELECT,
  })
  return { token, invite: toInvite(row) }
}

export const listInvites = async (): Promise<Invite[]> =>
  (await db.invite.findMany({ orderBy: { createdAt: 'desc' }, take: 200, select: INVITE_SELECT })).map(toInvite)

export const revokeInvite = async (id: string): Promise<boolean> =>
  (await db.invite.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: now() } })).count === 1

/** Why an invite cannot be used, or null when it is valid (optionally for a specific email address). */
export function inviteProblem(invite: Invite | undefined, email?: string): string | null {
  if (!invite || invite.revokedAt) return 'This invite link is not valid. Ask an administrator for a new one.'
  if (invite.expiresAt < Date.now()) return 'This invite link has expired. Ask an administrator for a new one.'
  if (invite.uses >= invite.maxUses) return 'This invite link has already been used.'
  if (email && invite.email && invite.email.toLowerCase() !== email.toLowerCase()) return `This invite is for ${invite.email}.`
  return null
}

export async function findInvite(token: string): Promise<Invite | undefined> {
  if (token.length === 0 || token.length >= 100) return undefined
  const row = await db.invite.findUnique({ where: { tokenHash: sha256(token) }, select: INVITE_SELECT })
  return row ? toInvite(row) : undefined
}

/** Atomically take one use of an invite. Returns false if it was used up or revoked in the meantime. */
export const claimInvite = async (token: string): Promise<boolean> =>
  (await db.invite.updateMany({
    where: { tokenHash: sha256(token), uses: { lt: db.invite.fields.maxUses }, revokedAt: null, expiresAt: { gt: now() } },
    data: { uses: { increment: 1 } },
  })).count === 1

export async function releaseInvite(token: string): Promise<void> {
  await db.invite.updateMany({ where: { tokenHash: sha256(token), uses: { gt: 0 } }, data: { uses: { decrement: 1 } } })
}
