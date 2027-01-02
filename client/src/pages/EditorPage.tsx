import React, { useState, useRef, useCallback, useEffect } from 'react'
import type { editor as MonacoEditor } from 'monaco-editor'
import { Toolbar, type ViewMode } from '../components/Toolbar'
import { Editor } from '../components/Editor'
import { Preview } from '../components/Preview'
import { Sidebar } from '../components/Sidebar'
import { ShareDialog } from '../components/ShareDialog'
import { VersionHistory } from '../components/VersionHistory'
import { DictionaryDialog } from '../components/DictionaryDialog'
import { PackageUpdates } from '../components/PackageUpdates'
import { CitePicker } from '../components/CitePicker'
import { isLinkOrDoi } from '../lib/refs'
import { carryOffset } from '../lib/placements'
import { usePreviewFollow, usePreviewFollowSetting } from '../hooks/usePreviewFollow'
import { AssetNameDialog } from '../components/AssetNameDialog'
import { imageMarkup, isImageName, splitExtension } from '../lib/assetDrag'
import * as monaco from 'monaco-editor'
import { Confirm, Prompt, toast, toastError } from '../components/ui'
import { useCollab } from '../hooks/useCollab'
import { useCompiler } from '../hooks/useCompiler'
import { useAssets, safeAssetName } from '../hooks/useAssets'
import { useAutoFormat, useAutoFormatSetting } from '../hooks/useAutoFormat'
import { api, ApiError, download, fileBase, type DocMeta } from '../lib/api'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useUser } from '../auth'
import { APP_NAME } from '../lib/brand'

/** File extension for each image type that can arrive without a usable file name. */
const IMAGE_EXTENSIONS: Record<string, string> = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp', 'image/svg+xml': '.svg' }

const SIDEBAR_KEY = 'folio-sidebar'

/** Whether the sidebar is showing, remembered in this browser. Starts tucked away where space is tight. */
function useSidebarOpen() {
  const [open, setOpen] = useState(() => {
    const saved = localStorage.getItem(SIDEBAR_KEY)
    // Below 900px it covers the page (see styles.css), so it never opens by itself there.
    if (window.innerWidth <= 900) return false
    return saved ? saved === '1' : window.innerWidth > 1100
  })
  const set = useCallback((on: boolean) => { localStorage.setItem(SIDEBAR_KEY, on ? '1' : '0'); setOpen(on) }, [])
  return [open, set] as const
}

/** Loads the document's metadata and permissions, then mounts the editor. */
export default function EditorPage() {
  const docId = useParams().docId!
  const [doc, setDoc] = useState<DocMeta | null>(null)
  const [failure, setFailure] = useState<ApiError | null>(null)

  const load = useCallback(async () => {
    try {
      setDoc((await api<{ doc: DocMeta }>(`/docs/${docId}`)).doc)
      setFailure(null)
    } catch (e) {
      // A dropped connection is not a reason to throw the user out of a document they have open.
      if ((e as ApiError).status !== 0) { setDoc(null); setFailure(e as ApiError) }
    }
  }, [docId])

  useEffect(() => { setDoc(null); setFailure(null); load() }, [load])

  // The server drops the live connection whenever sharing changes; re-check what we may do.
  const recheck = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onDisconnected = useCallback(() => {
    if (recheck.current) clearTimeout(recheck.current)
    recheck.current = setTimeout(load, 400)
  }, [load])
  useEffect(() => () => { if (recheck.current) clearTimeout(recheck.current) }, [])

  if (failure) {
    return (
      <div className="center-fill">
        <h1 style={{ fontSize: 20, color: 'var(--text)' }}>{failure.status === 404 ? 'Document not found' : 'Could not open this document'}</h1>
        <p style={{ maxWidth: 380 }}>
          {failure.status === 404 ? 'It may have been deleted, or you may not have access. Ask the owner to share it with your account.' : failure.message}
        </p>
        <Link to="/" className="btn btn-primary">Go to my documents</Link>
      </div>
    )
  }
  if (!doc) return <div className="center-fill"><div className="spinner" /></div>

  // Remount when the role changes so the editor and live connection pick up the new permissions.
  return <EditorView key={`${doc.id}:${doc.role}`} doc={doc} setDoc={setDoc} onDisconnected={onDisconnected} />
}

/** How long typing must pause before the preview is recompiled. */
const CONTENT_PAUSE_MS = 300

function EditorView({ doc, setDoc, onDisconnected }: { doc: DocMeta; setDoc: (d: DocMeta) => void; onDisconnected: () => void }) {
  const user = useUser()
  const navigate = useNavigate()
  const canEdit = doc.role !== 'viewer'
  const collab = useCollab(doc.id, user.name, user.color, { onDisconnected })
  const editorRef = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null)
  const [editor, setEditor] = useState<MonacoEditor.IStandaloneCodeEditor | null>(null)
  // The text as of the last short pause in typing. The editor itself never waits for this: it only
  // feeds the preview and the list of cited references.
  const [content, setContent] = useState('')
  const contentTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hasContent = useRef(false)
  const onContentChange = useCallback(() => {
    if (contentTimer.current) clearTimeout(contentTimer.current)
    const update = () => {
      contentTimer.current = null
      const model = editorRef.current?.getModel()
      if (!model) return
      if (model.getValueLength() > 0) hasContent.current = true
      setContent(model.getValue())
    }
    // The first text to arrive is the document loading: show it straight away.
    if (hasContent.current) contentTimer.current = setTimeout(update, CONTENT_PAUSE_MS)
    else update()
  }, [])
  useEffect(() => () => { if (contentTimer.current) clearTimeout(contentTimer.current) }, [])
  const [viewMode, setViewMode] = useState<ViewMode>(() => (window.innerWidth < 900 ? 'editor' : 'split'))
  const [fontSize, setFontSize] = useState(14)
  const [sidebarOpen, setSidebarOpen] = useSidebarOpen()
  const [dialog, setDialog] = useState<'share' | 'trash' | 'cite' | 'template' | 'dictionary' | null>(null)
  /** The document as it was when its version history was opened, while that is showing. */
  const [history, setHistory] = useState<string | null>(null)
  const openHistory = useCallback(() => setHistory(editorRef.current?.getValue() ?? ''), [])
  const closeHistory = useCallback(() => { setHistory(null); setTimeout(() => editorRef.current?.focus(), 0) }, [])
  // Wait for the first sync before compiling, so an empty placeholder is never rendered.
  const { pdfBytes, error, isCompiling, recompile, locate, fetchPlacements, isShown } = useCompiler(content, doc.id, collab.citationStyle, collab.useLibrary, collab.synced)
  const [followCursor, setFollowCursor] = usePreviewFollowSetting()
  const { target, onUserScroll } = usePreviewFollow({ editor, pdf: pdfBytes, fetchPlacements, isShown, enabled: canEdit && followCursor && viewMode !== 'editor' })
  const assetStore = useAssets(doc.id)
  const [pasted, setPasted] = useState<{ file: File; url: string; extension: string; where: MonacoEditor.IEditorDecorationsCollection } | null>(null)

  /** A pasted image: remember where the cursor was (tracked through other people's edits) and ask for a name. */
  const onPasteImage = useCallback((file: File) => {
    const ed = editorRef.current
    const sel = ed?.getSelection()
    if (!ed || !sel) return
    const extension = { 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp', 'image/svg+xml': '.svg' }[file.type] ?? '.png'
    const where = ed.createDecorationsCollection([{ range: sel, options: { stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges } }])
    assetStore.refresh()
    setPasted({ file, url: URL.createObjectURL(file), extension, where })
  }, [assetStore])

  const closePasted = useCallback(() => {
    setPasted(p => { if (p) { URL.revokeObjectURL(p.url); p.where.clear() } return null })
    setTimeout(() => editorRef.current?.focus(), 0)
  }, [])

  const savePasted = useCallback(async (name: string) => {
    if (!pasted) return
    const stored = await assetStore.create(pasted.file, name)
    const ed = editorRef.current
    const range = pasted.where.getRange(0)
    if (ed && range) {
      ed.pushUndoStop()
      ed.executeEdits('paste-image', [{ range, text: imageMarkup(stored), forceMoveMarkers: true }])
      ed.pushUndoStop()
    }
    recompile()
  }, [pasted, assetStore, recompile])

  const defaultPasteName = () => {
    const d = new Date(), p = (n: number) => String(n).padStart(2, '0')
    return `image-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
  }

  const title = collab.title ?? doc.title
  useEffect(() => { document.title = `${title} – ${APP_NAME}` }, [title])

  // Warn before closing the tab while edits have not reached the server yet.
  useEffect(() => {
    if (!collab.unsaved) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [collab.unsaved])

  const { bindEditor } = collab
  const handleMount = useCallback((ed: MonacoEditor.IStandaloneCodeEditor) => {
    editorRef.current = ed
    setEditor(ed)
    bindEditor(ed)
  }, [bindEditor])

  // Tidy your own edits after a pause. Off while suggesting edits: each tidy would show up as a suggestion.
  const [autoFormat, setAutoFormat] = useAutoFormatSetting()
  useAutoFormat(editor, collab.onLocalEdit, autoFormat && canEdit && !collab.trackChanges)
  const formatDocument = useCallback(() => {
    const ed = editorRef.current
    if (!ed) return
    ed.focus()
    ed.getAction('editor.action.formatDocument')?.run()
  }, [])

  const patch = useCallback(async (body: Record<string, unknown>, optimistic: Partial<DocMeta>) => {
    setDoc({ ...doc, ...optimistic })
    try { await api(`/docs/${doc.id}`, { method: 'PATCH', body }) }
    catch (e) { setDoc(doc); toastError(e) }
  }, [doc, setDoc])

  /** File ▸ Import: a .typ file replaces the text (undoable); anything else is stored as a document file. */
  const importFiles = useCallback(async (files: FileList | File[]) => {
    const list = Array.from(files)
    const source = list.find(f => /\.(typ|txt)$/i.test(f.name))
    const others = list.filter(f => !/\.(typ|txt)$/i.test(f.name))
    const ed = editorRef.current
    const model = ed?.getModel()
    if (source && ed && model) {
      ed.pushUndoStop()
      ed.executeEdits('import', [{ range: model.getFullModelRange(), text: (await source.text()).replace(/\r\n/g, '\n') }])
      ed.pushUndoStop()
      toast(`Imported ${source.name} — undo to revert`)
    }
    if (others.length) {
      const stored = await assetStore.upload(others)
      if (stored.length) toast(`Uploaded ${stored.length} ${stored.length === 1 ? 'file' : 'files'}`)
      recompile()
    }
  }, [assetStore, recompile])

  /**
   * Files dropped from the desktop: images are stored under their own name (made unique, never replacing
   * an existing file) and inserted at the drop point, or at the cursor when dropped outside the editor.
   * Anything else goes through File ▸ Import.
   */
  const dropFiles = useCallback(async (files: File[], position?: monaco.IPosition) => {
    const ed = editorRef.current
    if (!ed || !canEdit || !files.length) return
    const images = files.filter(f => isImageName(f.name) || IMAGE_EXTENSIONS[f.type])
    const others = files.filter(f => !images.includes(f))
    if (others.length) importFiles(others)
    const at = position ?? ed.getPosition()
    if (!images.length || !at) return
    // Track the drop point through edits made while the upload runs.
    const where = ed.createDecorationsCollection([{ range: monaco.Range.fromPositions(at), options: { stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges } }])
    const taken = new Set(assetStore.assets.map(a => a.name.toLowerCase()))
    const stored: string[] = []
    try {
      for (const file of images) {
        let [base, ext] = splitExtension(safeAssetName(file.name))
        if (!isImageName(ext)) { base = safeAssetName(file.name) || 'image'; ext = IMAGE_EXTENSIONS[file.type] }
        base ||= 'image'
        for (let n = 1; ; n++) {
          const name = n === 1 ? `${base}${ext}` : `${base}-${n}${ext}`
          if (taken.has(name.toLowerCase())) continue
          try { stored.push(await assetStore.create(file, name)); taken.add(name.toLowerCase()); break }
          catch (e) { if ((e as ApiError).status !== 409 || n > 50) throw e; taken.add(name.toLowerCase()) }
        }
      }
    } catch (e) { toastError(e) }
    const range = where.getRange(0)
    where.clear()
    if (stored.length && range) {
      const text = stored.map(imageMarkup).join('\n')
      ed.pushUndoStop()
      ed.executeEdits('drop-image', [{ range, text, forceMoveMarkers: true }])
      ed.pushUndoStop()
      ed.setPosition(ed.getModel()!.modifyPosition(range.getStartPosition(), text.length))
      ed.focus()
    }
    if (stored.length) recompile()
  }, [canEdit, importFiles, assetStore, recompile])

  // Files dropped anywhere else on the page (preview, toolbar, sidebar outside the Files drop zone)
  // go in at the cursor, rather than the browser navigating away to open them.
  const dropFilesRef = useRef(dropFiles)
  dropFilesRef.current = history === null ? dropFiles : async () => {}
  useEffect(() => {
    const isFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
    const over = (e: DragEvent) => {
      if (!isFiles(e) || e.defaultPrevented) return
      e.preventDefault()
      e.dataTransfer!.dropEffect = canEdit ? 'copy' : 'none'
    }
    const drop = (e: DragEvent) => {
      if (!isFiles(e) || e.defaultPrevented) return
      e.preventDefault()
      dropFilesRef.current(Array.from(e.dataTransfer!.files))
    }
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => { window.removeEventListener('dragover', over); window.removeEventListener('drop', drop) }
  }, [canEdit])

  /**
   * A click on the preview: put the cursor where that part of the document comes from.
   * Links and other destinations come back to the preview, which follows them.
   */
  const onLocate = useCallback(async (page: number, x: number, y: number) => {
    const found = await locate(page, x, y)
    if (!found || !('offset' in found.target)) return found?.target ?? null
    const ed = editorRef.current
    const model = ed?.getModel()
    if (!ed || !model) return null
    const position = model.getPositionAt(carryOffset(found.compiled, model.getValue(), found.target.offset))
    ed.setSelection(monaco.Selection.fromPositions(position))
    ed.revealPositionInCenterIfOutsideViewport(position, monaco.editor.ScrollType.Smooth)
    ed.focus()
    return null
  }, [locate])

  /** Insert text at the cursor (replacing any selection), as a single undoable edit. */
  const insertText = useCallback((text: string) => {
    const ed = editorRef.current
    const sel = ed?.getSelection()
    if (!ed || !sel) return
    ed.executeEdits('insert', [{ range: sel, text, forceMoveMarkers: true }])
    // The dialog returns focus to whatever opened it; move it to the editor afterwards.
    setTimeout(() => ed.focus(), 0)
  }, [])

  const [citeQuery, setCiteQuery] = useState('')
  /** Open the citation dialog. A link that is selected or under the cursor is looked up and replaced by its citation. */
  const openCite = useCallback(() => {
    const ed = editorRef.current
    const model = ed?.getModel()
    const sel = ed?.getSelection()
    let link = ''
    if (ed && model && sel) {
      if (!sel.isEmpty()) {
        const text = model.getValueInRange(sel).trim()
        if (isLinkOrDoi(text)) link = text
      } else {
        // Only links standing on their own: one inside #link("…") or a comment is part of something else.
        const line = model.getLineContent(sel.startLineNumber)
        for (const m of line.matchAll(/(?<=^|[\s([])(https?:\/\/|www\.)[^\s"<>()[\]]+/gi)) {
          const text = m[0].replace(/[.,;:!?'*_]+$/, '')
          const from = m.index + 1
          if (sel.startColumn < from || sel.startColumn > from + text.length || !isLinkOrDoi(text)) continue
          link = text
          ed.setSelection(new monaco.Range(sel.startLineNumber, from, sel.startLineNumber, from + text.length))
        }
      }
    }
    setCiteQuery(link)
    setDialog('cite')
  }, [])

  const makeCopy = async () => {
    try {
      const { id } = await api<{ id: string }>(`/docs/${doc.id}/copy`, { method: 'POST' })
      window.open(`/d/${id}`, '_blank', 'noopener')
      toast('Copy created')
    } catch (e) { toastError(e) }
  }

  const saveAsTemplate = async (name: string) => {
    try {
      await api(`/docs/${doc.id}/copy`, { body: { as: 'template', title: name } })
      toast('Saved to My templates')
    } catch (e) { toastError(e) }
  }

  const moveToTrash = async () => {
    try {
      await api(`/docs/${doc.id}`, { method: 'PATCH', body: { trashed: true } })
      toast('Moved to trash')
      navigate('/')
    } catch (e) { toastError(e) }
  }

  return (
    <div style={{ position: 'relative', height: '100%' }}>
    {/* Kept as it is under the version history, but out of reach. */}
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }} inert={history !== null}>
      <Toolbar
        doc={doc}
        title={title}
        onRename={t => patch({ title: t }, { title: t })}
        onToggleStar={() => patch({ starred: !doc.starred }, { starred: !doc.starred })}
        connected={collab.connected}
        synced={collab.synced}
        unsaved={collab.unsaved}
        isCompiling={isCompiling}
        hasError={!!error}
        users={collab.users}
        hasPdf={!!pdfBytes}
        onImport={importFiles}
        onDownloadTyp={() => download(editorRef.current?.getValue() ?? content, `${fileBase(title)}.typ`, 'text/plain')}
        onDownloadPdf={() => { if (pdfBytes) download(pdfBytes as BlobPart, `${fileBase(title)}.pdf`, 'application/pdf') }}
        onShare={() => setDialog('share')}
        onHistory={canEdit ? openHistory : undefined}
        onCopy={makeCopy}
        onSaveTemplate={() => setDialog('template')}
        onTrash={() => setDialog('trash')}
        onCite={openCite}
        viewMode={viewMode}
        onViewMode={setViewMode}
        trackChanges={collab.trackChanges}
        onToggleTrackChanges={collab.setTrackChanges}
        spellCheckEnabled={collab.spellCheckEnabled}
        onToggleSpellCheck={collab.setSpellCheckEnabled}
        onDictionary={() => setDialog('dictionary')}
        followCursor={followCursor}
        onToggleFollowCursor={setFollowCursor}
        autoFormat={autoFormat}
        onToggleAutoFormat={setAutoFormat}
        onFormat={formatDocument}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen(!sidebarOpen)}
        sidebarCount={collab.comments.filter(c => !c.resolved).length + collab.changes.length}
      />

      {doc.trashedAt && (
        <div className="banner" role="status">
          This document is in the trash.
          <button className="btn" style={{ height: 26 }} onClick={() => patch({ trashed: false }, { trashedAt: null })}>Restore</button>
        </div>
      )}

      {doc.template && !doc.trashedAt && doc.role === 'owner' && (
        <div className="banner" role="status">You’re editing a template. Changes apply to documents you create from it from now on.</div>
      )}

      <div className="ed-body">
        {/* The editor stays mounted in preview mode so the live binding and undo history survive layout switches. */}
        <div className="panel editor-panel" style={{ flexDirection: 'column', display: viewMode === 'preview' ? 'none' : 'flex' }}>
          <Editor
            onMount={handleMount}
            onContentChange={onContentChange}
            fontSize={fontSize}
            comments={collab.comments}
            changes={collab.changes}
            spellCheckEnabled={collab.spellCheckEnabled && canEdit}
            spellLanguage={user.spellLanguage}
            dictionary={collab.dictionary}
            onAddToDictionary={collab.addToDictionary}
            readOnly={!canEdit}
            onCite={openCite}
            onPasteImage={canEdit ? onPasteImage : undefined}
            onDropFiles={canEdit ? dropFiles : undefined}
          />
          {canEdit && <PackageUpdates docId={doc.id} content={content} editorRef={editorRef} citationStyle={collab.citationStyle} useLibrary={collab.useLibrary} />}
          <div className="panel-foot">
            <button className="icon-btn" onClick={() => setFontSize(s => Math.max(10, s - 1))} aria-label="Smaller text">−</button>
            <button onClick={() => setFontSize(14)} title="Reset font size" style={{ fontSize: 12, color: 'var(--subtext)', background: 'none', border: 'none', minWidth: 44 }}>{fontSize}px</button>
            <button className="icon-btn" onClick={() => setFontSize(s => Math.min(28, s + 1))} aria-label="Larger text">+</button>
          </div>
        </div>

        {viewMode !== 'editor' && (
          <div className="panel">
            <Preview pdfBytes={pdfBytes} error={error} isCompiling={isCompiling} onLocate={onLocate} target={target} onUserScroll={onUserScroll} />
          </div>
        )}

        <Sidebar
          comments={collab.comments}
          changes={collab.changes}
          trackChanges={collab.trackChanges}
          users={collab.users}
          ownName={user.name}
          ownColor={user.color}
          docId={doc.id}
          editorRef={editorRef}
          onAddComment={collab.addComment}
          onResolveComment={collab.resolveComment}
          onAcceptChange={collab.acceptChange}
          onRejectChange={collab.rejectChange}
          citationStyle={collab.citationStyle}
          onCitationStyleChange={collab.setCitationStyle}
          canEdit={canEdit}
          assetStore={assetStore}
          onAssetsChanged={recompile}
          useLibrary={collab.useLibrary}
          onUseLibraryChange={collab.setUseLibrary}
          onCite={openCite}
          onHistory={canEdit ? openHistory : undefined}
          content={content}
          open={sidebarOpen}
        />
      </div>

      {dialog === 'share' && (
        <ShareDialog doc={{ id: doc.id, title }} canManage={doc.role === 'owner'}
          onClose={() => { setDialog(null); api<{ doc: DocMeta }>(`/docs/${doc.id}`).then(r => setDoc(r.doc)).catch(() => {}) }} />
      )}
      {pasted && (
        <AssetNameDialog title="Paste image" action="Upload and insert" initial={defaultPasteName()} extension={pasted.extension}
          previewUrl={pasted.url} taken={assetStore.assets.map(a => a.name)}
          note="Saved to this document's files and inserted at the cursor."
          onSubmit={savePasted} onClose={closePasted} />
      )}
      {dialog === 'cite' && <CitePicker initialQuery={citeQuery} onClose={() => setDialog(null)} onInsert={insertText} />}
      {dialog === 'dictionary' && <DictionaryDialog words={collab.dictionary} onAdd={collab.addToDictionary} onRemove={collab.removeFromDictionary} onClose={() => setDialog(null)} />}
      {dialog === 'template' && (
        <Prompt title="Save as template" label="Template name" initial={title} action="Save" onClose={() => setDialog(null)} onSubmit={saveAsTemplate} />
      )}
      {dialog === 'trash' && (
        <Confirm title="Move to trash?" action="Move to trash" danger onClose={() => setDialog(null)} onConfirm={moveToTrash}
          message={<>“{title}” will be moved to the trash and collaborators will lose access. You can restore it from the trash at any time.</>} />
      )}
    </div>
    {history !== null && <VersionHistory docId={doc.id} now={{ content: history, citationStyle: collab.citationStyle, useLibrary: collab.useLibrary }} onClose={closeHistory} />}
    </div>
  )
}
