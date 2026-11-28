import React, { useState, useRef, useEffect } from 'react'
import * as monaco from 'monaco-editor'
import type { Comment, UserPresence, Change, CitationStyle } from '../hooks/useCollab'
import { ReferencesPanel } from './ReferencesPanel'
import { ASSET_DRAG_TYPE, imageMarkup, isImageName as isImage, renameReferences, splitExtension } from '../lib/assetDrag'
import { AssetNameDialog } from './AssetNameDialog'
import { CommentThread } from './CommentThread'
import { ChangesList } from './ChangesList'
import type { useAssets } from '../hooks/useAssets'
import { assetUrl, formatSize } from '../lib/api'
import { Icon, toast } from './ui'
import type { editor as MonacoEditor } from 'monaco-editor'

type Tab = 'comments' | 'changes' | 'refs' | 'assets' | 'users'

interface Props {
  comments: Comment[]
  changes: Change[]
  trackChanges: boolean
  users: UserPresence[]
  ownName: string
  ownColor: string
  docId: string
  editorRef: React.RefObject<MonacoEditor.IStandaloneCodeEditor | null>
  onAddComment: (c: Omit<Comment, 'id' | 'createdAt' | 'author' | 'authorColor'> & { text: string }) => void
  onResolveComment: (id: string) => void
  onAcceptChange: (id: string) => void
  onRejectChange: (id: string) => void
  citationStyle: CitationStyle
  onCitationStyleChange: (style: CitationStyle) => void
  canEdit: boolean
  assetStore: ReturnType<typeof useAssets>
  onAssetsChanged: () => void
  useLibrary: boolean
  onUseLibraryChange: (on: boolean) => void
  onCite: () => void
  content: string
}

export function Sidebar({ comments, changes, trackChanges, users, ownName, ownColor, docId, editorRef, onAddComment, onResolveComment, onAcceptChange, onRejectChange, citationStyle, onCitationStyleChange, canEdit, assetStore, onAssetsChanged, useLibrary, onUseLibraryChange, onCite, content }: Props) {
  const [collapsed, setCollapsed] = useState(false)
  const [tab, setTab] = useState<Tab>('comments')
  const [draft, setDraft] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [dragOver, setDragOver] = useState(false)
  const { assets, uploading, error: assetError, refresh } = assetStore
  const upload = async (files: FileList) => { await assetStore.upload(files); onAssetsChanged() }
  const remove = async (name: string) => { await assetStore.remove(name); onAssetsChanged() }
  const [renaming, setRenaming] = useState<string | null>(null)

  /** Rename on the server, then update every reference to it in the source. */
  const rename = async (from: string, to: string) => {
    await assetStore.rename(from, to)
    const ed = editorRef.current
    const updated = ed ? renameReferences(ed, from, to) : 0
    onAssetsChanged()
    toast(updated ? `Renamed, and updated ${updated} ${updated === 1 ? 'reference' : 'references'} in the document` : 'Renamed')
  }

  /** Insert a reference to an uploaded file at the cursor. */
  const insertAsset = (name: string) => {
    const ed = editorRef.current
    const sel = ed?.getSelection()
    if (!ed || !sel || !canEdit) return
    if (!isImage(name)) return
    ed.executeEdits('insert-asset', [{ range: sel, text: imageMarkup(name), forceMoveMarkers: true }])
    ed.focus()
  }

  useEffect(() => { if (tab === 'assets' || tab === 'refs') refresh() }, [tab, refresh])

  const addComment = () => {
    const ed = editorRef.current
    const text = draft.trim()
    if (!text || !ed) return
    const sel = ed.getSelection()
    const pos = ed.getPosition()
    const range = sel
      ? { startLineNumber: sel.startLineNumber, startColumn: sel.startColumn, endLineNumber: sel.endLineNumber, endColumn: sel.endColumn }
      : { startLineNumber: pos?.lineNumber ?? 1, startColumn: pos?.column ?? 1, endLineNumber: pos?.lineNumber ?? 1, endColumn: pos?.column ?? 1 }
    onAddComment({ text, range, resolved: false })
    setDraft('')
  }

  const activeComments = comments.filter(c => !c.resolved)
  const resolvedComments = comments.filter(c => c.resolved)
  const pendingChanges = changes.filter(c => c.status === 'pending')

  const navigateToChange = (change: Change) => {
    const ed = editorRef.current
    const model = ed?.getModel()
    if (!ed || !model || change.startOffset === undefined) return
    const pos = model.getPositionAt(change.startOffset)
    ed.revealLineInCenter(pos.lineNumber)
    ed.setPosition(pos)
    ed.focus()
  }

  const tabs: { id: Tab; label: string; title?: string; count?: number }[] = [
    { id: 'comments', label: 'Comments', count: activeComments.length },
    { id: 'changes',  label: 'Changes', count: pendingChanges.length },
    { id: 'refs',     label: 'Refs', title: 'References and citation style' },
    { id: 'assets',   label: 'Files' },
    { id: 'users',    label: 'People', count: users.length + 1 },
  ]

  if (collapsed) {
    return (
      <div className="panel" style={{ flex: 'none', flexDirection: 'column', alignItems: 'center', gap: 6, padding: '8px 4px' }}>
        <button onClick={() => setCollapsed(false)} title="Expand sidebar" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--subtext)', fontSize: 18, lineHeight: 1, padding: 4 }}>‹</button>
        {activeComments.length > 0 && (
          <span style={{ fontSize: 10, fontWeight: 600, color: 'var(--accent)', background: 'var(--accent-soft)', borderRadius: 10, padding: '1px 5px' }}>{activeComments.length}</span>
        )}
        {pendingChanges.length > 0 && (
          <span style={{ fontSize: 10, fontWeight: 600, color: 'var(--green)', background: 'var(--green-soft)', borderRadius: 10, padding: '1px 5px' }}>{pendingChanges.length}</span>
        )}
      </div>
    )
  }

  return (
    <div className="panel hide-narrow" style={{ flex: 'none', width: 'var(--sidebar-w)', flexDirection: 'column' }}>
      {/* Tab bar with collapse button */}
      <div className="side-tabs" role="tablist" style={{ display: 'flex', borderBottom: '1px solid var(--line)', flexShrink: 0 }}>
        {tabs.map(t => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            title={t.title}
            onClick={() => setTab(t.id)}
            style={{
              padding: '11px 7px',
              fontSize: 12,
              fontWeight: 600,
              whiteSpace: 'nowrap',
              background: 'none',
              border: 'none',
              borderBottom: tab === t.id ? '2px solid var(--accent)' : '2px solid transparent',
              cursor: 'pointer',
              color: tab === t.id ? 'var(--accent)' : 'var(--overlay)',
              transition: 'color .1s',
              marginBottom: -1,
            }}
          >
            {t.label}
            {!!t.count && <span className="side-count">{t.count}</span>}
          </button>
        ))}
        <div style={{ flex: 1 }} />
        <button
          onClick={() => setCollapsed(true)}
          title="Collapse sidebar"
          style={{ background: 'none', border: 'none', borderBottom: '2px solid transparent', cursor: 'pointer', color: 'var(--overlay)', fontSize: 13, padding: '10px 8px', flexShrink: 0, marginBottom: -1 }}
        >
          ›
        </button>
      </div>

      {/* Content */}
      <div style={{ flex: 1, overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {tab === 'comments' && (
          <>
            {canEdit && <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <textarea
                ref={textareaRef}
                value={draft}
                onChange={e => setDraft(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); addComment() } }}
                placeholder="Add a comment at cursor…"
                rows={2}
                style={{
                  resize: 'none',
                  fontSize: 12,
                  padding: '7px 9px',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--line)',
                  background: 'var(--surface)',
                  color: 'var(--text)',
                  fontFamily: 'inherit',
                  outline: 'none',
                }}
              />
              <button
                onClick={addComment}
                disabled={!draft.trim()}
                style={{
                  fontSize: 12,
                  fontWeight: 500,
                  padding: '5px 12px',
                  borderRadius: 'var(--radius-sm)',
                  cursor: draft.trim() ? 'pointer' : 'default',
                  background: draft.trim() ? 'var(--accent)' : 'var(--track)',
                  color: draft.trim() ? '#fff' : 'var(--overlay)',
                  border: 'none',
                  alignSelf: 'flex-end',
                  transition: 'background .1s',
                }}
              >
                Comment <kbd style={{ fontSize: 9, opacity: 0.7, fontFamily: 'inherit' }}>⌘↵</kbd>
              </button>
            </div>}

            {activeComments.map(c => (
              <CommentThread
                key={c.id}
                comment={c}
                onResolve={canEdit ? onResolveComment : () => {}}
                onNavigate={() => {
                  const ed = editorRef.current
                  if (!ed) return
                  ed.revealLineInCenter(c.range.startLineNumber)
                  // Select the highlighted range, or just place cursor if zero-width
                  const { startLineNumber: sl, startColumn: sc, endLineNumber: el, endColumn: ec } = c.range
                  if (sl === el && sc === ec) {
                    ed.setPosition({ lineNumber: sl, column: sc })
                  } else {
                    ed.setSelection(new monaco.Range(sl, sc, el, ec))
                  }
                  ed.focus()
                }}
              />
            ))}

            {resolvedComments.length > 0 && (
              <details style={{ marginTop: 4 }}>
                <summary style={{ fontSize: 11, color: 'var(--overlay)', cursor: 'pointer', userSelect: 'none' }}>
                  {resolvedComments.length} resolved
                </summary>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                  {resolvedComments.map(c => (
                    <CommentThread key={c.id} comment={c} onResolve={onResolveComment} />
                  ))}
                </div>
              </details>
            )}

            {activeComments.length === 0 && !draft && (
              <p style={{ textAlign: 'center', color: 'var(--overlay)', fontSize: 12, paddingTop: 8 }}>
                No open comments
              </p>
            )}
          </>
        )}

        {tab === 'changes' && (
          <ChangesList
            changes={changes}
            trackChanges={trackChanges}
            onAccept={onAcceptChange}
            onReject={onRejectChange}
            onNavigate={navigateToChange}
          />
        )}

        {tab === 'refs' && (
          <ReferencesPanel
            content={content}
            citationStyle={citationStyle}
            onCitationStyleChange={onCitationStyleChange}
            useLibrary={useLibrary}
            onUseLibraryChange={onUseLibraryChange}
            bibFiles={assets.filter(a => /\.bib$/i.test(a.name)).map(a => a.name)}
            canEdit={canEdit}
            onCite={onCite}
            editorRef={editorRef}
          />
        )}

        {tab === 'assets' && (
          <>
            {/* Drop zone / upload button */}
            {canEdit && <div
              onClick={() => fileInputRef.current?.click()}
              onDragOver={e => { e.preventDefault(); setDragOver(true) }}
              onDragLeave={() => setDragOver(false)}
              onDrop={e => {
                e.preventDefault()
                setDragOver(false)
                if (e.dataTransfer.files.length) upload(e.dataTransfer.files)
              }}
              style={{
                width: '100%',
                padding: '16px 0',
                textAlign: 'center',
                fontSize: 12,
                borderRadius: 'var(--radius-sm)',
                border: `1px dashed ${dragOver ? 'var(--accent)' : 'var(--line-strong)'}`,
                background: dragOver ? 'var(--accent-soft)' : 'var(--surface)',
                color: uploading ? 'var(--overlay)' : dragOver ? 'var(--accent)' : 'var(--subtext)',
                cursor: uploading ? 'default' : 'pointer',
                transition: 'border-color .1s, background .1s',
              }}
            >
              {uploading ? 'Uploading…' : 'Click or drop images or a .bib file to upload'}
            </div>}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,.svg,.pdf,.bib"
              style={{ display: 'none' }}
              onChange={e => { if (e.target.files) upload(e.target.files); e.target.value = '' }}
            />

            {/* Error */}
            {assetError && (
              <p style={{ fontSize: 11, color: 'var(--red)', lineHeight: 1.4 }}>{assetError}</p>
            )}

            {/* Usage hint */}
            {canEdit && assets.some(a => isImage(a.name)) && (
              <p style={{ fontSize: 11, color: 'var(--overlay)', lineHeight: 1.5 }}>
                Drag an image into the editor, or click it to insert at the cursor.
              </p>
            )}

            {/* Asset list */}
            {assets.length === 0 && !uploading && (
              <p style={{ textAlign: 'center', color: 'var(--overlay)', fontSize: 12, paddingTop: 4 }}>
                No files yet
              </p>
            )}
            <div className="asset-grid">
              {assets.map(a => {
                const image = isImage(a.name)
                const draggable = image && canEdit
                return (
                  <div key={a.name} className="asset" draggable={draggable}
                    onDragStart={draggable ? e => {
                      e.dataTransfer.effectAllowed = 'copy'
                      e.dataTransfer.setData(ASSET_DRAG_TYPE, a.name)
                      e.dataTransfer.setData('text/plain', imageMarkup(a.name))
                    } : undefined}>
                    <button className="pic" disabled={!draggable} title={draggable ? 'Drag into the document, or click to insert at the cursor' : a.name} onClick={() => insertAsset(a.name)}>
                      {image
                        ? <img src={assetUrl(docId, a.name, a.modified)} alt="" loading="lazy" decoding="async" draggable={false} />
                        : <Icon name={/\.bib$/i.test(a.name) ? 'book' : 'file'} size={28} />}
                    </button>
                    <div className="meta">
                      <div className="n truncate" title={a.name}>{a.name}</div>
                      <div className="z">
                        {formatSize(a.size)} · <a href={`${assetUrl(docId, a.name)}?download`} download={a.name}>Download</a>
                      </div>
                    </div>
                    {canEdit && <button className="icon-btn x ren" onClick={() => setRenaming(a.name)} aria-label={`Rename ${a.name}`} title="Rename file"><Icon name="edit" size={13} /></button>}
                    {canEdit && <button className="icon-btn x" onClick={() => remove(a.name)} aria-label={`Delete ${a.name}`} title="Delete file"><Icon name="x" size={14} /></button>}
                  </div>
                )
              })}
            </div>
            {renaming && (() => {
              const [base, ext] = splitExtension(renaming)
              return <AssetNameDialog title="Rename file" action="Rename" initial={base} extension={ext}
                previewUrl={isImage(renaming) ? assetUrl(docId, renaming) : undefined}
                taken={assets.map(a => a.name).filter(n => n !== renaming)}
                note="References to this file in the document are updated too."
                onSubmit={to => rename(renaming, to)} onClose={() => setRenaming(null)} />
            })()}
          </>
        )}

        {tab === 'users' && (
          <>
            <UserRow name={ownName} color={ownColor} label="You" />
            {users.map(u => <UserRow key={u.clientId} name={u.name} color={u.color} />)}
          </>
        )}
      </div>
    </div>
  )
}

function UserRow({ name, color, label }: { name: string; color: string; label?: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 4px', borderBottom: '1px solid var(--line)' }}>
      <div style={{ width: 9, height: 9, borderRadius: '50%', background: color, flexShrink: 0 }} />
      <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--text)' }}>{name}</span>
      {label && <span style={{ fontSize: 11, color: 'var(--overlay)', marginLeft: 2 }}>{label}</span>}
      <div style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--green)', marginLeft: 'auto' }} />
    </div>
  )
}
