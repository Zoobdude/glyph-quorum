import React, { useEffect, useMemo, useState } from 'react'
import { api, type Reference } from '../lib/api'
import { authorsShort, findByLink, isLinkOrDoi, matches, plain, yearOf } from '../lib/refs'
import { ReferenceForm } from './ReferenceForm'
import { Icon, Modal, toastError } from './ui'

interface Props {
  /** Start from this text, e.g. a link the cursor was on. */
  initialQuery?: string
  onInsert: (text: string) => void
  onClose: () => void
}

const NONE: Reference[] = []

/** Search the reference library and insert a citation at the cursor, or add a new reference and cite it. */
export function CitePicker({ initialQuery = '', onInsert, onClose }: Props) {
  const [refs, setRefs] = useState<Reference[] | null>(null)
  const [query, setQuery] = useState(initialQuery)
  const [index, setIndex] = useState(0)
  const [adding, setAdding] = useState<{ lookup?: string; title?: string } | null>(null)

  useEffect(() => {
    api<{ refs: Reference[] }>('/refs').then(r => setRefs(r.refs)).catch(e => { toastError(e); setRefs([]) })
  }, [])

  const isNew = isLinkOrDoi(query)
  const visible = useMemo(() => {
    if (isNew) { const known = findByLink(refs ?? NONE, query); return known ? [known] : NONE }
    const q = query.trim().toLowerCase()
    return (refs ?? NONE).filter(r => matches(r, q)).slice(0, 60)
  }, [refs, query, isNew])
  useEffect(() => setIndex(0), [query])

  const cite = (r: Reference, parenthetical: boolean) => onInsert(parenthetical ? `[@${r.key}]` : `@${r.key}`)
  const insert = (r: Reference | undefined, parenthetical: boolean) => {
    if (!r) return
    cite(r, parenthetical)
    onClose()
  }

  const addFromLink = () => setAdding({ lookup: query.trim() })
  // The "add" row comes after any reference the library already has for the link.
  const last = visible.length - 1 + (isNew ? 1 : 0)
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setIndex(i => Math.max(0, Math.min(last, i + 1))) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIndex(i => Math.max(0, i - 1)) }
    else if (e.key === 'Enter') {
      e.preventDefault()
      if (!refs) return // still loading: it may turn out to be there already
      if (isNew && index >= visible.length) addFromLink()
      else insert(visible[index], e.shiftKey)
    }
  }

  if (adding) {
    return (
      <ReferenceForm draft={{ key: '', type: 'online', fields: adding.title ? { title: adding.title } : {} }} library={refs ?? NONE} lookup={adding.lookup}
        onClose={onClose} onSaved={() => {}} onCite={cite} />
    )
  }

  const row = (active: boolean): React.CSSProperties => ({
    display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 7, cursor: 'pointer', background: active ? 'var(--accent-soft)' : undefined,
  })
  return (
    <Modal title="Insert citation" onClose={onClose} width={600}>
      <input className="input" type="search" placeholder="Search your library, or paste a link or DOI to add it" aria-label="Search references, or paste a link or DOI" value={query} autoFocus
        autoCapitalize="none" autoCorrect="off" spellCheck={false}
        onChange={e => setQuery(e.target.value)} onKeyDown={onKeyDown} />
      <div role="listbox" aria-label="References" style={{ marginTop: 10, maxHeight: 'min(46vh, 380px)', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
        {!refs ? <div className="spinner" style={{ margin: 12 }} /> : <>
          {visible.length === 0 && !isNew && (
            <p className="hint" style={{ padding: '18px 4px' }}>
              {refs.length === 0 ? 'Your reference library is empty. ' : 'No references match. '}
              Paste a link or DOI above to add one.
            </p>
          )}
          {visible.map((r, i) => (
            <div key={r.id} role="option" aria-selected={i === index} onMouseEnter={() => setIndex(i)} onClick={() => insert(r, false)}
              ref={el => { if (i === index) el?.scrollIntoView({ block: 'nearest' }) }} style={row(i === index)}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="truncate" style={{ fontWeight: 550 }}>{plain(r.fields.title) || r.key}</div>
                <div className="truncate" style={{ fontSize: 12, color: 'var(--subtext)' }}>
                  {[authorsShort(r), yearOf(r)].filter(Boolean).join(', ')} · <span className="mono">@{r.key}</span>
                </div>
              </div>
              {i === index && (
                <button className="btn" style={{ height: 26, fontSize: 12 }} title="Insert as (Author, Year)" onClick={e => { e.stopPropagation(); insert(r, true) }}>(Author, Year)</button>
              )}
            </div>
          ))}
          {isNew && (
            <div role="option" aria-selected={index >= visible.length} onMouseEnter={() => setIndex(visible.length)} onClick={addFromLink} style={row(index >= visible.length)}>
              <Icon name="plus" size={16} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 550 }}>{visible.length ? 'Add it again as a new reference' : 'Add as a new reference'}</div>
                <div className="truncate" style={{ fontSize: 12, color: 'var(--subtext)' }}>{query.trim()}</div>
              </div>
            </div>
          )}
        </>}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 12 }}>
        <p className="hint" style={{ flex: 1, fontSize: 12, margin: 0 }}>
          <kbd>Enter</kbd> inserts <code>@key</code> — “Smith (2020)”. <kbd>Shift</kbd>+<kbd>Enter</kbd> inserts <code>[@key]</code> — “(Smith, 2020)”.
        </p>
        <button className="btn" style={{ flexShrink: 0 }} disabled={!refs} onClick={() => (isNew ? addFromLink() : setAdding({ title: query.trim() || undefined }))}><Icon name="plus" size={14} />New reference</button>
      </div>
    </Modal>
  )
}
