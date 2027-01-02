import * as Y from 'yjs'
import { changesBetween } from './mcp/text.js'

/** The parts of a tracked change (see Change in the client's useCollab.ts) that say where it is. */
interface Suggestion { status?: string; kind?: string; relStart?: unknown; relEnd?: unknown }

/**
 * Change the text to `content`, touching only what differs, so that everyone's cursor and the
 * suggestions elsewhere in the document stay where they are. Suggestions about text that is
 * replaced are removed: accepting or rejecting them would no longer make sense.
 */
export function restoreText(doc: Y.Doc, content: string): void {
  const text = doc.getText('content')
  const edits = changesBetween(text.toString(), content)
  const at = (position: unknown): number | undefined => {
    if (!position) return undefined
    try { return Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(position), doc)?.index }
    catch { return undefined } // written by a client, so it can be anything
  }
  const suggestions = doc.getArray<Suggestion | null>('changes')
  const obsolete: number[] = []
  suggestions.toArray().forEach((s, i) => {
    if (s?.status !== 'pending') return
    const start = at(s.relStart), end = at(s.relEnd ?? s.relStart)
    if (start === undefined || end === undefined) return
    const hit = s.kind === 'insert'
      ? edits.some(e => e.offset < end && e.offset + e.remove.length > start)
      : edits.some(e => e.offset <= start && e.offset + e.remove.length >= start)
    if (hit) obsolete.push(i)
  })
  for (const { offset, remove, insert } of edits.reverse()) {
    if (remove) text.delete(offset, remove.length)
    if (insert) text.insert(offset, insert)
  }
  for (const i of obsolete.reverse()) suggestions.delete(i, 1)
}
