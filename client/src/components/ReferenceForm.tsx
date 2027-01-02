import React, { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { api, ApiError, type Reference } from '../lib/api'
import { ENTRY_TYPES, FIELD_LABELS, fieldsFor, findByLink, isLinkOrDoi, libraryChanged, suggestKey, today, uniqueKey } from '../lib/refs'
import { readNames, separateNames } from '../lib/names'
import { Modal, toast } from './ui'

export type Draft = { id?: string; key: string; type: string; fields: Record<string, string> }

interface Props {
  draft: Draft
  /** The references already kept, to avoid reusing a key or adding a source twice. */
  library: Reference[]
  /** A link or DOI to look up straight away. */
  lookup?: string
  onClose: () => void
  onSaved: (ref: Reference) => void
  /** Offer to cite the new reference as it is added, as “Author (Year)” or “(Author, Year)”. */
  onCite?: (ref: Reference, parenthetical: boolean) => void
}

const NAMES = ['author', 'editor']
const PLACEHOLDERS: Record<string, string> = {
  author: 'Jane Smith, John Doe', editor: 'Jane Smith, John Doe', date: '2021-03-15, 2021-03 or 2021', urldate: '2021-03-15',
}

/** How a list of names was understood, surname first, so a mistake shows before it ends up in a bibliography. */
function NamesRead({ id, names }: { id: string; names: string }) {
  const list = readNames(names)
  if (!list.length) return <div id={id} className="hint names-read">Separate names with commas. Put an organisation in {'{braces}'}.</div>
  return (
    <div id={id} className="hint names-read">
      {list.length === 1 ? 'One name: ' : `${list.length} names: `}
      {list.map((n, i) => <span key={i}>{n.last}{n.first && `, ${n.first}`}</span>)}
      {list.length === 1 && list[0].first && <> If this is an organisation, put it in {'{braces}'}.</>}
    </div>
  )
}

/** Add a reference (by hand, or from a link or DOI) or edit one. */
export function ReferenceForm({ draft, library, lookup: initialLookup, onClose, onSaved, onCite }: Props) {
  const [type, setType] = useState(draft.type)
  const [key, setKey] = useState(draft.key)
  const [fields, setFields] = useState(draft.fields)
  const [keyTouched, setKeyTouched] = useState(!!draft.key)
  /** Names typed in this form. Those from elsewhere are already in BibTeX's format, where commas can mean something else. */
  const [typed, setTyped] = useState<string[]>([])
  const [query, setQuery] = useState(initialLookup ?? '')
  const [looking, setLooking] = useState(!!initialLookup)
  const [saving, setSaving] = useState(false)
  const [notes, setNotes] = useState<string[]>([])
  const [error, setError] = useState('')

  // Web pages are dated to the day; a reference that only has a year keeps its year box.
  const standard = fieldsFor(type).map(f => (f === 'date' && fields.year !== undefined && !fields.date ? 'year' : f))
  // Fields that came from an import but are not part of this type's form are kept and shown below.
  const extra = Object.keys(fields).filter(f => !standard.includes(f))
  const set = (name: string, value: string) => { setFields(f => ({ ...f, [name]: value })); if (NAMES.includes(name)) setTyped(t => (t.includes(name) ? t : [...t, name])) }
  const names = (name: string) => separateNames(fields[name] ?? '', typed.includes(name))
  /** The fields as they are saved, with "and" between names. */
  const entered = { ...fields, ...Object.fromEntries(NAMES.filter(n => fields[n]).map(n => [n, names(n)])) }
  const shownKey = keyTouched ? key : uniqueKey(suggestKey(entered), library)

  const lookupRun = useRef(0)
  const filledByLookup = useRef(false)
  const lookup = useCallback(async (text: string) => {
    const run = ++lookupRun.current
    setError('')
    setNotes([])
    setLooking(true)
    try {
      const found = await api<{ entry: Draft; notes: string[] }>('/refs/lookup', { body: { query: text } })
      if (run !== lookupRun.current) return
      const { entry } = found
      setType(ENTRY_TYPES.some(t => t.id === entry.type) ? entry.type : 'misc')
      setTyped([])
      setFields(entry.type === 'online' ? { ...entry.fields, urldate: today() } : entry.fields)
      setNotes(found.notes)
      filledByLookup.current = true
    } catch (e) {
      if (run !== lookupRun.current) return
      const link = /^https?:\/\//i.test(text.trim())
      // Plenty of sites turn away automated visitors: keep the link so only the rest needs typing.
      if (link && (e as ApiError).status === 422) {
        setType('online')
        // Details from an earlier lookup belong to another page; anything typed by hand is kept.
        const stale = filledByLookup.current
        setFields(f => ({ ...(stale ? {} : f), url: text.trim(), urldate: today() }))
        filledByLookup.current = false
        setError(`${(e as Error).message}. The link is filled in below — please add the other details yourself.`)
      } else setError((e as Error).message)
    } finally { if (run === lookupRun.current) setLooking(false) }
  }, [])
  useEffect(() => { if (initialLookup) lookup(initialLookup) }, [initialLookup, lookup])

  const duplicate = draft.id ? undefined : findByLink(library, fields.url) ?? findByLink(library, fields.doi)

  const save = async (parenthetical?: boolean) => {
    setError('')
    setSaving(true)
    try {
      const body = { key: shownKey, type, fields: entered }
      const { ref } = draft.id
        ? await api<{ ref: Reference }>(`/refs/${draft.id}`, { method: 'PUT', body })
        : await api<{ ref: Reference }>('/refs', { body })
      libraryChanged()
      toast(draft.id ? 'Reference saved' : onCite ? `Added @${ref.key} to your library` : `Added — cite it with @${ref.key}`)
      onSaved(ref)
      // Closing hands the focus back to whatever opened the dialog, so it must be over before the citation
      // goes in and the editor takes the focus.
      flushSync(onClose)
      if (parenthetical !== undefined) onCite?.(ref, parenthetical)
    } catch (err) { setError((err as Error).message); setSaving(false) }
  }

  const ready = !!shownKey && !looking && !saving
  return (
    <Modal title={draft.id ? 'Edit reference' : 'Add reference'} onClose={onClose} width={620}>
      <form onSubmit={e => { e.preventDefault(); if (ready) save(onCite ? false : undefined) }}>
        {!draft.id && (
          <div className="row" style={{ marginBottom: 16 }}>
            <div className="field" style={{ flex: 1 }}>
              <label className="label" htmlFor="rf-lookup">Fill in from a link or DOI</label>
              <input id="rf-lookup" className="input" value={query} onChange={e => setQuery(e.target.value)} placeholder="https://… or 10.1038/nature14539"
                autoCapitalize="none" autoCorrect="off" spellCheck={false}
                onPaste={e => {
                  const text = e.clipboardData.getData('text').trim()
                  if (!query.trim() && isLinkOrDoi(text)) { e.preventDefault(); setQuery(text); lookup(text) }
                }}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (query.trim() && !looking) lookup(query) } }} />
            </div>
            <button type="button" className="btn" style={{ height: 36 }} disabled={!query.trim() || looking} onClick={() => lookup(query)}>{looking ? 'Looking up…' : 'Look up'}</button>
          </div>
        )}
        {error && <div className="form-error" role="alert">{error}</div>}
        {(notes.length > 0 || duplicate) && (
          <div className="form-note" role="status">
            {duplicate && <div>This is already in your library as <code>@{duplicate.key}</code>.</div>}
            {notes.map(n => <div key={n}>{n}</div>)}
          </div>
        )}

        <div className="row" style={{ marginBottom: 14 }}>
          <div className="field" style={{ flex: '1 1 180px' }}>
            <label className="label" htmlFor="rf-type">Type</label>
            <select id="rf-type" className="select" style={{ width: '100%', height: 36 }} value={ENTRY_TYPES.some(t => t.id === type) ? type : 'misc'} onChange={e => setType(e.target.value)}>
              {ENTRY_TYPES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
          </div>
          <div className="field" style={{ flex: '1 1 180px' }}>
            <label className="label" htmlFor="rf-key">Citation key</label>
            <input id="rf-key" className="input mono" value={shownKey} onChange={e => { setKeyTouched(true); setKey(e.target.value.replace(/[^A-Za-z0-9_:-]/g, '')) }}
              placeholder="Smith2020" maxLength={80} required spellCheck={false} />
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '0 14px' }}>
          {[...standard, ...extra].map(name => (
            <div key={name} className="field" style={name === 'title' || name === 'author' ? { gridColumn: '1 / -1' } : undefined}>
              <label className="label" htmlFor={`rf-${name}`}>{FIELD_LABELS[name] ?? name}</label>
              <input id={`rf-${name}`} className="input" value={fields[name] ?? ''} onChange={e => set(name, e.target.value)} placeholder={PLACEHOLDERS[name]}
                aria-describedby={NAMES.includes(name) ? `rf-${name}-read` : undefined} />
              {NAMES.includes(name) && <NamesRead id={`rf-${name}-read`} names={names(name)} />}
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          {onCite && <button type="button" className="btn" disabled={!ready} onClick={() => save(true)}>Add as (Author, Year)</button>}
          <button className="btn btn-primary" disabled={!ready}>{draft.id ? 'Save' : onCite ? 'Add as Author (Year)' : 'Add reference'}</button>
        </div>
      </form>
    </Modal>
  )
}
