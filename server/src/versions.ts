import type * as Y from 'yjs'
import { db, ms, msOrNull } from './db.js'
import { normaliseStyle } from './citationStyles.js'

/**
 * Version history. A version is the document as it was at the end of a stretch of editing: while the
 * stretch lasts its version is kept up to date, and once it is over the version stays as it is.
 *
 * A new one is started after ten minutes, and also, whatever the time, around anything that someone
 * may want to go back to before: an AI assistant's edits, a restore, or much of the text being deleted.
 */

export interface Author { name: string; color: string; agent?: true }
/** What a version holds. Versions from before settings were kept have null for them. */
export interface Snapshot { content: string; citationStyle: string | null; useLibrary: boolean | null }
/** A state the document went through, waiting to be saved. */
interface Step extends Snapshot { authors: Author[]; at?: number; restoredFrom?: number }

const STRETCH = 10 * 60 * 1000
export const MAX_NAMED = 100
export const MAX_VERSION_NAME = 80

// ── Following the changes to an open document ────────────────────────────────

interface Tracker { steps: Step[]; authors: Map<string, Author> }
const trackers = new WeakMap<Y.Doc, Tracker>()

export const snapshotOf = (doc: Y.Doc): Snapshot => {
  const settings = doc.getMap('settings')
  return { content: doc.getText('content').toString(), citationStyle: normaliseStyle(settings.get('citationStyle')), useLibrary: settings.get('useLibrary') !== false }
}

interface EditContext { user?: { id: string; name: string; color: string }; agent?: boolean }

/** Start following a document just loaded, last changed at `changedAt`. */
export function trackDocument(doc: Y.Doc, changedAt: number): void {
  const authors = new Map<string, Author>()
  // How it is now is where the last stretch of editing ended, which may not have been saved as a version
  // (a new document made from a template, or one last changed by an older release of Folio).
  trackers.set(doc, { steps: [{ ...snapshotOf(doc), authors: [], at: changedAt }], authors })

  const edited = (transaction: Y.Transaction) => {
    const origin = transaction.origin as { context?: EditContext; connection?: { context?: EditContext } } | null
    const context = origin?.connection?.context ?? origin?.context
    if (!context?.user || authors.size >= 20) return
    const { id, name, color } = context.user
    authors.set(`${id}:${name}`, { name: name.slice(0, 80), color, ...(context.agent && { agent: true as const }) })
  }
  doc.getText('content').observe((_, transaction) => edited(transaction))
  doc.getMap('settings').observe((event, transaction) => {
    if (event.keysChanged.has('citationStyle') || event.keysChanged.has('useLibrary')) edited(transaction)
  })
}

const take = (doc: Y.Doc, tracker: Tracker): Step => {
  const step = { ...snapshotOf(doc), authors: [...tracker.authors.values()] }
  tracker.authors.clear()
  return step
}

/** Make sure the document as it is at this moment ends up in the history, whatever happens to it next. */
export function keepState(doc: Y.Doc, restoredFrom?: number): void {
  const tracker = trackers.get(doc)
  if (tracker) tracker.steps.push({ ...take(doc, tracker), restoredFrom })
}

/** Save what an open document has been through since the last time. Calls for one document must not overlap. */
export async function saveVersions(docId: string, doc: Y.Doc): Promise<void> {
  const tracker = trackers.get(doc)
  if (!tracker) return
  const steps = [...tracker.steps.splice(0), take(doc, tracker)]
  while (steps.length) {
    try { await record(docId, steps[0]) }
    catch (e) { tracker.steps.unshift(...steps); throw e }
    steps.shift()
  }
}

// ── Saving versions ──────────────────────────────────────────────────────────

const sameAs = (a: Snapshot, b: Snapshot): boolean => a.content === b.content &&
  (a.citationStyle === null || a.citationStyle === b.citationStyle) && (a.useLibrary === null || a.useLibrary === b.useLibrary)

/** Whether a good part of the text is gone: not moved elsewhere or added to, but deleted or written over. */
export function losesMuch(before: string, after: string): boolean {
  const max = Math.min(before.length, after.length)
  let start = 0
  while (start < max && before[start] === after[start]) start++
  let end = 0
  while (end < max - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  if (before.length - start - end < before.length / 4) return false
  const left = new Map<string, number>()
  for (const word of after.slice(start, after.length - end).match(/\S+/g) ?? []) left.set(word, (left.get(word) ?? 0) + 1)
  let words = 0, length = 0
  for (const word of before.slice(start, before.length - end).match(/\S+/g) ?? []) {
    const n = left.get(word) ?? 0
    if (n) left.set(word, n - 1)
    else { words++; length += word.length + 1 }
  }
  return words >= 20 && length > before.length / 4
}

const parseAuthors = (json: string | null, fallback: string): Author[] => {
  if (json !== null) try { return JSON.parse(json) as Author[] } catch { /* fall through */ }
  return fallback ? [{ name: fallback, color: '' }] : []
}
const byAgent = (authors: Author[]) => authors.some(a => a.agent)

async function record(docId: string, step: Step): Promise<void> {
  const last = await db.docVersion.findFirst({ where: { docId }, orderBy: { id: 'desc' } })
  if (last ? sameAs(last, step) : !step.content) return
  const at = BigInt(step.at ?? Date.now())
  const data = {
    createdAt: at, content: step.content, size: step.content.length, citationStyle: step.citationStyle, useLibrary: step.useLibrary,
  }
  const sign = (authors: Author[]) => ({ author: authors.map(a => a.name).join(', ').slice(0, 80), authors: JSON.stringify(authors) })

  if (last && last.startedAt !== null && last.name === null && last.restoredFrom === null && step.restoredFrom === undefined) {
    const before = parseAuthors(last.authors, last.author)
    // Without authors, it is how the document was before anyone here changed it.
    if (before.length && ms(at) - ms(last.startedAt) < STRETCH && byAgent(before) === byAgent(step.authors) && !losesMuch(last.content, step.content)) {
      const authors = [...before, ...step.authors.filter(a => !before.some(b => b.name === a.name && b.color === a.color))].slice(0, 20)
      // Unless it was given a name in the meantime: then it stays as it is.
      const { count } = await db.docVersion.updateMany({ where: { id: last.id, name: null }, data: { ...data, ...sign(authors) } })
      if (count) return
    }
  }
  await db.docVersion.create({
    data: { docId, startedAt: at, restoredFrom: step.restoredFrom === undefined ? null : BigInt(step.restoredFrom), ...data, ...sign(step.authors) },
  })
  await thinOut(docId)
}

const HOUR = 60 * 60 * 1000, DAY = 24 * HOUR
const MAX_VERSIONS = 1000
/** In characters, for all the versions of a document together. */
const MAX_TOTAL_SIZE = 50_000_000

/**
 * Which versions to delete, given all of a document's, newest first. Every version of the last two days
 * is kept, then the last of each hour for two months, then the last of each day. Named ones always stay.
 */
export function surplus(versions: { id: number; createdAt: number; name: string | null; size: number }[], today = Date.now()): number[] {
  const drop: number[] = []
  let slot = '', kept = 0, size = 0
  versions.forEach((v, i) => {
    const age = today - v.createdAt
    const own = age < 2 * DAY ? `${v.id}` : age < 60 * DAY ? `h${Math.floor(v.createdAt / HOUR)}` : `d${Math.floor(v.createdAt / DAY)}`
    if (v.name !== null) { size += v.size; return }
    if (i > 0 && (own === slot || kept >= MAX_VERSIONS || size + v.size > MAX_TOTAL_SIZE)) { drop.push(v.id); return }
    slot = own
    kept++
    size += v.size
  })
  return drop
}

async function thinOut(docId: string): Promise<void> {
  const all = await db.docVersion.findMany({ where: { docId }, orderBy: { id: 'desc' }, select: { id: true, createdAt: true, name: true, size: true } })
  const drop = surplus(all.map(v => ({ ...v, createdAt: ms(v.createdAt) })))
  for (let i = 0; i < drop.length; i += 500) await db.docVersion.deleteMany({ where: { docId, name: null, id: { in: drop.slice(i, i + 500) } } })
}

// ── Reading and naming ───────────────────────────────────────────────────────

const INFO = { id: true, createdAt: true, author: true, authors: true, name: true, restoredFrom: true } as const
const toInfo = (v: { id: number; createdAt: bigint; author: string; authors: string | null; name: string | null; restoredFrom: bigint | null }) => ({
  id: v.id, createdAt: ms(v.createdAt), name: v.name, restoredFrom: msOrNull(v.restoredFrom),
  authors: parseAuthors(v.authors, v.author).map(({ name, color }) => ({ name, color })),
})

/** Newest first, without their text. */
export async function listVersions(docId: string) {
  return (await db.docVersion.findMany({ where: { docId }, orderBy: { id: 'desc' }, select: INFO })).map(toInfo)
}

export async function getVersion(docId: string, id: number) {
  const v = await db.docVersion.findFirst({ where: { docId, id }, select: { ...INFO, content: true, citationStyle: true, useLibrary: true } })
  return v ? { ...toInfo(v), content: v.content, citationStyle: v.citationStyle, useLibrary: v.useLibrary } : undefined
}

/** The newest version, if that is how the document still is. */
export async function currentVersion(docId: string, current: Snapshot) {
  const v = await db.docVersion.findFirst({ where: { docId }, orderBy: { id: 'desc' } })
  return v && sameAs(v, current) ? { id: v.id, name: v.name } : undefined
}

export const countNamed = (docId: string): Promise<number> => db.docVersion.count({ where: { docId, name: { not: null } } })
export async function nameVersion(docId: string, id: number, name: string | null): Promise<void> {
  await db.docVersion.updateMany({ where: { docId, id }, data: { name } })
}
