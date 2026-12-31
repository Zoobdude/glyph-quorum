/** Where a line on the pages starts in the source: [offset, page (1-based), y of its baseline in pt], in source order. */
export type Placement = [offset: number, page: number, y: number]

/** A text the preview was made from, and where its parts are on the pages. */
export interface PlacementMap { compiled: string; placements: Placement[] }

/** Where the preview should be: a page (1-based) and a height on it in pt. A new object asks again. */
export interface PreviewTarget { page: number; y: number }

/**
 * Carry an offset in one version of a text over to another, which differs if anyone typed in between.
 * Offsets before or after the changed stretch move with it; inside it they go to its start.
 */
export function carryOffset(from: string, to: string, offset: number): number {
  if (from === to) return offset
  let prefix = 0
  const max = Math.min(from.length, to.length)
  while (prefix < max && from.charCodeAt(prefix) === to.charCodeAt(prefix)) prefix++
  let suffix = 0
  while (suffix < max - prefix && from.charCodeAt(from.length - 1 - suffix) === to.charCodeAt(to.length - 1 - suffix)) suffix++
  if (offset <= prefix) return offset
  if (offset >= from.length - suffix) return offset + to.length - from.length
  return prefix
}

/**
 * The place on the pages of an offset in the source: that of the text there, or else of whatever
 * comes before it (code that shows nothing itself, say). Null above the first thing on the pages.
 */
export function placeOf(placements: Placement[], offset: number): PreviewTarget | null {
  let low = 0
  let high = placements.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (placements[mid][0] <= offset) low = mid + 1
    else high = mid
  }
  return low ? { page: placements[low - 1][1], y: placements[low - 1][2] } : null
}
