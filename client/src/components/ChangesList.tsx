import React from 'react'
import type { Change } from '../hooks/useCollab'

interface Props {
  changes: Change[]
  trackChanges: boolean
  canEdit: boolean
  onAccept: (id: string) => void
  onReject: (id: string) => void
  onNavigate: (change: Change) => void
}

export function ChangesList({ changes, trackChanges, canEdit, onAccept, onReject, onNavigate }: Props) {
  if (changes.length === 0) {
    return (
      <p style={{ padding: 16, textAlign: 'center', color: 'var(--overlay)', fontSize: 12 }}>
        {trackChanges ? 'No suggestions yet. What you type is added here.' : canEdit ? 'No suggestions. Turn on Track changes in the Tools menu to suggest edits.' : 'No suggestions'}
      </p>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      {canEdit && changes.length > 1 && (
        <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
          <button onClick={() => changes.forEach(c => onAccept(c.id))} style={bulkBtnStyle('var(--green)')}>
            Accept all ({changes.length})
          </button>
          <button onClick={() => changes.forEach(c => onReject(c.id))} style={bulkBtnStyle('var(--red)')}>
            Reject all
          </button>
        </div>
      )}

      {changes.map(change => <ChangeRow key={change.id} change={change} canEdit={canEdit} onAccept={onAccept} onReject={onReject} onNavigate={onNavigate} />)}
    </div>
  )
}

function ChangeRow({ change, canEdit, onAccept, onReject, onNavigate }: {
  change: Change
  canEdit: boolean
  onAccept: (id: string) => void
  onReject: (id: string) => void
  onNavigate: (change: Change) => void
}) {
  const timeStr = new Date(change.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  const isInsert = change.kind === 'insert' || change.summary.startsWith('+')
  const isDelete = change.kind === 'delete' || change.summary.startsWith('-')
  const navigable = change.startOffset !== undefined

  return (
    <div
      onClick={navigable ? () => onNavigate(change) : undefined}
      style={{
        padding: '9px 10px',
        marginBottom: 6,
        borderRadius: 'var(--radius-sm)',
        background: 'var(--surface)',
        border: '1px solid var(--line)',
        borderLeft: `3px solid ${change.authorColor}`,
        animation: 'fadeIn .12s ease',
        cursor: navigable ? 'pointer' : 'default',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3 }}>
        <div style={{ width: 7, height: 7, borderRadius: '50%', background: change.authorColor, flexShrink: 0 }} />
        <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text)' }}>{change.author}</span>
        <span style={{ fontSize: 10, color: 'var(--overlay)', marginLeft: 'auto' }}>{timeStr}</span>
      </div>
      <code style={{
        fontSize: 10,
        fontFamily: "'JetBrains Mono', Menlo, monospace",
        color: isInsert ? 'var(--green)' : isDelete ? 'var(--red)' : 'var(--subtext)',
        wordBreak: 'break-all',
        display: 'block',
        whiteSpace: 'pre-wrap',
        paddingLeft: 0,
      }}>
        {change.summary.slice(0, 120)}{change.summary.length > 120 ? '…' : ''}
      </code>
      {change.note && <div style={{ fontSize: 11, color: 'var(--subtext)', marginTop: 4 }}>{change.note}</div>}

      {canEdit && <div style={{ display: 'flex', gap: 6, marginTop: 7 }}>
        <button onClick={e => { e.stopPropagation(); onAccept(change.id) }} style={rowBtnStyle('var(--green)')}>
          ✓ Accept
        </button>
        <button onClick={e => { e.stopPropagation(); onReject(change.id) }} style={rowBtnStyle('var(--red)')}>
          ✕ Reject
        </button>
      </div>}
    </div>
  )
}

function rowBtnStyle(color: string): React.CSSProperties {
  return {
    fontSize: 11,
    fontWeight: 500,
    padding: '3px 9px',
    borderRadius: 'var(--radius-sm)',
    border: `1px solid ${color}40`,
    background: `${color}14`,
    color,
    cursor: 'pointer',
  }
}

function bulkBtnStyle(color: string): React.CSSProperties {
  return {
    flex: 1,
    fontSize: 11,
    fontWeight: 600,
    padding: '5px 0',
    borderRadius: 'var(--radius-sm)',
    border: `1px solid ${color}40`,
    background: `${color}14`,
    color,
    cursor: 'pointer',
  }
}
