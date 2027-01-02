/**
 * Text helpers for the MCP tools: find the passages an assistant quotes, and
 * turn its replacements into the smallest edits that keep whole words, so a
 * proofreading fix shows up in the Changes panel as "+," rather than as a
 * rewritten sentence.
 */

export class ToolError extends Error {}

export interface EditRequest { find: string; replace: string; occurrence?: number }
/** `source` is the position of the request it came from. */
export interface PlannedEdit { index: number; remove: string; insert: string; source: number }

const preview = (s: string, n = 60) => JSON.stringify(s.length > n ? `${s.slice(0, n)}…` : s)

/** Where `find` occurs in `text`. It must occur exactly once unless `occurrence` (1-based) picks one. */
export function locate(text: string, find: string, occurrence?: number): number {
  if (!find) throw new ToolError('The text to find is empty. Quote the passage you mean exactly.')
  const hits: number[] = []
  for (let i = text.indexOf(find); i !== -1 && hits.length < Math.max(1000, occurrence ?? 0) && hits.length < 10_000; i = text.indexOf(find, i + 1)) hits.push(i)
  if (hits.length === 0) {
    throw new ToolError(`Not found: ${preview(find)}. Copy the text exactly as read_document shows it, without the line numbers.`)
  }
  if (occurrence !== undefined) {
    if (occurrence > hits.length) throw new ToolError(`${preview(find)} occurs ${hits.length} time(s), so there is no occurrence ${occurrence}.`)
    return hits[occurrence - 1]
  }
  if (hits.length > 1) {
    throw new ToolError(`${preview(find)} occurs ${hits.length} times. Quote more of the surrounding text, or set occurrence.`)
  }
  return hits[0]
}

const WORD = /[\p{L}\p{N}_]/u
const isWord = (c: string | undefined) => c !== undefined && WORD.test(c)
const isHighSurrogate = (s: string, i: number) => { const c = s.charCodeAt(i); return c >= 0xd800 && c <= 0xdbff }

/** True when a cut between s[i - 1] and s[i] would split a word or a surrogate pair. */
const splits = (s: string, i: number) => i > 0 && i < s.length && ((isWord(s[i - 1]) && isWord(s[i])) || isHighSurrogate(s, i - 1))

/** Trim the text `find` and `replace` share at either end, without cutting inside a word. */
export function narrow(find: string, replace: string): { offset: number; remove: string; insert: string } {
  const max = Math.min(find.length, replace.length)
  let p = 0
  while (p < max && find[p] === replace[p]) p++
  while (p > 0 && (splits(find, p) || splits(replace, p))) p--
  let s = 0
  while (s < max - p && find[find.length - 1 - s] === replace[replace.length - 1 - s]) s++
  while (s > 0 && (splits(find, find.length - s) || splits(replace, replace.length - s))) s--
  return { offset: p, remove: find.slice(p, find.length - s), insert: replace.slice(p, replace.length - s) }
}

const TOKEN = /[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu
const LINE = /[^\n]*\n|[^\n]+/g
/** Work allowed for telling words apart, for one edit and for all the edits of one request. */
const MAX_DIFF_CELLS = 4_000_000
const MAX_TOTAL_DIFF_CELLS = 12_000_000

/**
 * Split one replacement into the separate word-level changes it makes, so each can
 * be accepted or rejected on its own ("Teh results is" → "The results are" gives
 * "Teh"→"The" and "is"→"are"). Changes separated only by spaces or punctuation
 * are kept together, so a rewritten phrase stays one readable change.
 */
export function hunks(find: string, replace: string, budget = { cells: MAX_TOTAL_DIFF_CELLS }, token = TOKEN): { offset: number; remove: string; insert: string }[] {
  const outer = narrow(find, replace)
  const a = outer.remove.match(token) ?? [], b = outer.insert.match(token) ?? []
  const cells = a.length * b.length
  if (!cells || cells > Math.min(MAX_DIFF_CELLS, budget.cells)) return outer.remove || outer.insert ? [outer] : []
  budget.cells -= cells

  // Longest common subsequence of tokens, filled from the end.
  const w = b.length + 1, lcs = new Uint32Array((a.length + 1) * w)
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i * w + j] = a[i] === b[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1])
    }
  }
  type Hunk = { offset: number; remove: string; insert: string; gap: string }
  const out: Hunk[] = []
  let i = 0, j = 0, pos = outer.offset, gap = '', open: Hunk | null = null
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      if (open) { out.push(open); open = null; gap = '' }
      gap += a[i]; pos += a[i].length; i++; j++
      continue
    }
    open ??= { offset: pos, remove: '', insert: '', gap }
    if (j < b.length && (i === a.length || lcs[i * w + j + 1] >= lcs[(i + 1) * w + j])) open.insert += b[j++]
    else { open.remove += a[i]; pos += a[i].length; i++ }
  }
  if (open) out.push(open)

  const merged: Hunk[] = []
  for (const h of out) {
    const prev = merged[merged.length - 1]
    if (prev && h.gap.length < 8 && !WORD.test(h.gap)) {
      prev.remove += h.gap + h.remove
      prev.insert += h.gap + h.insert
    } else merged.push(h)
  }
  return merged.map(({ offset, remove, insert }) => ({ offset, remove, insert }))
}

/** The separate changes that turn one whole text into another: first told apart by line, then by word. In order. */
export function changesBetween(from: string, to: string): { offset: number; remove: string; insert: string }[] {
  const budget = { cells: MAX_TOTAL_DIFF_CELLS }
  return hunks(from, to, budget, LINE).flatMap(line => hunks(line.remove, line.insert, budget).map(h => ({ ...h, offset: line.offset + h.offset })))
}

/**
 * Resolve every edit against the same text (the one the assistant read), so the
 * order they are listed in does not matter. Edits that change nothing are dropped;
 * overlapping edits are refused. Returned in document order.
 */
export function planEdits(text: string, edits: EditRequest[]): PlannedEdit[] {
  const planned: PlannedEdit[] = []
  const budget = { cells: MAX_TOTAL_DIFF_CELLS }
  edits.forEach((e, n) => {
    try {
      const at = locate(text, e.find, e.occurrence)
      for (const { offset, remove, insert } of hunks(e.find, e.replace, budget)) planned.push({ index: at + offset, remove, insert, source: n })
    } catch (err) {
      if (err instanceof ToolError && edits.length > 1) throw new ToolError(`Edit ${n + 1}: ${err.message}`)
      throw err
    }
  })
  planned.sort((a, b) => a.index - b.index)
  for (let i = 1; i < planned.length; i++) {
    const prev = planned[i - 1]
    if (planned[i].index < prev.index + prev.remove.length || (planned[i].index === prev.index && !prev.remove && !planned[i].remove)) {
      throw new ToolError('Two of the edits overlap. Combine them into one edit.')
    }
  }
  return planned
}

/** Length of the text after applying the planned edits. */
export const resultLength = (text: string, edits: PlannedEdit[]) =>
  edits.reduce((n, e) => n + e.insert.length - e.remove.length, text.length)

/** 1-based line and column (as the editor counts them) of a character offset. */
export function position(text: string, index: number): { lineNumber: number; column: number } {
  let line = 1, start = 0
  for (let i = text.indexOf('\n'); i !== -1 && i < index; i = text.indexOf('\n', i + 1)) { line++; start = i + 1 }
  return { lineNumber: line, column: index - start + 1 }
}

/** Character offset of a 1-based line and column; clamped to the text. */
export function offsetOf(text: string, lineNumber: number, column: number): number {
  let start = 0
  for (let line = 1; line < lineNumber; line++) {
    const nl = text.indexOf('\n', start)
    if (nl === -1) return text.length
    start = nl + 1
  }
  const end = text.indexOf('\n', start)
  return Math.min(start + Math.max(0, column - 1), end === -1 ? text.length : end)
}

/** The text with each line prefixed by its number, for reading and quoting. */
export const numberLines = (text: string): string => {
  const lines = text.split('\n')
  const width = String(lines.length).length
  return lines.map((l, i) => `${String(i + 1).padStart(width)} | ${l}`).join('\n')
}

/** How the editor's Changes panel summarises an insertion or deletion. */
export const summarise = (sign: '+' | '-', text: string) => `${sign}${text.slice(0, 80).replace(/\n/g, '↵')}`
