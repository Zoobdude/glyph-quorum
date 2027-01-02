import React, { useCallback, useEffect, useRef, useState } from 'react'
import * as monaco from 'monaco-editor'
import { api, type VersionInfo } from '../lib/api'
import { TYPST_LANGUAGE_ID } from '../lib/typstLanguage'
import { normaliseStyle, type CitationStyle } from '../lib/citationStyles'
import { useCompiler } from '../hooks/useCompiler'
import { Preview } from './Preview'
import { Confirm, Icon, MenuButton, MenuItem, Prompt, toast, toastError } from './ui'

interface Content { content: string; citationStyle: CitationStyle; useLibrary: boolean }
type Saved = { content: string; citationStyle: string | null; useLibrary: boolean | null }

interface Props {
  docId: string
  /** The document as it is now, for what has not been saved as a version yet. */
  now: Content
  onClose: () => void
}

/** Stands for the document as it is now while no saved version matches it. */
const NOW = 0

const time = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
const day = (t: number) => {
  const d = new Date(t), today = new Date()
  const ago = Math.round((new Date(today).setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 86_400_000)
  if (ago === 0) return 'Today'
  if (ago === 1) return 'Yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' })
}
const moment = (t: number) => `${day(t)}, ${time(t)}`

/**
 * Earlier versions of the document: what each one changed, what it looked like, and going back to it.
 * It covers the editor, which stays as it was underneath.
 */
export function VersionHistory({ docId, now, onClose }: Props) {
  const [versions, setVersions] = useState<VersionInfo[] | null>(null)
  const [current, setCurrent] = useState(NOW)
  const [selected, setSelected] = useState<number | null>(null)
  const [namedOnly, setNamedOnly] = useState(false)
  const [view, setView] = useState<'changes' | 'pages'>('changes')
  const [against, setAgainst] = useState<'previous' | 'current'>('previous')
  const [dialog, setDialog] = useState<{ type: 'name' | 'restore'; id: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [contents, setContents] = useState<Record<number, Content>>({})
  const back = useRef<HTMLButtonElement>(null)

  const load = useCallback(async () => {
    const r = await api<{ versions: VersionInfo[]; current: number | null }>(`/docs/${docId}/versions`)
    setVersions(r.versions)
    setCurrent(r.current ?? NOW)
    setSelected(s => (s !== null && s !== NOW && r.versions.some(v => v.id === s) ? s : r.current ?? NOW))
    // The text of a version can change while it is the newest one; nothing else can.
    setContents(c => { const { [r.versions[0]?.id]: _, ...rest } = c; return rest })
  }, [docId])
  useEffect(() => { load().catch(e => { toastError(e); setVersions(v => v ?? []) }) }, [load])
  useEffect(() => { back.current?.focus() }, [])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.modal, .menu')) onClose()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [onClose])

  const all = versions ?? []
  const index = all.findIndex(v => v.id === selected)
  const version = index >= 0 ? all[index] : undefined
  const isCurrent = selected === current
  // What came before it; the oldest one is shown without any changes.
  const previous = selected === NOW ? all[0]?.id : all[index + 1]?.id
  const other = against === 'current' && !isCurrent ? current : previous

  const wanted = [selected, other].filter((id): id is number => !!id && !contents[id]).join()
  const { citationStyle, useLibrary } = now
  useEffect(() => {
    if (!wanted) return
    const ctrl = new AbortController()
    for (const id of wanted.split(',').map(Number)) {
      api<{ version: Saved }>(`/docs/${docId}/versions/${id}`, { signal: ctrl.signal })
        .then(({ version: v }) => setContents(c => ({
          ...c, [id]: { content: v.content, citationStyle: v.citationStyle === null ? citationStyle : normaliseStyle(v.citationStyle), useLibrary: v.useLibrary ?? useLibrary },
        })))
        .catch(e => { if (e.name !== 'AbortError') toastError(e) })
    }
    return () => ctrl.abort()
  }, [docId, wanted, citationStyle, useLibrary])

  const contentOf = (id: number | null | undefined) => (id === NOW ? now : id ? contents[id] : undefined)
  const shown = contentOf(selected)
  const base = other === undefined ? shown : contentOf(other)
  const style = shown && base && shown.citationStyle !== base.citationStyle

  const label = (v: VersionInfo | undefined) => (v ? v.name ?? moment(v.createdAt) : 'Current version')

  const name = async (id: number, value: string | null) => {
    try {
      if (id === NOW) await api(`/docs/${docId}/versions`, { body: { name: value } })
      else await api(`/docs/${docId}/versions/${id}`, { method: 'PATCH', body: { name: value } })
      await load()
    } catch (e) { toastError(e) }
  }

  const restore = async (id: number) => {
    setBusy(true)
    try {
      await api(`/docs/${docId}/versions/${id}/restore`, { method: 'POST' })
      toast('Version restored')
      onClose()
    } catch (e) { toastError(e); setBusy(false) }
  }

  const copy = async (id: number) => {
    try {
      const { id: made } = await api<{ id: string }>(`/docs/${docId}/versions/${id}/copy`, { method: 'POST' })
      window.open(`/d/${made}`, '_blank', 'noopener')
      toast('Copy created')
    } catch (e) { toastError(e) }
  }

  const listed = all.filter(v => !namedOnly || v.name !== null)
  const rows: { id: number; heading: string | null; version?: VersionInfo }[] = []
  let heading = ''
  if (versions && current === NOW && !namedOnly) { heading = 'Today'; rows.push({ id: NOW, heading }) }
  for (const v of listed) {
    const d = day(v.createdAt)
    rows.push({ id: v.id, heading: d === heading ? null : d, version: v })
    heading = d
  }

  const naming = dialog?.type === 'name' ? dialog : null
  const nameOf = (id: number) => all.find(v => v.id === id)?.name ?? null

  return (
    <div className="history" role="region" aria-label="Version history">
      <header className="history-top">
        <button ref={back} className="icon-btn" onClick={onClose} title="Back to the document" aria-label="Back to the document"><Icon name="back" /></button>
        <div className="history-title">
          <h2 className="truncate">{versions ? label(version) : 'Version history'}</h2>
          <p className="truncate">
            {[version?.name && moment(version.createdAt), isCurrent ? 'This is how the document is now' : version?.authors.map(a => a.name).join(', ')].filter(Boolean).join(' · ')}
          </p>
        </div>
        <div className="seg" role="group" aria-label="Show">
          <button className={view === 'changes' ? 'active' : ''} aria-pressed={view === 'changes'} onClick={() => setView('changes')}>Changes</button>
          <button className={view === 'pages' ? 'active' : ''} aria-pressed={view === 'pages'} onClick={() => setView('pages')}>Pages</button>
        </div>
        <button className="btn btn-primary" disabled={busy || isCurrent || !version} onClick={() => setDialog({ type: 'restore', id: selected! })}>Restore this version</button>
      </header>

      <div className="history-body">
        <div className="panel">
          {!shown || !base ? <div className="center-fill" style={{ flex: 1 }}><div className="spinner" /></div>
            : view === 'changes' ? (
              <Changes before={base.content} after={shown.content} note={style ? 'The citation style is different too.' : null} oldest={other === undefined}>
                <select className="select" aria-label="Compare with" value={isCurrent ? 'previous' : against} disabled={isCurrent} onChange={e => setAgainst(e.target.value as typeof against)}>
                  <option value="previous">Since the version before</option>
                  <option value="current">What restoring it would change</option>
                </select>
              </Changes>
            ) : <Pages key={`${selected}`} docId={docId} of={shown} />}
        </div>

        <aside className="panel history-list">
          <div className="history-list-head">
            <h3>Version history</h3>
            <label><input type="checkbox" checked={namedOnly} onChange={e => setNamedOnly(e.target.checked)} /> Only named</label>
          </div>
          <div className="history-rows">
            {!versions ? <div className="spinner" style={{ margin: '24px auto' }} /> : rows.map(({ id, heading, version: v }) => (
              <React.Fragment key={id}>
                {heading && <h4>{heading}</h4>}
                <div className={`history-row${selected === id ? ' active' : ''}`}>
                  <button className="pick" aria-current={selected === id || undefined} onClick={() => setSelected(id)}>
                    <span className="t">{v ? v.name ?? time(v.createdAt) : 'Current version'}</span>
                    {v?.name && <span className="s">{time(v.createdAt)}</span>}
                    {v && id === current && <span className="s">Current version</span>}
                    {v?.restoredFrom && <span className="s">Restored from {moment(v.restoredFrom)}</span>}
                    {v?.authors.map((a, i) => <span key={i} className="s who"><i style={{ background: a.color || 'var(--overlay)' }} />{a.name}</span>)}
                  </button>
                  <MenuButton label="Version actions" align="right" menu={<>
                    <MenuItem icon="edit" onClick={() => setDialog({ type: 'name', id })}>{v?.name ? 'Rename…' : 'Name this version…'}</MenuItem>
                    {v?.name && <MenuItem icon="x" onClick={() => name(id, null)}>Remove name</MenuItem>}
                    {v && <MenuItem icon="copy" onClick={() => copy(id)}>Make a copy</MenuItem>}
                    {v && id !== current && <MenuItem icon="restore" onClick={() => setDialog({ type: 'restore', id })}>Restore this version…</MenuItem>}
                  </>}><Icon name="more" size={16} /></MenuButton>
                </div>
              </React.Fragment>
            ))}
            {versions && !rows.length && <p className="history-note">No named versions yet. Name one from its ⋯ menu to find it easily and keep it for good.</p>}
            {versions && !versions.length && <p className="history-note">Versions are saved by themselves as the document is edited.</p>}
          </div>
        </aside>
      </div>

      {naming && (
        <Prompt title={nameOf(naming.id) ? 'Rename version' : 'Name this version'} label="Name" initial={nameOf(naming.id) ?? ''} action="Save" maxLength={80}
          onSubmit={value => name(naming.id, value)} onClose={() => setDialog(null)} />
      )}
      {dialog?.type === 'restore' && (
        <Confirm title="Restore this version?" action="Restore" onClose={() => setDialog(null)} onConfirm={() => restore(dialog.id)}
          message={<>The document goes back to “{label(all.find(v => v.id === dialog.id))}” for everyone. How it is now stays in the version history, so you can undo this.</>} />
      )}
    </div>
  )
}

/** One text with what was added to and removed from another marked in it. */
function Changes({ before, after, note, oldest, children }: { before: string; after: string; note: string | null; oldest: boolean; children: React.ReactNode }) {
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<monaco.editor.IStandaloneDiffEditor | null>(null)
  const [count, setCount] = useState<number | null>(null)

  useEffect(() => {
    const ed = editor.current = monaco.editor.createDiffEditor(host.current!, {
      readOnly: true, domReadOnly: true, automaticLayout: true, renderSideBySide: false, experimental: { useTrueInlineView: true },
      wordWrap: 'on', diffWordWrap: 'on', fontSize: 14, minimap: { enabled: false }, scrollBeyondLastLine: false, renderOverviewRuler: false,
      renderMarginRevertIcon: false, renderGutterMenu: false, lineNumbersMinChars: 3, folding: false, contextmenu: false, ignoreTrimWhitespace: false,
      hideUnchangedRegions: { enabled: true, contextLineCount: 4, minimumLineCount: 6 }, padding: { top: 10, bottom: 10 },
    })
    ed.onDidUpdateDiff(() => setCount(ed.getLineChanges()?.length ?? 0))
    return () => { ed.dispose(); editor.current = null }
  }, [])

  useEffect(() => {
    const ed = editor.current
    if (!ed) return
    setCount(null)
    const original = monaco.editor.createModel(before, TYPST_LANGUAGE_ID)
    const modified = monaco.editor.createModel(after, TYPST_LANGUAGE_ID)
    ed.setModel({ original, modified })
    // Already gone when all of this is being closed.
    return () => { editor.current?.setModel(null); original.dispose(); modified.dispose() }
  }, [before, after])

  return (
    <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
      <div ref={host} style={{ flex: 1, minHeight: 0 }} />
      <div className="panel-foot history-foot">
        {children}
        <span role="status">
          {oldest ? 'The oldest version kept' : count === null ? '' : count ? `${count} ${count === 1 ? 'change' : 'changes'}` : 'The text is the same'}{note && ` · ${note}`}
        </span>
        <button className="icon-btn" disabled={!count} onClick={() => editor.current?.goToDiff('previous')} aria-label="Previous change"><Icon name="up" size={16} /></button>
        <button className="icon-btn" disabled={!count} onClick={() => editor.current?.goToDiff('next')} aria-label="Next change"><Icon name="chevron" size={16} /></button>
      </div>
    </div>
  )
}

/** The pages a version makes. Images are not part of versions, so these are the document's current ones. */
function Pages({ docId, of }: { docId: string; of: Content }) {
  const { pdfBytes, error, isCompiling } = useCompiler(of.content, docId, of.citationStyle, of.useLibrary)
  return <Preview pdfBytes={pdfBytes} error={error} isCompiling={isCompiling} />
}
