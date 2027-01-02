import type { editor as MonacoEditor, IRange } from 'monaco-editor'

/** MIME type carried when a file tile in the sidebar is dragged onto the editor. */
export const ASSET_DRAG_TYPE = 'application/x-folio-asset'

export const isImageName = (name: string) => /\.(png|jpe?g|gif|webp|svg)$/i.test(name)

/** Typst markup that places an uploaded image as a numbered figure, with its caption still to be written. */
export const imageMarkup = (name: string) => `#figure(\n  image("${name}", width: 80%),\n  caption: [],\n)`

/**
 * Put images into the document as figures, on lines of their own, and the cursor in the first one's caption.
 * In a list item they are indented, so that they stay part of it.
 */
export function insertImages(ed: MonacoEditor.IStandaloneCodeEditor, range: IRange, names: string[]): void {
  const model = ed.getModel()
  if (!model || !names.length) return
  const before = model.getLineContent(range.startLineNumber).slice(0, range.startColumn - 1)
  const after = model.getLineContent(range.endLineNumber).slice(range.endColumn - 1)
  const [lead, indent, marker = ''] = /^(\s*)((?:[-+]|\d+\.)\s+)?/.exec(before)!
  const pad = indent + ' '.repeat(marker.length)
  const figures = names.map(imageMarkup).join('\n\n').replace(/\n(?=.)/g, `\n${pad}`)
  const text = (before.length > lead.length ? `\n${pad}` : '') + figures + (after.trim() ? `\n${pad}` : '')
  const caption = text.slice(0, text.indexOf('caption: [') + 'caption: ['.length).split('\n')
  ed.pushUndoStop()
  ed.executeEdits('insert-images', [{ range, text, forceMoveMarkers: true }])
  ed.pushUndoStop()
  // Named, as the preview does not follow the cursor when it is merely put somewhere ('api').
  ed.setPosition({ lineNumber: range.startLineNumber + caption.length - 1, column: caption[caption.length - 1].length + 1 }, 'insert-images')
  ed.revealPositionInCenterIfOutsideViewport(ed.getPosition()!)
  ed.focus()
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * After a file is renamed, point every string literal that names it ("old.png" or "./old.png")
 * at the new name. Edits go through the editor, so they sync to collaborators and can be undone.
 * Returns how many references were updated.
 */
export function renameReferences(ed: MonacoEditor.IStandaloneCodeEditor, from: string, to: string): number {
  const model = ed.getModel()
  if (!model || from === to) return 0
  const matches = model.findMatches(`"(\\./)?${escapeRegExp(from)}"`, false, true, true, null, true)
  if (!matches.length) return 0
  ed.pushUndoStop()
  ed.executeEdits('rename-asset', matches.map(m => ({ range: m.range, text: `"${m.matches?.[1] ?? ''}${to}"` })))
  ed.pushUndoStop()
  return matches.length
}

/** Split "photo.final.png" into ["photo.final", ".png"]. */
export function splitExtension(name: string): [string, string] {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
}
