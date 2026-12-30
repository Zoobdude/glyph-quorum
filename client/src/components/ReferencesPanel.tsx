import React, { useEffect, useMemo, useState } from 'react'
import type { editor as MonacoEditor } from 'monaco-editor'
import { api, type Reference } from '../lib/api'
import { authorsShort, plain, yearOf, onLibraryChanged } from '../lib/refs'
import { CITATION_STYLES, DEFAULT_CITATION_STYLE, styleLabel, type CitationStyle } from '../lib/citationStyles'
import { Icon } from './ui'

interface Props {
  content: string
  citationStyle: CitationStyle
  onCitationStyleChange: (style: CitationStyle) => void
  useLibrary: boolean
  onUseLibraryChange: (on: boolean) => void
  bibFiles: string[]
  canEdit: boolean
  onCite: () => void
  editorRef: React.RefObject<MonacoEditor.IStandaloneCodeEditor | null>
}

const MAIN_STYLES = CITATION_STYLES.filter(s => s.label).sort((a, b) => a.label!.localeCompare(b.label!))
const ALIASES = CITATION_STYLES.filter(s => s.aliasOf)

/** Keys cited with `@key`, `[@key]` or `#cite(<key>)`, in order of first appearance. */
function citedKeys(content: string): string[] {
  const keys = new Set<string>()
  for (const m of content.matchAll(/(?<![\w@])@([\w:-]+)|#cite\(\s*<([\w:-]+)>/g)) keys.add((m[1] ?? m[2]).replace(/[:-]+$/, ''))
  return [...keys]
}

/** Citation settings and the references this document cites. */
export function ReferencesPanel({ content, citationStyle, onCitationStyleChange, useLibrary, onUseLibraryChange, bibFiles, canEdit, onCite, editorRef }: Props) {
  const [library, setLibrary] = useState<Reference[] | null>(null)
  useEffect(() => {
    let live = true
    const load = () => api<{ refs: Reference[] }>('/refs').then(r => { if (live) setLibrary(r.refs) }).catch(() => { if (live) setLibrary(cur => cur ?? []) })
    load()
    const stop = onLibraryChanged(load)
    return () => { live = false; stop() }
  }, [])

  const keys = useMemo(() => citedKeys(content), [content])
  const cited = useMemo(() => {
    const byKey = new Map((library ?? []).map(r => [r.key, r]))
    return keys.map(k => byKey.get(k)).filter((r): r is Reference => !!r)
  }, [keys, library])

  /** Select the first place the document cites this key. */
  const reveal = (key: string) => {
    const ed = editorRef.current
    const model = ed?.getModel()
    if (!ed || !model) return
    const match = model.findNextMatch(`(?<![\\w@])@${key}\\b|<${key}>`, { lineNumber: 1, column: 1 }, true, true, null, false)
    if (!match) return
    ed.setSelection(match.range)
    ed.revealRangeInCenter(match.range)
    ed.focus()
  }

  return (
    <div className="refs-panel">
      <section>
        <label className="refs-label" htmlFor="citation-style">Citation style</label>
        <select id="citation-style" className="input refs-select" value={citationStyle} disabled={!canEdit}
          onChange={e => onCitationStyleChange(e.target.value)}>
          <optgroup label="Styles">
            {MAIN_STYLES.map(s => (
              <option key={s.id} value={s.id}>{s.label}{s.id === DEFAULT_CITATION_STYLE ? ' (default)' : ''}</option>
            ))}
          </optgroup>
          <optgroup label="Short names">
            {ALIASES.map(s => <option key={s.id} value={s.id}>{s.id} — {styleLabel(s.aliasOf!)}</option>)}
          </optgroup>
        </select>
        <div className="refs-sub mono truncate" title={styleLabel(citationStyle)}>{citationStyle}</div>
      </section>

      {canEdit && (
        <div className="refs-actions">
          <button className="btn btn-primary" onClick={onCite} title="Cite from your library, or add a new reference from a link"><Icon name="quote" size={14} />Cite or add</button>
          <a className="btn" href="/references" target="_blank" rel="noopener" title="Open your reference library"><Icon name="external" size={14} />Library</a>
        </div>
      )}

      <section>
        <div className="refs-label">Cited in this document{cited.length > 0 && <span className="badge" style={{ marginLeft: 6 }}>{cited.length}</span>}</div>
        {!library ? <div className="spinner" style={{ margin: '6px auto' }} /> : cited.length === 0 ? (
          <p className="refs-empty">{useLibrary ? 'Nothing from your library is cited yet.' : 'The reference library is off for this document.'}</p>
        ) : (
          <ul className="refs-list">
            {cited.map(r => (
              <li key={r.id}>
                <button onClick={() => reveal(r.key)} title="Show in document">
                  <span className="t truncate">{plain(r.fields.title) || r.key}</span>
                  <span className="m truncate">{[authorsShort(r), yearOf(r)].filter(Boolean).join(', ')}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="refs-sources">
        <label className="refs-toggle">
          <input type="checkbox" checked={useLibrary} disabled={!canEdit} onChange={e => onUseLibraryChange(e.target.checked)} />
          <span>Look up citations in the reference library</span>
        </label>
        {bibFiles.length > 0 && (
          <p className="refs-sub">Also using {bibFiles.map(f => <code key={f}>{f}</code>).reduce<React.ReactNode[]>((acc, el, i) => (i ? [...acc, ', ', el] : [el]), [])} from Files, which takes priority.</p>
        )}
      </section>

      <p className="refs-hint"><code>@key</code> cites in running text, <code>[@key]</code> in brackets. The bibliography is added at the end.</p>
    </div>
  )
}
