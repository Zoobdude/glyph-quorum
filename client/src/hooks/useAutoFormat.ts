import { useEffect, useState } from 'react'
import * as monaco from 'monaco-editor'
import { formatEdit, formatterIfLoaded, loadFormatter } from '../lib/formatter'

const AUTO_FORMAT_KEY = 'folio-auto-format'
/** How long typing must pause before the lines just edited are tidied. */
const PAUSE_MS = 1500

/** The personal "Format as you type" setting, remembered in this browser. */
export function useAutoFormatSetting() {
  const [on, setOn] = useState(() => localStorage.getItem(AUTO_FORMAT_KEY) !== '0')
  useEffect(() => { localStorage.setItem(AUTO_FORMAT_KEY, on ? '1' : '0') }, [on])
  return [on, setOn] as const
}

/**
 * Tidies the code you edited once you pause. Only your own edits mark text for formatting, never a
 * collaborator's, and the line your cursor is on is left alone until you move off it, so a space you
 * have just typed is never taken away from under you. Undo and redo are not re-formatted.
 */
export function useAutoFormat(
  ed: monaco.editor.IStandaloneCodeEditor | null,
  onLocalEdit: (fn: (from: number, to: number) => void) => () => void,
  enabled: boolean,
) {
  useEffect(() => {
    const model = ed?.getModel()
    if (!ed || !model || !enabled) return
    loadFormatter().catch(() => {})

    // The region still to format, tracked through everyone's edits.
    const dirty = ed.createDecorationsCollection()
    const undoVersions = new Set<number>()
    let applying = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const schedule = (ms: number) => { if (timer) clearTimeout(timer); timer = setTimeout(run, ms) }

    function run() {
      timer = null
      const range = dirty.getRange(0)
      if (!range || model!.isDisposed()) return
      const api = formatterIfLoaded()
      if (!api) { loadFormatter().then(() => schedule(0), () => {}); return }
      if (ed!.getOption(monaco.editor.EditorOption.readOnly)) return
      let edit: monaco.languages.TextEdit | null
      try { edit = formatEdit(api, model!, range) }
      catch { return } // Syntax errors (often mid-typing): keep the region and try again later.
      if (!edit) { dirty.clear(); return }
      const line = ed!.hasTextFocus() ? ed!.getPosition()?.lineNumber : undefined
      if (line !== undefined && edit.range.startLineNumber <= line && line <= edit.range.endLineNumber) return
      applying = true
      try {
        ed!.pushUndoStop()
        ed!.executeEdits('auto-format', [{ range: edit.range, text: edit.text }])
        ed!.pushUndoStop()
      } finally { applying = false }
      dirty.clear()
    }

    const offLocal = onLocalEdit((from, to) => {
      if (applying) return
      const range = monaco.Range.fromPositions(model.getPositionAt(from), model.getPositionAt(to))
      const version = model.getVersionId()
      // The editor reports undo/redo after this runs; decide once both have.
      queueMicrotask(() => {
        if (undoVersions.delete(version)) return
        const prev = dirty.getRange(0)
        dirty.set([{ range: prev ? prev.plusRange(range) : range, options: { stickiness: monaco.editor.TrackedRangeStickiness.AlwaysGrowsWhenTypingAtEdges } }])
        schedule(PAUSE_MS)
      })
    })
    const content = ed.onDidChangeModelContent(e => {
      if (!e.isUndoing && !e.isRedoing) return
      // Undoing means "leave it as it was": forget what was waiting to be formatted.
      undoVersions.add(e.versionId)
      setTimeout(() => undoVersions.delete(e.versionId), 0)
      dirty.clear()
      if (timer) { clearTimeout(timer); timer = null }
    })
    let lastLine = ed.getPosition()?.lineNumber
    const cursor = ed.onDidChangeCursorPosition(e => {
      if (e.position.lineNumber === lastLine) return
      lastLine = e.position.lineNumber
      if (dirty.length && !timer) schedule(300)
    })
    const blur = ed.onDidBlurEditorText(() => { if (dirty.length) schedule(0) })

    return () => {
      if (timer) clearTimeout(timer)
      offLocal()
      content.dispose()
      cursor.dispose()
      blur.dispose()
      dirty.clear()
    }
  }, [ed, onLocalEdit, enabled])
}
