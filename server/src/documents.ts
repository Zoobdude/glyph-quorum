import * as Y from 'yjs'
import { cpSync, existsSync, readdirSync, renameSync, rmSync, readFileSync } from 'fs'
import { join } from 'path'
import { db, newId, ASSETS_DIR, DATA_DIR, now, ms, msOrNull, Prisma } from './db.js'

export type Role = 'owner' | 'editor' | 'viewer'
export type LinkAccess = 'none' | 'viewer' | 'editor'

export interface DocRow {
  id: string
  ownerId: string
  title: string
  linkAccess: LinkAccess
  createdAt: number
  updatedAt: number
  trashedAt: number | null
  template: boolean
}

type DocRecord = { id: string; ownerId: string; title: string; linkAccess: string; createdAt: bigint; updatedAt: bigint; trashedAt: bigint | null; template: boolean }
const DOC_SELECT = { id: true, ownerId: true, title: true, linkAccess: true, createdAt: true, updatedAt: true, trashedAt: true, template: true } as const
const toDoc = (d: DocRecord): DocRow => ({
  id: d.id, ownerId: d.ownerId, title: d.title, linkAccess: d.linkAccess as LinkAccess,
  createdAt: ms(d.createdAt), updatedAt: ms(d.updatedAt), trashedAt: msOrNull(d.trashedAt), template: d.template,
})

export const MAX_TITLE = 120
export const cleanTitle = (t: string): string => t.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAX_TITLE) || 'Untitled document'

// ── Access control ───────────────────────────────────────────────────────────

export const RANK: Record<Role, number> = { viewer: 1, editor: 2, owner: 3 }

/**
 * The single place that decides what a user may do with a document.
 * Returns null when the document does not exist or the user has no access
 * (callers answer 404 either way, so existence is not revealed).
 */
export async function getAccess(userId: string, docId: string): Promise<{ doc: DocRow; role: Role } | null> {
  const row = await db.document.findUnique({ where: { id: docId }, select: { ...DOC_SELECT, members: { where: { userId }, select: { role: true } } } })
  if (!row) return null
  const doc = toDoc(row)
  if (doc.ownerId === userId) return { doc, role: 'owner' }
  if (doc.trashedAt) return null // only the owner can see a trashed document
  const member = row.members[0]?.role as Role | undefined
  const link = doc.linkAccess === 'none' ? undefined : doc.linkAccess
  const role = member && link ? (RANK[member] >= RANK[link] ? member : link) : member ?? link
  return role ? { doc, role } : null
}

// ── Listing ──────────────────────────────────────────────────────────────────

const listInclude = (u: string) => ({
  owner: { select: { name: true } },
  userData: { where: { userId: u }, select: { starred: true, openedAt: true } },
  members: { where: { userId: u }, select: { role: true } },
}) satisfies Prisma.DocumentInclude

type ListRecord = DocRecord & { owner: { name: string }; userData: { starred: boolean; openedAt: bigint | null }[]; members: { role: string }[] }

function toListRow(u: string, d: ListRecord) {
  const mine = d.userData[0]
  const role: Role = d.ownerId === u ? 'owner' : d.members[0]?.role === 'editor' || d.linkAccess === 'editor' ? 'editor' : 'viewer'
  return { ...toDoc(d), ownerName: d.owner.name, starred: !!mine?.starred, openedAt: msOrNull(mine?.openedAt), role }
}

const own = (u: string): Prisma.DocumentWhereInput => ({ ownerId: u, trashedAt: null, draft: false, template: false })
// A document counts as "shared with me" if I was added by email, or I opened it through a share link.
const shared = (u: string): Prisma.DocumentWhereInput => ({
  ownerId: { not: u }, trashedAt: null, draft: false,
  OR: [
    { members: { some: { userId: u } } },
    { linkAccess: { not: 'none' }, userData: { some: { userId: u, openedAt: { not: null } } } },
  ],
})
const visible = (u: string): Prisma.DocumentWhereInput => ({ OR: [own(u), shared(u)] })

const LIST_VIEWS = ['mine', 'shared', 'starred', 'recent', 'trash', 'templates'] as const
export type ListView = typeof LIST_VIEWS[number]
export const isListView = (v: unknown): v is ListView => typeof v === 'string' && (LIST_VIEWS as readonly string[]).includes(v)

export async function listDocuments(u: string, view: ListView): Promise<ReturnType<typeof toListRow>[]> {
  const include = listInclude(u)
  const list = (where: Prisma.DocumentWhereInput, orderBy: Prisma.DocumentOrderByWithRelationInput) =>
    db.document.findMany({ where, orderBy, take: 500, include }).then(rows => rows.map(d => toListRow(u, d)))
  switch (view) {
    case 'mine': return list(own(u), { updatedAt: 'desc' })
    case 'shared': return list(shared(u), { updatedAt: 'desc' })
    case 'trash': return list({ ownerId: u, trashedAt: { not: null } }, { trashedAt: 'desc' })
    case 'templates': return list({ ownerId: u, template: true, draft: false, trashedAt: null }, { updatedAt: 'desc' })
    case 'starred': return list({ AND: [visible(u), { userData: { some: { userId: u, starred: true } } }] }, { updatedAt: 'desc' })
    case 'recent': {
      // Ordered by when *this* user opened each document, so start from their per-document rows.
      const rows = await db.docUser.findMany({
        where: { userId: u, openedAt: { not: null }, document: visible(u) },
        orderBy: { openedAt: 'desc' }, take: 60,
        select: { document: { include } },
      })
      return rows.map(r => toListRow(u, r.document))
    }
  }
}

// ── Create / update / delete ─────────────────────────────────────────────────

/** Build the initial Y.js state for a new document. */
function initialState(title: string, content: string): Buffer {
  const ydoc = new Y.Doc()
  ydoc.getMap('settings').set('title', title)
  if (content) ydoc.getText('content').insert(0, content)
  const state = Buffer.from(Y.encodeStateAsUpdate(ydoc))
  ydoc.destroy()
  return state
}

export interface NewDocOptions { draft?: boolean; template?: boolean }

export async function createDocument(ownerId: string, title: string, content = '', state?: Uint8Array, { draft = false, template = false }: NewDocOptions = {}): Promise<string> {
  const id = newId()
  const at = now()
  await db.document.create({
    data: { id, ownerId, title, draft, template, createdAt: at, updatedAt: at, state: { create: { state: bytes(state ?? initialState(title, content)) } } },
  })
  return id
}

/** Something was done with a draft, so it is a real document from now on. */
export async function keepDocument(docId: string): Promise<void> {
  await db.document.updateMany({ where: { id: docId, draft: true }, data: { draft: false } })
}

// Kept for a while rather than deleted on close, so reloading or going back still works.
const DRAFT_LIFETIME = 24 * 60 * 60 * 1000

/** Delete a user's drafts that were never changed. `isOpen` spares any still on someone's screen. */
export async function discardStaleDrafts(ownerId: string, isOpen: (docId: string) => boolean): Promise<void> {
  const rows = await db.document.findMany({ where: { ownerId, draft: true, createdAt: { lt: BigInt(Date.now() - DRAFT_LIFETIME) } }, select: { id: true } })
  for (const { id } of rows) if (!isOpen(id)) await deleteDocument(id)
}

/** Prisma wants a plain Uint8Array for Bytes columns. */
const bytes = (b: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(b)

export async function loadState(docId: string): Promise<Buffer | null> {
  const row = await db.docState.findUnique({ where: { docId } })
  return row ? Buffer.from(row.state) : null
}

export async function saveState(docId: string, state: Uint8Array): Promise<void> {
  await db.$transaction(async tx => {
    // The document may have been deleted while it was still open in memory.
    if ((await tx.document.updateMany({ where: { id: docId }, data: { updatedAt: now() } })).count === 0) return
    await tx.docState.upsert({ where: { docId }, create: { docId, state: bytes(state) }, update: { state: bytes(state) } })
  })
}

export async function renameDocument(docId: string, title: string): Promise<void> {
  await db.document.updateMany({ where: { id: docId, NOT: { title } }, data: { title } })
}
export async function trashDocument(docId: string, trashed: boolean): Promise<void> {
  await db.document.update({ where: { id: docId }, data: { trashedAt: trashed ? now() : null } })
}
export async function setLinkAccess(docId: string, linkAccess: LinkAccess): Promise<void> {
  await db.document.update({ where: { id: docId }, data: { linkAccess } })
}
export async function starDocument(userId: string, docId: string, starred: boolean): Promise<void> {
  await db.docUser.upsert({ where: { userId_docId: { userId, docId } }, create: { userId, docId, starred }, update: { starred } })
}
export async function markOpened(userId: string, docId: string): Promise<void> {
  const openedAt = now()
  await db.docUser.upsert({ where: { userId_docId: { userId, docId } }, create: { userId, docId, openedAt }, update: { openedAt } })
}
export async function isStarred(userId: string, docId: string): Promise<boolean> {
  return !!(await db.docUser.findUnique({ where: { userId_docId: { userId, docId } }, select: { starred: true } }))?.starred
}

export async function deleteDocument(docId: string): Promise<void> {
  await db.document.deleteMany({ where: { id: docId } }) // cascades to state, thumbnails, members, versions
  rmSync(join(ASSETS_DIR, docId), { recursive: true, force: true })
}

/** Copy a document (current state + assets) into a new one owned by `ownerId`. */
export async function copyDocument(source: DocRow, ownerId: string, liveState: Uint8Array | null,
  { title = cleanTitle(`Copy of ${source.title}`), ...options }: NewDocOptions & { title?: string } = {}): Promise<string> {
  const ydoc = new Y.Doc()
  const state = liveState ?? await loadState(source.id)
  if (state) Y.applyUpdate(ydoc, state)
  // A copy starts with a clean slate for review state.
  const settings = ydoc.getMap('settings')
  const fresh = new Y.Doc()
  fresh.getText('content').insert(0, ydoc.getText('content').toString())
  fresh.getMap('settings').set('title', title)
  if (settings.get('citationStyle')) fresh.getMap('settings').set('citationStyle', settings.get('citationStyle'))
  const dict = ydoc.getArray<string>('dictionary').toArray()
  if (dict.length) fresh.getArray<string>('dictionary').push(dict)
  const id = await createDocument(ownerId, title, '', Y.encodeStateAsUpdate(fresh), options)
  ydoc.destroy(); fresh.destroy()

  const from = join(ASSETS_DIR, source.id)
  if (existsSync(from)) cpSync(from, join(ASSETS_DIR, id), { recursive: true })
  return id
}

// ── Sharing ──────────────────────────────────────────────────────────────────

export const MAX_MEMBERS = 200

const PERSON = { id: true, name: true, email: true, color: true } as const

export async function listMembers(doc: DocRow) {
  const [owner, members] = await Promise.all([
    db.user.findUnique({ where: { id: doc.ownerId }, select: PERSON }),
    db.docMember.findMany({ where: { docId: doc.id }, orderBy: { user: { name: 'asc' } }, select: { role: true, user: { select: PERSON } } }),
  ])
  return { owner: owner ?? undefined, members: members.map(m => ({ ...m.user, role: m.role })) }
}
export const memberCount = (docId: string): Promise<number> => db.docMember.count({ where: { docId } })
export async function setMember(docId: string, userId: string, role: 'viewer' | 'editor'): Promise<void> {
  await db.docMember.upsert({ where: { docId_userId: { docId, userId } }, create: { docId, userId, role }, update: { role } })
}
export async function removeMember(docId: string, userId: string): Promise<void> {
  await db.docMember.deleteMany({ where: { docId, userId } })
}

// ── Thumbnails ───────────────────────────────────────────────────────────────

export async function getThumb(docId: string): Promise<{ version: number; png: Buffer | null } | undefined> {
  const row = await db.docThumb.findUnique({ where: { docId } })
  return row ? { version: ms(row.version), png: row.png ? Buffer.from(row.png) : null } : undefined
}
/** Record a render attempt. A failed render (png = null) keeps the previous image. */
export async function saveThumb(docId: string, version: number, png: Buffer | null): Promise<void> {
  const v = BigInt(version)
  await db.docThumb.upsert({
    where: { docId },
    create: { docId, version: v, png: png ? bytes(png) : null },
    update: png ? { version: v, png: bytes(png) } : { version: v },
  })
}

// ── Version history ──────────────────────────────────────────────────────────

const VERSION_INTERVAL = 10 * 60 * 1000
const MAX_VERSIONS = 60

/** Snapshot the text if it changed and enough time has passed since the last snapshot (or `force`). */
export async function snapshotVersion(docId: string, content: string, author: string, force = false): Promise<void> {
  const last = await db.docVersion.findFirst({ where: { docId }, orderBy: { id: 'desc' }, select: { createdAt: true, content: true } })
  if (last?.content === content) return
  if (!last && !content) return
  if (!force && last && Date.now() - ms(last.createdAt) < VERSION_INTERVAL) return
  await db.docVersion.create({ data: { docId, createdAt: now(), author: author.slice(0, 80), content } })
  const oldest = await db.docVersion.findFirst({ where: { docId }, orderBy: { id: 'desc' }, skip: MAX_VERSIONS, select: { id: true } })
  if (oldest) await db.docVersion.deleteMany({ where: { docId, id: { lte: oldest.id } } })
}

/** Metadata only: the text of each version is not read, just its length. */
export async function listVersions(docId: string) {
  const rows = await db.$queryRaw<{ id: number | bigint; createdAt: number | bigint; author: string; size: number | bigint }[]>`
    SELECT id, created_at AS "createdAt", author, LENGTH(content) AS size FROM doc_versions WHERE doc_id = ${docId} ORDER BY id DESC`
  return rows.map(r => ({ id: Number(r.id), createdAt: Number(r.createdAt), author: r.author, size: Number(r.size) }))
}
export async function getVersion(docId: string, id: number) {
  const v = await db.docVersion.findFirst({ where: { docId, id }, select: { id: true, createdAt: true, author: true, content: true } })
  return v ? { ...v, createdAt: ms(v.createdAt) } : undefined
}

// ── Legacy migration ─────────────────────────────────────────────────────────

/**
 * Earlier releases stored anonymous "rooms" as data/docs/<name>.bin with no owner.
 * The first account created on an upgraded server adopts them as its documents.
 */
export async function adoptLegacyRooms(ownerId: string): Promise<number> {
  const legacyDir = join(DATA_DIR, 'docs')
  if (!existsSync(legacyDir)) return 0
  let adopted = 0
  for (const file of readdirSync(legacyDir)) {
    if (!file.endsWith('.bin')) continue
    const name = file.slice(0, -4)
    try {
      const id = await createDocument(ownerId, cleanTitle(name), '', readFileSync(join(legacyDir, file)))
      const oldAssets = join(ASSETS_DIR, name)
      if (/^[a-z0-9-]+$/.test(name) && existsSync(oldAssets)) renameSync(oldAssets, join(ASSETS_DIR, id))
      adopted++
    } catch (e) {
      console.warn(`[folio] could not migrate legacy room "${name}":`, e)
    }
  }
  renameSync(legacyDir, join(DATA_DIR, 'docs.migrated'))
  rmSync(join(DATA_DIR, 'passwords.json'), { force: true })
  return adopted
}
