import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, ApiError, download, type Reference } from '../lib/api'
import { authorsShort, matches, plain, typeLabel, yearOf } from '../lib/refs'
import { PageShell } from '../components/PageShell'
import { ReferenceForm, type Draft } from '../components/ReferenceForm'
import { Confirm, Icon, Modal, toast, toastError } from '../components/ui'

type Dialog = { kind: 'edit'; draft: Draft } | { kind: 'import' } | { kind: 'delete'; ref: Reference } | null

/** The personal reference library: cite any entry from any document with @key — no .bib upload needed. */
export function References() {
  const [refs, setRefs] = useState<Reference[] | null>(null)
  const [query, setQuery] = useState('')
  const [dialog, setDialog] = useState<Dialog>(null)

  const load = useCallback(() => api<{ refs: Reference[] }>('/refs').then(r => setRefs(r.refs)).catch(e => { toastError(e); setRefs([]) }), [])
  useEffect(() => { load() }, [load])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (refs ?? []).filter(r => matches(r, q))
  }, [refs, query])

  const exportAll = async () => {
    try {
      const res = await fetch('/api/refs/export', { credentials: 'same-origin' })
      if (!res.ok) throw new Error('Export failed')
      download(await res.text(), 'references.bib', 'text/plain')
    } catch (e) { toastError(e) }
  }
  const remove = async (ref: Reference) => {
    try { await api(`/refs/${ref.id}`, { method: 'DELETE' }); toast('Reference deleted') } catch (e) { toastError(e) }
    load()
  }
  const copyKey = (key: string) => navigator.clipboard.writeText(`@${key}`).then(() => toast(`Copied @${key}`), () => {})

  return (
    <PageShell title="Reference library">
      <div className="page-head">
        <h1>Reference library</h1>
        <input className="input" type="search" placeholder="Search references" aria-label="Search references" value={query} onChange={e => setQuery(e.target.value)} />
        <button className="btn" onClick={() => setDialog({ kind: 'import' })}><Icon name="upload" size={16} />Import</button>
        <button className="btn" onClick={exportAll} disabled={!refs?.length}><Icon name="download" size={16} />Export .bib</button>
        <button className="btn btn-primary" onClick={() => setDialog({ kind: 'edit', draft: { key: '', type: 'online', fields: {} } })}><Icon name="plus" size={16} />Add reference</button>
      </div>
      <p className="hint" style={{ marginBottom: 16, maxWidth: 760 }}>
        References you keep here work in every document. Type <code>@key</code> for “Smith (2020)” or <code>[@key]</code> for “(Smith, 2020)”
        and the bibliography is added automatically — there is nothing to upload. Each document can turn this off, and pick its citation style, in the editor’s Refs tab.
      </p>

      {!refs ? <div className="spinner" /> : refs.length === 0 ? (
        <div className="empty">
          <Icon name="book" size={44} />
          <h3>Your library is empty</h3>
          <p>Add a reference from a link, a DOI or by hand, or import a .bib file from Zotero, Mendeley or EndNote.</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Key</th><th>Title</th><th>Authors</th><th>Year</th><th>Type</th><th style={{ width: 84 }} /></tr></thead>
            <tbody>
              {visible.map(r => (
                <tr key={r.id} className="clickable" onClick={() => setDialog({ kind: 'edit', draft: { id: r.id, key: r.key, type: r.type, fields: { ...r.fields } } })}>
                  <td><span className="mono strong">{r.key}</span></td>
                  <td className="strong" style={{ maxWidth: 420 }}><div className="truncate" title={plain(r.fields.title)}>{plain(r.fields.title) || <span style={{ color: 'var(--overlay)' }}>Untitled</span>}</div></td>
                  <td style={{ whiteSpace: 'nowrap' }}>{authorsShort(r)}</td>
                  <td>{yearOf(r)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{typeLabel(r.type)}</td>
                  <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                    <button className="icon-btn" title={`Copy @${r.key}`} aria-label={`Copy citation key ${r.key}`} onClick={e => { e.stopPropagation(); copyKey(r.key) }}><Icon name="copy" size={16} /></button>
                    <button className="icon-btn" title="Delete" aria-label={`Delete ${r.key}`} onClick={e => { e.stopPropagation(); setDialog({ kind: 'delete', ref: r }) }}><Icon name="trash" size={16} /></button>
                  </td>
                </tr>
              ))}
              {visible.length === 0 && <tr><td colSpan={6} style={{ textAlign: 'center', padding: 28 }}>Nothing matches “{query}”.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {refs && refs.length > 0 && <p className="hint" style={{ marginTop: 10, fontSize: 12 }}>{refs.length} {refs.length === 1 ? 'reference' : 'references'}</p>}

      {dialog?.kind === 'edit' && <ReferenceForm draft={dialog.draft} library={refs ?? []} onClose={() => setDialog(null)} onSaved={load} />}
      {dialog?.kind === 'import' && <ImportReferences onClose={() => setDialog(null)} onDone={load} />}
      {dialog?.kind === 'delete' && (
        <Confirm title="Delete reference?" action="Delete" danger onClose={() => setDialog(null)} onConfirm={() => remove(dialog.ref)}
          message={<>Documents that cite <code>@{dialog.ref.key}</code> will show an error until the citation is removed or the reference is added again.</>} />
      )}
    </PageShell>
  )
}

function ImportReferences({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [text, setText] = useState('')
  const [replace, setReplace] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)

  const readFiles = async (files: FileList | null) => {
    if (!files?.length) return
    const parts = await Promise.all(Array.from(files).map(f => f.text()))
    setText(t => [t, ...parts].filter(Boolean).join('\n\n'))
  }

  const run = async () => {
    setError('')
    setBusy(true)
    try {
      const r = await api<{ added: number; updated: number; skipped: number; unreadable: number }>('/refs/import', { body: { bibtex: text, replace } })
      const parts = [`${r.added} added`]
      if (r.updated) parts.push(`${r.updated} updated`)
      if (r.skipped) parts.push(`${r.skipped} already in your library`)
      if (r.unreadable) parts.push(`${r.unreadable} could not be read`)
      toast(parts.join(' · '))
      onDone()
      onClose()
    } catch (e) {
      setError((e as ApiError).status === 413 ? 'That is too much to import at once — split the file and import it in parts.' : (e as Error).message)
    } finally { setBusy(false) }
  }

  return (
    <Modal title="Import references" onClose={onClose} width={640} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" disabled={!text.trim() || busy} onClick={run}>{busy ? 'Importing…' : 'Import'}</button>
    </>}>
      <p className="hint" style={{ marginBottom: 12 }}>Choose a <code>.bib</code> file exported from Zotero, Mendeley, EndNote or Google Scholar, or paste BibTeX below.</p>
      {error && <div className="form-error" role="alert">{error}</div>}
      <button className="btn" style={{ marginBottom: 10 }} onClick={() => fileInput.current?.click()}><Icon name="upload" size={16} />Choose .bib file</button>
      <input ref={fileInput} type="file" accept=".bib,.bibtex,.txt" multiple hidden onChange={e => { readFiles(e.target.files); e.target.value = '' }} />
      <textarea className="textarea" rows={11} value={text} onChange={e => setText(e.target.value)} spellCheck={false} aria-label="BibTeX"
        placeholder={'@article{Smith2020,\n  title = {…},\n  author = {Smith, Jane},\n  year = {2020}\n}'} />
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, fontSize: 13 }}>
        <input type="checkbox" checked={replace} onChange={e => setReplace(e.target.checked)} style={{ accentColor: 'var(--accent)' }} />
        Replace references that have the same key
      </label>
    </Modal>
  )
}
