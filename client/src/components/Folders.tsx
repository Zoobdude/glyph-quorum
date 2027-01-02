import React, { useState } from 'react'
import { folderTree, isInside, pathTo, type Folder } from '../lib/folders'
import { Icon, Modal } from './ui'

/** What is being dragged on the home screen. Only known to this page: nothing of it is put in the drag itself. */
export type Item = { kind: 'doc' | 'folder'; id: string; name: string }
type Anchor = HTMLElement | { x: number; y: number }

/** Lets an element take documents and folders dragged onto it. */
export function useDropTarget(accepts: () => boolean, onDrop: () => void) {
  const [over, setOver] = useState(false)
  return {
    over,
    handlers: {
      onDragOver: (e: React.DragEvent) => { if (accepts()) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move'; setOver(true) } },
      onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false) },
      onDrop: (e: React.DragEvent) => { setOver(false); if (accepts()) { e.preventDefault(); e.stopPropagation(); onDrop() } },
    },
  }
}

interface DragProps {
  onDragItem: (item: Item | null) => void
  accepts: (folderId: string | null) => boolean
  onDropInto: (folderId: string | null) => void
}

export const dragSource = (item: Item, onDragItem: (item: Item | null) => void) => ({
  draggable: true,
  onDragStart: (e: React.DragEvent) => {
    e.dataTransfer.effectAllowed = 'move'
    // Safari and Firefox only start a drag that carries something.
    e.dataTransfer.setData('application/x-folio-item', item.kind)
    onDragItem(item)
  },
  onDragEnd: () => onDragItem(null),
})

export function FolderCard({ folder, count, where, onOpen, onMenu, ...drag }: DragProps & {
  folder: Folder; count: number
  /** The folder it is in, when that is not the one being shown. */
  where?: string
  onOpen: (f: Folder) => void
  onMenu: (f: Folder, anchor: Anchor) => void
}) {
  const { over, handlers } = useDropTarget(() => drag.accepts(folder.id), () => drag.onDropInto(folder.id))
  return (
    <div className={`folder-card${over ? ' over' : ''}`} role="link" tabIndex={0} aria-label={`Folder ${folder.name}`}
      onClick={() => onOpen(folder)}
      onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(folder) }}
      onContextMenu={e => { e.preventDefault(); onMenu(folder, { x: e.clientX, y: e.clientY }) }}
      {...dragSource({ kind: 'folder', id: folder.id, name: folder.name }, drag.onDragItem)} {...handlers}>
      <Icon name="folder" size={20} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="t truncate" title={folder.name}>{folder.name}</div>
        <div className="s truncate">{count === 0 ? 'Empty' : `${count} ${count === 1 ? 'item' : 'items'}`}{where && ` · in ${where}`}</div>
      </div>
      <button className="icon-btn" aria-label={`Actions for folder ${folder.name}`} onClick={e => { e.stopPropagation(); onMenu(folder, e.currentTarget) }}><Icon name="more" /></button>
    </div>
  )
}

/** The way back out of a folder. Things can be dropped on each step. */
export function FolderPath({ folders, id, onGo, ...drag }: DragProps & { folders: Folder[]; id: string; onGo: (id: string | null) => void }) {
  const path = pathTo(folders, id)
  return (
    <h1 className="folder-path">
      <Step label="My documents" id={null} onGo={onGo} {...drag} />
      {path.map((f, i) => (
        <React.Fragment key={f.id}>
          <span aria-hidden="true">/</span>
          {i === path.length - 1 ? <span className="truncate" aria-current="page">{f.name}</span> : <Step label={f.name} id={f.id} onGo={onGo} {...drag} />}
        </React.Fragment>
      ))}
    </h1>
  )
}

function Step({ label, id, onGo, accepts, onDropInto }: DragProps & { label: string; id: string | null; onGo: (id: string | null) => void }) {
  const { over, handlers } = useDropTarget(() => accepts(id), () => onDropInto(id))
  return <button className={`truncate${over ? ' over' : ''}`} onClick={() => onGo(id)} {...handlers}>{label}</button>
}

/** Choose where to move a document or folder. */
export function MoveDialog({ item, from, folders, onMove, onCreate, onClose }: {
  item: Item; from: string | null; folders: Folder[]
  onMove: (to: string | null) => void
  /** Resolves to the new folder's id, or null if it could not be made. */
  onCreate: (name: string, parentId: string | null) => Promise<string | null>
  onClose: () => void
}) {
  const [to, setTo] = useState<string | null>(from)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const rows = [{ id: null, name: 'My documents', depth: 0 }, ...folderTree(folders).map(({ folder, depth }) => ({ id: folder.id, name: folder.name, depth: depth + 1 }))]

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim() || busy) return
    setBusy(true)
    const id = await onCreate(name.trim(), to)
    setBusy(false)
    if (id) { setTo(id); setName('') }
  }

  return (
    <Modal title={`Move “${item.name}”`} width={460} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" disabled={to === from || busy} onClick={() => { onMove(to); onClose() }}>Move here</button>
    </>}>
      <div className="move-list" role="listbox" aria-label="Folders">
        {rows.map(r => (
          <button key={r.id ?? 'top'} type="button" role="option" aria-selected={to === r.id} style={{ paddingLeft: 12 + r.depth * 18 }}
            disabled={item.kind === 'folder' && isInside(folders, r.id, item.id)} onClick={() => setTo(r.id)}>
            <Icon name={r.id ? 'folder' : 'file'} size={16} /><span className="truncate">{r.name}</span>{r.id === from && <small>now here</small>}
          </button>
        ))}
      </div>
      <form onSubmit={create} style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <input className="input" aria-label="New folder name" placeholder={`New folder in ${rows.find(r => r.id === to)?.name ?? 'My documents'}`} value={name} maxLength={80} onChange={e => setName(e.target.value)} />
        <button type="submit" className="btn" disabled={!name.trim() || busy}>Create</button>
      </form>
    </Modal>
  )
}
