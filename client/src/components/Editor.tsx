import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import MonacoEditor, { loader, type OnMount } from '@monaco-editor/react'
import * as monaco from 'monaco-editor'
// @ts-ignore
import editorWorker from 'monaco-editor/editor/editor.worker?worker'
import { registerTypstLanguage, TYPST_LANGUAGE_ID } from '../lib/typstLanguage'
import { buildMonacoTheme } from '../lib/tokenColors'
import { useTheme } from '../lib/theme'
import { filterCommands, type SlashCommand } from '../lib/slashCommands'
import { SlashCommandPalette } from './SlashCommandPalette'
import { SpellMenu } from './SpellMenu'
import { ASSET_DRAG_TYPE, insertImages } from '../lib/assetDrag'
import { registerTypstFormatter } from '../lib/formatter'
import type { Comment, Change } from '../hooks/useCollab'
import { findSpellIssues, registerSpellCodeActions, setSpellLanguage, updateSpellController, type SpellIssue } from '../lib/spellcheck'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
;(self as any).MonacoEnvironment = { getWorker: () => new editorWorker() }
loader.config({ monaco })

registerTypstLanguage(monaco)
monaco.editor.defineTheme('folio-typst', buildMonacoTheme({}))
monaco.editor.defineTheme('folio-typst-dark', buildMonacoTheme({}, true))
registerSpellCodeActions()
registerTypstFormatter()
// Monaco measures glyph widths once; re-measure when the bundled editor font finishes loading.
document.fonts?.ready.then(() => monaco.editor.remeasureFonts())

const SPELL_CHECK_DEBOUNCE_MS = 500

const sameIssues = (a: SpellIssue[], b: SpellIssue[]) =>
  a.length === b.length && a.every((x, i) => x.word === b[i].word && x.lineNumber === b[i].lineNumber && x.startColumn === b[i].startColumn)

interface PaletteState {
  open: boolean
  x: number
  y: number
  commands: SlashCommand[]
  selectedIndex: number
}

interface Props {
  onMount: (ed: monaco.editor.IStandaloneCodeEditor) => void
  /** The text changed. Called on every keystroke, so read the editor's value only when it is needed. */
  onContentChange: () => void
  fontSize: number
  comments: Comment[]
  changes: Change[]
  spellCheckEnabled: boolean
  spellLanguage: string
  dictionary: string[]
  onAddToDictionary: (word: string) => void
  readOnly?: boolean
  /** The /cite command was chosen. */
  onCite?: () => void
  /** An image was pasted into the editor; the editor's selection at that moment is where it belongs. */
  onPasteImage?: (file: File) => void
  /** Files were dragged in from outside the page and dropped at this position. */
  onDropFiles?: (files: File[], position: monaco.IPosition) => void
}

/** The links in copied or dragged data. Lines that start with # are comments. */
const linksIn = (data: DataTransfer): string =>
  data.getData('text/uri-list').split(/\r?\n/).filter(l => l && !l.startsWith('#')).join(' ')

/** Put text, exactly as it is, in place of each range, and the cursors after it. */
function insertPlain(ed: monaco.editor.ICodeEditor, ranges: monaco.Range[], text: string): void {
  if (!text || !ranges.length) return
  ed.pushUndoStop()
  ed.executeEdits('insert-plain', ranges.map(range => ({ range, text, forceMoveMarkers: true })),
    undone => undone.map(({ range }) => monaco.Selection.fromPositions(monaco.Range.getEndPosition(range))))
  ed.pushUndoStop()
}

export const Editor = memo(function Editor({ onMount: onMountProp, onContentChange, fontSize, comments, changes, spellCheckEnabled, spellLanguage, dictionary, onAddToDictionary, readOnly = false, onCite, onPasteImage, onDropFiles }: Props) {
  const editorRef      = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  const [mounted, setMounted] = useState<monaco.editor.IStandaloneCodeEditor | null>(null)
  const themeName      = useTheme().theme === 'dark' ? 'folio-typst-dark' : 'folio-typst'
  const themeNameRef   = useRef(themeName)
  themeNameRef.current = themeName
  const containerRef   = useRef<HTMLDivElement>(null)
  const slashPosRef    = useRef<{ lineNumber: number; column: number } | null>(null)
  const decorationsRef = useRef<string[]>([])
  const changeDecorationsRef = useRef<string[]>([])
  const spellDecorationsRef = useRef<string[]>([])
  const spellEnabledRef = useRef(spellCheckEnabled)
  const spellRunRef = useRef(0)
  const dictionarySetRef = useRef<Set<string>>(new Set())
  const ignoredWordsRef = useRef<Set<string>>(new Set())
  const spellTimerRef  = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [spellIssues, setSpellIssues] = useState<SpellIssue[]>([])

  const [palette, setPalette] = useState<PaletteState>({
    open: false, x: 0, y: 0, commands: [], selectedIndex: 0,
  })
  const paletteRef = useRef(palette)
  paletteRef.current = palette

  const onCiteRef = useRef(onCite)
  onCiteRef.current = onCite

  const doInsert = useCallback((cmd: SlashCommand) => {
    const ed    = editorRef.current
    const slash = slashPosRef.current
    if (!ed || !slash) return
    const pos = ed.getPosition()
    if (!pos) return
    slashPosRef.current = null
    setPalette(p => ({ ...p, open: false }))
    const sl = slash.lineNumber, sc = slash.column
    const el = pos.lineNumber,   ec = pos.column
    const snippet = cmd.snippet
    // Set selection over the slash text so SnippetController replaces it
    setTimeout(() => {
      ed.setSelection(new monaco.Selection(sl, sc, el, ec))
      ed.focus()
      if (cmd.action === 'cite') {
        ed.executeEdits('slash', [{ range: new monaco.Range(sl, sc, el, ec), text: '' }])
        onCiteRef.current?.()
        return
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const ctrl = ed.getContribution('snippetController2') as any
      if (ctrl?.insert) {
        ctrl.insert(snippet)
      } else {
        ed.trigger('slash', 'editor.action.insertSnippet', { snippet })
      }
    }, 0)
  }, [])

  const closePalette = useCallback(() => {
    slashPosRef.current = null
    setPalette(p => ({ ...p, open: false }))
  }, [])

  // Stable refs so the native capture handler always sees the latest callbacks
  const doInsertRef   = useRef(doInsert)
  const closePalRef   = useRef(closePalette)
  doInsertRef.current   = doInsert
  closePalRef.current   = closePalette

  // Native DOM capture listener — fires in the real DOM capture phase,
  // BEFORE Monaco's textarea event handlers, so stopPropagation actually works.
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const handler = (e: KeyboardEvent) => {
      if (!paletteRef.current.open) return
      if (e.key === 'Enter') {
        e.stopPropagation(); e.preventDefault()
        const cmd = paletteRef.current.commands[paletteRef.current.selectedIndex]
        if (cmd) doInsertRef.current(cmd)
      } else if (e.key === 'ArrowDown') {
        e.stopPropagation(); e.preventDefault()
        setPalette(p => ({ ...p, selectedIndex: Math.min(p.commands.length - 1, p.selectedIndex + 1) }))
      } else if (e.key === 'ArrowUp') {
        e.stopPropagation(); e.preventDefault()
        setPalette(p => ({ ...p, selectedIndex: Math.max(0, p.selectedIndex - 1) }))
      } else if (e.key === 'Escape') {
        e.stopPropagation(); e.preventDefault()
        closePalRef.current()
      }
    }
    el.addEventListener('keydown', handler, { capture: true })
    return () => el.removeEventListener('keydown', handler, { capture: true })
  }, [])

  // Keep the refs the spellcheck pass reads in sync with the latest props,
  // without re-running the (debounced) check on every render.
  useEffect(() => { spellEnabledRef.current = spellCheckEnabled }, [spellCheckEnabled])
  useEffect(() => { dictionarySetRef.current = new Set(dictionary.map(w => w.toLowerCase())) }, [dictionary])

  // A wavy underline under words the spellchecker doesn't recognize.
  // Corrections are looked up on demand by SpellMenu and the hover and Quick Fix providers.
  const underline = useCallback((issues: SpellIssue[]) => {
    const ed = editorRef.current
    if (!ed?.getModel()) return
    spellDecorationsRef.current = ed.deltaDecorations(spellDecorationsRef.current, issues.map(i => ({
      range: new monaco.Range(i.lineNumber, i.startColumn, i.lineNumber, i.endColumn),
      options: { inlineClassName: 'spell-error' },
    })))
  }, [])

  const runSpellCheck = useCallback(async () => {
    const run = ++spellRunRef.current
    const model = editorRef.current?.getModel()
    if (!model || !spellEnabledRef.current) { underline([]); setSpellIssues(cur => (cur.length ? [] : cur)); return }
    const combined = new Set(dictionarySetRef.current)
    for (const w of ignoredWordsRef.current) combined.add(w)
    const version = model.getVersionId()
    try {
      const issues = await findSpellIssues(model.getValue(), combined)
      // Superseded, or the text moved on meanwhile (its own check is already scheduled).
      if (run !== spellRunRef.current || model.isDisposed() || model.getVersionId() !== version) return
      // Even if they are the same: a word that was changed and changed back has lost its underline.
      underline(issues)
      setSpellIssues(cur => (sameIssues(cur, issues) ? cur : issues))
    } catch (e) { console.error('Spell check failed:', e) }
  }, [underline])

  // Check (or clear the marks) as soon as spellcheck is switched on or off, or to another language.
  useEffect(() => { setSpellLanguage(spellLanguage); runSpellCheck() }, [spellCheckEnabled, spellLanguage, runSpellCheck])

  // Re-filter immediately when the shared dictionary changes (no need to
  // wait for the next edit).
  useEffect(() => { runSpellCheck() }, [dictionary, runSpellCheck])

  // Feed the current issues + action callbacks to the (module-level, shared)
  // quick-fix provider registered above.
  useEffect(() => {
    updateSpellController({
      issues: spellIssues,
      onAddToDictionary,
      onIgnoreWord: (word: string) => {
        ignoredWordsRef.current.add(word.toLowerCase())
        runSpellCheck()
      },
    })
  }, [spellIssues, onAddToDictionary, runSpellCheck])

  const handleMount: OnMount = useCallback((ed) => {
    editorRef.current = ed
    setMounted(ed)
    monaco.editor.setTheme(themeNameRef.current)
    ed.addCommand(monaco.KeyCode.F1, () => {})
    onMountProp(ed)
    // The document may have loaded before we could listen for changes.
    if (ed.getModel()?.getValueLength()) { onContentChange(); runSpellCheck() }

    ed.onDidChangeModelContent(() => {
      onContentChange()

      if (spellTimerRef.current) clearTimeout(spellTimerRef.current)
      spellTimerRef.current = setTimeout(runSpellCheck, SPELL_CHECK_DEBOUNCE_MS)

      const pos = ed.getPosition()
      if (!pos) return
      const line   = ed.getModel()?.getLineContent(pos.lineNumber) ?? ''
      const before = line.slice(0, pos.column - 1)
      const match  = before.match(/\/(\w*)$/)

      if (match) {
        const slashIdx = before.length - match[0].length
        const prevChar = before[slashIdx - 1]
        if (prevChar && /[a-zA-Z0-9:_]/.test(prevChar)) { closePalette(); return }

        if (!slashPosRef.current || slashPosRef.current.lineNumber !== pos.lineNumber) {
          slashPosRef.current = { lineNumber: pos.lineNumber, column: pos.column - match[0].length }
        }

        const commands = filterCommands(match[1])
        if (commands.length === 0) { closePalette(); return }

        const pixelPos = ed.getScrolledVisiblePosition(pos)
        const rect     = ed.getDomNode()?.getBoundingClientRect()
        if (pixelPos && rect) {
          setPalette({ open: true, x: rect.left + pixelPos.left, y: rect.top + pixelPos.top + 22, commands, selectedIndex: 0 })
        }
      } else {
        if (paletteRef.current.open) closePalette()
      }
    })

    // An on-screen keyboard makes the editor shorter: keep the line being written in view.
    let height = ed.getLayoutInfo().height
    ed.onDidLayoutChange(info => {
      const shrunk = info.height < height
      height = info.height
      const pos = ed.getPosition()
      if (shrunk && pos && ed.hasTextFocus()) ed.revealPositionInCenterIfOutsideViewport(pos)
    })

    ed.onDidChangeCursorPosition(e => {
      const slash = slashPosRef.current
      if (!slash) return
      if (e.position.lineNumber !== slash.lineNumber || e.position.column < slash.column) closePalette()
    })
  }, [onMountProp, onContentChange, closePalette, runSpellCheck])

  useEffect(() => { editorRef.current?.updateOptions({ fontSize }) }, [fontSize])

  // Highlight comment ranges in the editor
  useEffect(() => {
    const ed = editorRef.current
    if (!ed) return

    const active = comments.filter(c => !c.resolved)

    let styleEl = document.getElementById('folio-comment-styles') as HTMLStyleElement | null
    if (!styleEl) {
      styleEl = document.createElement('style')
      styleEl.id = 'folio-comment-styles'
      document.head.appendChild(styleEl)
    }
    styleEl.textContent = active
      .map(c => `.qc-${c.id} { background-color: ${c.authorColor}28; border-bottom: 2px solid ${c.authorColor}80; }`)
      .join('\n')

    const newDecorations = active
      .filter(c => !(c.range.startLineNumber === c.range.endLineNumber && c.range.startColumn === c.range.endColumn))
      .map(c => ({
        range: new monaco.Range(c.range.startLineNumber, c.range.startColumn, c.range.endLineNumber, c.range.endColumn),
        options: { inlineClassName: `qc-${c.id}` },
      }))

    decorationsRef.current = ed.deltaDecorations(decorationsRef.current, newDecorations)
  }, [comments])

  // Render pending Track Changes suggestions inline: insertions get a tinted
  // underline over the live text, deletions (already removed from the live
  // text) get a struck-through "ghost" injected at the point they occurred —
  // both purely visual, no effect on the underlying document.
  useEffect(() => {
    const ed = editorRef.current
    const model = ed?.getModel()
    if (!ed || !model) return

    let styleEl = document.getElementById('folio-change-styles') as HTMLStyleElement | null
    if (!styleEl) {
      styleEl = document.createElement('style')
      styleEl.id = 'folio-change-styles'
      document.head.appendChild(styleEl)
    }
    const pending = changes.filter(c => c.startOffset !== undefined && c.endOffset !== undefined)
    styleEl.textContent = pending
      .map(c => `.qch-${c.id} { ${c.kind === 'insert'
        ? `background-color: ${c.authorColor}22; border-bottom: 2px solid ${c.authorColor};`
        : `color: ${c.authorColor}; text-decoration: line-through; opacity: 0.7;`} }`)
      .join('\n')

    const textLen = model.getValueLength()
    const newDecorations: monaco.editor.IModelDeltaDecoration[] = []
    for (const c of pending) {
      const start = Math.min(c.startOffset!, textLen)
      const end = Math.min(c.endOffset!, textLen)
      const pos = model.getPositionAt(start)
      if (c.kind === 'insert' && end > start) {
        const endPos = model.getPositionAt(end)
        newDecorations.push({
          range: new monaco.Range(pos.lineNumber, pos.column, endPos.lineNumber, endPos.column),
          options: {
            inlineClassName: `qch-${c.id}`,
            hoverMessage: { value: `**${c.author}** suggested this insertion — review it in the Changes panel.` },
          },
        })
      } else if (c.kind === 'delete' && c.text) {
        newDecorations.push({
          range: new monaco.Range(pos.lineNumber, pos.column, pos.lineNumber, pos.column),
          options: {
            showIfCollapsed: true,
            before: { content: c.text.slice(0, 200).replace(/\n/g, '↵'), inlineClassName: `qch-${c.id}` },
            hoverMessage: { value: `**${c.author}** suggested deleting this — review it in the Changes panel.` },
          },
        })
      }
    }
    changeDecorationsRef.current = ed.deltaDecorations(changeDecorationsRef.current, newDecorations)
  }, [changes])

  // Re-layout Monaco whenever the container is resized
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver(() => { editorRef.current?.layout() })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => () => { if (spellTimerRef.current) clearTimeout(spellTimerRef.current) }, [])

  // Pasted images (screenshots, copied pictures): hand them to the page to name and upload.
  // Links copied as nothing but a link, without plain text, which Monaco's ordinary paste would ignore.
  // Capture phase, so Monaco never sees the paste and inserts nothing itself.
  const onPasteImageRef = useRef(onPasteImage)
  onPasteImageRef.current = onPasteImage
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const paste = (e: ClipboardEvent) => {
      const ed = editorRef.current
      if (!ed || !e.clipboardData || ed.getOption(monaco.editor.EditorOption.readOnly)) return
      const file = onPasteImageRef.current && Array.from(e.clipboardData.files).find(f => /^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(f.type))
      const links = e.clipboardData.getData('text/plain') ? '' : linksIn(e.clipboardData)
      if (!file && !links) return
      e.preventDefault()
      e.stopPropagation()
      if (file) onPasteImageRef.current?.(file)
      else insertPlain(ed, ed.getSelections() ?? [], links)
    }
    el.addEventListener('paste', paste, true)
    return () => el.removeEventListener('paste', paste, true)
  }, [])

  // Images dragged from the Files tab: insert them as figures where they are dropped.
  // Files dragged in from the desktop: hand them to the page to upload and insert at the drop point.
  // Text and links dragged in from elsewhere: insert them as they are.
  // Handled in the capture phase so Monaco's own drop handling never sees these drags.
  // While dragging, the editor's caret follows the pointer; it is put back if the drag leaves.
  const onDropFilesRef = useRef(onDropFiles)
  onDropFilesRef.current = onDropFiles
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    let saved: monaco.Selection | null = null
    const isAssetDrag = (e: DragEvent) => !!e.dataTransfer?.types.includes(ASSET_DRAG_TYPE)
    const isFileDrag = (e: DragEvent) => !!onDropFilesRef.current && !!e.dataTransfer?.types.includes('Files')
    const isTextDrag = (e: DragEvent) => !!e.dataTransfer && !e.dataTransfer.types.includes('Files') && e.dataTransfer.types.some(t => t === 'text/plain' || t === 'text/uri-list')
    const isOurs = (e: DragEvent) => isAssetDrag(e) || isFileDrag(e) || isTextDrag(e)
    const target = (e: DragEvent) => editorRef.current?.getTargetAtClientPoint(e.clientX, e.clientY)?.position ?? null
    const editable = () => {
      const ed = editorRef.current
      return ed && !ed.getOption(monaco.editor.EditorOption.readOnly) ? ed : null
    }
    const end = () => { saved = null; el.classList.remove('editor-drop-target') }
    const over = (e: DragEvent) => {
      if (!isOurs(e)) return
      e.preventDefault()
      e.stopPropagation()
      const ed = editable()
      if (!ed) { e.dataTransfer!.dropEffect = 'none'; return }
      e.dataTransfer!.dropEffect = 'copy'
      if (!saved) { saved = ed.getSelection(); el.classList.add('editor-drop-target') }
      const pos = target(e)
      if (pos) { ed.setPosition(pos); if (!ed.hasTextFocus()) ed.focus() }
    }
    const leave = (e: DragEvent) => {
      if (!isOurs(e) || !saved) return
      // relatedTarget is unreliable during drags; check whether the pointer actually left the editor.
      const r = el.getBoundingClientRect()
      if (e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom) return
      editorRef.current?.setSelection(saved)
      end()
    }
    const drop = (e: DragEvent) => {
      if (!isOurs(e)) return
      e.preventDefault()
      e.stopPropagation()
      end()
      const ed = editable()
      const pos = target(e) ?? ed?.getPosition()
      if (!ed || !pos) return
      if (isTextDrag(e) && !isAssetDrag(e)) {
        insertPlain(ed, [monaco.Range.fromPositions(pos)], e.dataTransfer!.getData('text/plain') || linksIn(e.dataTransfer!))
        ed.focus()
        return
      }
      if (!isAssetDrag(e)) {
        const files = Array.from(e.dataTransfer!.files)
        if (files.length) onDropFilesRef.current?.(files, pos)
        return
      }
      const name = e.dataTransfer!.getData(ASSET_DRAG_TYPE)
      if (!name) return
      insertImages(ed, monaco.Range.fromPositions(pos), [name])
    }
    el.addEventListener('dragover', over, true)
    el.addEventListener('dragleave', leave, true)
    el.addEventListener('drop', drop, true)
    return () => {
      el.removeEventListener('dragover', over, true)
      el.removeEventListener('dragleave', leave, true)
      el.removeEventListener('drop', drop, true)
    }
  }, [])

  // Kept stable: the editor re-applies its whole configuration whenever this object changes.
  const options = useMemo(() => ({
    fontSize,
    readOnly,
    readOnlyMessage: { value: 'You have view-only access to this document' },
    fontFamily: "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, Menlo, Consolas, monospace",
    fontLigatures: true,
    lineHeight: 22,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    wordWrap: 'on' as const,
    padding: { top: 20, bottom: 20 },
    renderLineHighlight: 'gutter' as const,
    smoothScrolling: true,
    cursorBlinking: 'smooth' as const,
    // Glide on jumps only: animated while typing, the caret trails behind the text.
    cursorSmoothCaretAnimation: 'explicit' as const,
    bracketPairColorization: { enabled: true },
    guides: { bracketPairs: false, indentation: true },
    lineNumbersMinChars: 3,
    overviewRulerLanes: 0,
    stickyScroll: { enabled: false },
    quickSuggestions: false,
    suggestOnTriggerCharacters: false,
    acceptSuggestionOnEnter: 'off' as const,
    tabCompletion: 'off' as const,
    wordBasedSuggestions: 'off' as const,
    parameterHints: { enabled: false },
    contextmenu: false,
    // It came and went, was hard to hit with a finger, and only ever offered what SpellMenu does.
    lightbulb: { enabled: monaco.editor.ShowLightbulbIconMode.Off },
    // Both insert links as snippets, which Monaco on its own puts in the text unprocessed, with a "$0" at the end.
    // Without them, pasting takes the plain text; dropping is handled above.
    pasteAs: { enabled: false },
    dropIntoEditor: { enabled: false },
    scrollbar: { verticalScrollbarSize: 9, horizontalScrollbarSize: 9 },
  }), [fontSize, readOnly])

  return (
    <div
      ref={containerRef}
      style={{ flex: 1, overflow: 'hidden', minWidth: 0, display: 'flex', flexDirection: 'column' }}
    >
      <MonacoEditor
        height="100%"
        language={TYPST_LANGUAGE_ID}
        theme={themeName}
        defaultValue=""
        onMount={handleMount}
        options={options}
      />
      {mounted && !readOnly && <SpellMenu editor={mounted} />}
      <SlashCommandPalette {...palette} onSelect={doInsert} onClose={closePalette} />
    </div>
  )
})
