import { db, newId, now, ms } from './db.js'
import { formatBibtex, type BibEntry } from './bibtex.js'
import { separateNames } from './names.js'

export interface Reference {
  id: string
  key: string
  type: string
  fields: Record<string, string>
  updatedAt: number
}

export const MAX_REFS = 10_000

type Row = { id: string; citeKey: string; type: string; fields: string; updatedAt: bigint }
const SELECT = { id: true, citeKey: true, type: true, fields: true, updatedAt: true } as const
const hydrate = (r: Row): Reference => ({ id: r.id, key: r.citeKey, type: r.type, fields: readFields(r.fields), updatedAt: ms(r.updatedAt) })

/** Stored fields, with the names told apart in those saved before the form did that. */
function readFields(json: string): Record<string, string> {
  const fields = JSON.parse(json) as Record<string, string>
  for (const name of ['author', 'editor']) if (fields[name]?.includes(',') || fields[name]?.includes(';')) fields[name] = separateNames(fields[name], false)
  return fields
}

/**
 * Bumped on every library change. Compile results depend on library contents,
 * so the compiler folds this into its cache key.
 */
let version = 0
const listeners: (() => void)[] = []
export const libraryVersion = (): number => version
export const onLibraryChange = (fn: () => void): void => { listeners.push(fn) }
const changed = () => { version++; listeners.forEach(fn => fn()) }

export async function listReferences(ownerId: string): Promise<Reference[]> {
  const rows = await db.ref.findMany({ where: { ownerId }, select: SELECT })
  // Case-insensitive by key, the same on every database.
  return rows.map(hydrate).sort((a, b) => a.key.toLowerCase().localeCompare(b.key.toLowerCase()) || a.key.localeCompare(b.key))
}
export const referenceCount = (ownerId: string): Promise<number> => db.ref.count({ where: { ownerId } })
export async function keyTaken(ownerId: string, key: string, exceptId?: string): Promise<boolean> {
  const row = await db.ref.findUnique({ where: { ownerId_citeKey: { ownerId, citeKey: key } }, select: { id: true } })
  return !!row && row.id !== exceptId
}

export async function createReference(ownerId: string, entry: BibEntry): Promise<Reference> {
  const at = now()
  const row = await db.ref.create({
    data: { id: newId(), ownerId, citeKey: entry.key, type: entry.type, fields: JSON.stringify(entry.fields), createdAt: at, updatedAt: at },
    select: SELECT,
  })
  changed()
  return hydrate(row)
}

export async function updateReference(ownerId: string, id: string, entry: BibEntry): Promise<Reference | null> {
  const { count } = await db.ref.updateMany({
    where: { ownerId, id },
    data: { citeKey: entry.key, type: entry.type, fields: JSON.stringify(entry.fields), updatedAt: now() },
  })
  if (count === 0) return null
  changed()
  return hydrate((await db.ref.findUnique({ where: { id }, select: SELECT }))!)
}

export async function deleteReference(ownerId: string, id: string): Promise<boolean> {
  const ok = (await db.ref.deleteMany({ where: { ownerId, id } })).count === 1
  if (ok) changed()
  return ok
}

/** Add many entries at once. Entries whose key already exists are replaced or skipped. */
export async function importReferences(ownerId: string, entries: BibEntry[], replace: boolean): Promise<{ added: number; updated: number; skipped: number }> {
  const result = { added: 0, updated: 0, skipped: 0 }
  await db.$transaction(async tx => {
    let room = MAX_REFS - await tx.ref.count({ where: { ownerId } })
    const at = now()
    const existing = new Map((await tx.ref.findMany({
      where: { ownerId, citeKey: { in: [...new Set(entries.map(e => e.key))] } }, select: { id: true, citeKey: true },
    })).map(r => [r.citeKey, r.id]))
    for (const e of entries) {
      const id = existing.get(e.key)
      const fields = JSON.stringify(e.fields)
      if (id) {
        if (!replace) { result.skipped++; continue }
        await tx.ref.update({ where: { id }, data: { citeKey: e.key, type: e.type, fields, updatedAt: at } })
        result.updated++
      } else if (room > 0) {
        const newRef = newId()
        await tx.ref.create({ data: { id: newRef, ownerId, citeKey: e.key, type: e.type, fields, createdAt: at, updatedAt: at } })
        existing.set(e.key, newRef) // a key repeated within the file updates the entry just added
        result.added++
        room--
      } else result.skipped++
    }
  }, { timeout: 120_000 })
  if (result.added || result.updated) changed()
  return result
}

export const exportBibtex = async (ownerId: string): Promise<string> => formatBibtex(await listReferences(ownerId))

// ── Resolution at compile time ───────────────────────────────────────────────

/**
 * Find library entries for the keys a document cites. The libraries of the
 * document's owner and of the editors it is shared with are searched, owner first,
 * so every collaborator gets the same result no matter who triggers the compile.
 * Only the cited entries are returned — the rest of anyone's library stays private.
 */
export async function resolveCitations(docId: string, keys: Iterable<string>): Promise<BibEntry[]> {
  const doc = await db.document.findUnique({
    where: { id: docId },
    select: { ownerId: true, members: { where: { role: 'editor' }, orderBy: { userId: 'asc' }, select: { userId: true } } },
  })
  if (!doc) return []
  const owners = [doc.ownerId, ...doc.members.map(m => m.userId)]
  const wanted = [...new Set(keys)].slice(0, 2000)
  if (wanted.length === 0) return []
  const rows = await db.ref.findMany({ where: { ownerId: { in: owners }, citeKey: { in: wanted } }, select: { ownerId: true, citeKey: true, type: true, fields: true } })
  // Earlier libraries in `owners` win when several define the same key.
  const rank = new Map(owners.map((id, i) => [id, i]))
  const best = new Map<string, (typeof rows)[number]>()
  for (const r of rows) {
    const current = best.get(r.citeKey)
    if (!current || rank.get(r.ownerId)! < rank.get(current.ownerId)!) best.set(r.citeKey, r)
  }
  return wanted.flatMap(key => {
    const r = best.get(key)
    return r ? [{ key: r.citeKey, type: r.type, fields: readFields(r.fields) }] : []
  })
}
