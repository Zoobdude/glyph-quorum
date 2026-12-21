import type { editor as MonacoEditor } from 'monaco-editor'

/** MIME type carried when a file tile in the sidebar is dragged onto the editor. */
export const ASSET_DRAG_TYPE = 'application/x-folio-asset'

export const isImageName = (name: string) => /\.(png|jpe?g|gif|webp|svg)$/i.test(name)

/** Typst markup that places an uploaded image, centred. */
export const imageMarkup = (name: string) => `#align(center, image("${name}", width: 80%))`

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
