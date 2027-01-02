import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import * as monaco from 'monaco-editor'
import { visibleArea } from '../lib/viewport'
import { addToDictionary, correctionsFor, ignoreWord, issueAt, type SpellIssue } from '../lib/spellcheck'
import { MenuItem } from './ui'

/** How far a finger or the mouse may move, in pixels, for it to still be a tap rather than a drag. */
const TAP_SLOP = 8

/**
 * Corrections for a misspelled word, opened by tapping, clicking or right-clicking it.
 *
 * The editor keeps the focus throughout: typing carries on as if the menu were not there, which closes it,
 * and an on-screen keyboard stays where it is. That keyboard opening also moves the text, often because of
 * the very tap that opened the menu, so the menu follows its word.
 */
export function SpellMenu({ editor: ed }: { editor: monaco.editor.IStandaloneCodeEditor }) {
  const [issue, setIssue] = useState<SpellIssue | null>(null)
  const close = useCallback(() => setIssue(null), [])

  useEffect(() => {
    const el = ed.getContainerDomNode()
    const find = (e: MouseEvent): SpellIssue | null => {
      const target = ed.getTargetAtClientPoint(e.clientX, e.clientY)
      if (target?.type !== monaco.editor.MouseTargetType.CONTENT_TEXT) return null
      if (ed.getOption(monaco.editor.EditorOption.readOnly)) return null
      return issueAt(ed.getModel()!, target.position)
    }
    let start: { x: number; y: number } | null = null
    const down = (e: PointerEvent) => {
      start = e.isPrimary && e.button === 0 && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey ? { x: e.clientX, y: e.clientY } : null
    }
    const up = (e: PointerEvent) => {
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) <= TAP_SLOP) setIssue(find(e))
      start = null
    }
    const menu = (e: MouseEvent) => {
      const found = find(e)
      if (!found) return
      e.preventDefault()
      setIssue(found)
    }
    el.addEventListener('pointerdown', down, true)
    el.addEventListener('pointerup', up, true)
    el.addEventListener('contextmenu', menu, true)
    return () => {
      el.removeEventListener('pointerdown', down, true)
      el.removeEventListener('pointerup', up, true)
      el.removeEventListener('contextmenu', menu, true)
    }
  }, [ed])

  return issue && <Corrections key={`${issue.lineNumber}:${issue.startColumn}:${issue.word}`} ed={ed} issue={issue} onClose={close} />
}

function Corrections({ ed, issue, onClose }: { ed: monaco.editor.IStandaloneCodeEditor; issue: SpellIssue; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [found, setFound] = useState<string[] | null>(null)
  /** The word, wherever other people's edits move it. */
  const word = useRef<monaco.editor.IEditorDecorationsCollection | null>(null)

  useEffect(() => {
    let current = true
    correctionsFor(issue.word).then(words => { if (current) setFound(words) })
    return () => { current = false }
  }, [issue.word])

  const place = useCallback(() => {
    const menu = ref.current, editor = ed.getDomNode(), range = word.current?.getRange(0)
    const at = range && ed.getScrolledVisiblePosition(range.getStartPosition())
    if (!menu || !editor || !at) return
    const box = editor.getBoundingClientRect()
    const top = box.top + at.top
    // Scrolled out of sight: keep it, unseen, in case the editor is only settling.
    menu.style.visibility = at.top + at.height <= 0 || top >= box.bottom ? 'hidden' : 'visible'
    const area = visibleArea()
    menu.style.maxHeight = ''
    const { offsetWidth: width, offsetHeight: height } = menu
    // Under the word, or above it if there is more room there. Never over it: it scrolls if it has to.
    const under = top + at.height + 4
    const below = area.bottom - 8 - under, above = top - 4 - (area.top + 8)
    const flip = height > below && above > below
    const fits = Math.min(height, Math.max(80, flip ? above : below))
    if (fits < height) menu.style.maxHeight = `${fits}px`
    menu.style.left = `${Math.max(8, Math.min(box.left + at.left - 12, window.innerWidth - width - 8))}px`
    menu.style.top = `${flip ? top - 4 - fits : under}px`
  }, [ed])

  useLayoutEffect(() => {
    const range = new monaco.Range(issue.lineNumber, issue.startColumn, issue.lineNumber, issue.endColumn)
    const mark = word.current = ed.createDecorationsCollection([{ range, options: { stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges } }])
    place()
    const outside = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose() }
    const key = (e: KeyboardEvent) => {
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation() }
      onClose()
    }
    const listeners = [
      ed.onDidChangeModelContent(() => {
        const now = mark.getRange(0)
        if (!now || ed.getModel()?.getValueInRange(now) !== issue.word) onClose()
        else place()
      }),
      ed.onDidChangeCursorPosition(e => { if (!mark.getRange(0)?.containsPosition(e.position)) onClose() }),
      ed.onDidScrollChange(place),
      ed.onDidLayoutChange(place),
    ]
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', key, true)
    window.visualViewport?.addEventListener('resize', place)
    return () => {
      listeners.forEach(l => l.dispose())
      mark.clear()
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', key, true)
      window.visualViewport?.removeEventListener('resize', place)
    }
  }, [ed, issue, onClose, place])

  // It has grown.
  useLayoutEffect(place, [found, place])

  const change = (to: string) => {
    const range = word.current?.getRange(0)
    if (!range || ed.getModel()?.getValueInRange(range) !== issue.word) return
    ed.pushUndoStop()
    ed.executeEdits('spelling', [{ range, text: to, forceMoveMarkers: true }])
    ed.pushUndoStop()
    ed.setPosition({ lineNumber: range.startLineNumber, column: range.startColumn + to.length })
    ed.focus()
  }

  return createPortal(
    <div ref={ref} className="menu spell-menu" role="menu" aria-label={`Corrections for ${issue.word}`} style={{ visibility: 'hidden' }}
      // Keeps the focus, and with it the on-screen keyboard, in the editor.
      onMouseDown={e => e.preventDefault()} onContextMenu={e => e.preventDefault()}>
      {/* Nothing to press until it is all there, so that nothing moves from under a finger. */}
      {!found ? <div className="note">Looking up corrections…</div> : <>
        <div className="words">{found.map(w => <MenuItem key={w} onClick={() => { change(w); onClose() }}><b>{w}</b></MenuItem>)}</div>
        {!found.length && <div className="note">No corrections found</div>}
        <div className="menu-sep" />
        <MenuItem icon="book" onClick={() => { addToDictionary(issue.word); onClose() }}>Add “{issue.word}” to dictionary</MenuItem>
        <MenuItem icon="x" onClick={() => { ignoreWord(issue.word); onClose() }}>Ignore for now</MenuItem>
      </>}
    </div>,
    document.body,
  )
}
