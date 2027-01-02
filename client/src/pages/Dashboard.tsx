import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, thumbUrl, timeAgo, type DocMeta, type DocView } from '../lib/api'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { isInside, pathTo, tidyFolders, type Folder } from '../lib/folders'
import { FolderCard, FolderPath, MoveDialog, dragSource, type Item } from '../components/Folders'
import { TEMPLATES, TEMPLATE_GROUPS } from '../lib/templates'
import { APP_NAME } from '../lib/brand'
import { Logo } from '../components/Logo'
import { AccountMenu, useUser } from '../auth'
import { Confirm, Icon, Menu, MenuItem, Prompt, toast, toastError, type IconName } from '../components/ui'
import { ShareDialog } from '../components/ShareDialog'

const VIEWS: { id: Exclude<DocView, 'templates'>; label: string; icon: IconName; empty: [string, string] }[] = [
  { id: 'mine',    label: 'My documents',   icon: 'file',  empty: ['No documents yet', 'Create a document or drop a .typ file here to get started.'] },
  { id: 'shared',  label: 'Shared with me', icon: 'users', empty: ['Nothing shared with you yet', 'Documents other people share with you will appear here.'] },
  { id: 'recent',  label: 'Recent',         icon: 'clock', empty: ['No recent documents', 'Documents you open will appear here.'] },
  { id: 'starred', label: 'Starred',        icon: 'star',  empty: ['No starred documents', 'Star the documents you want to find quickly.'] },
  { id: 'trash',   label: 'Trash',          icon: 'trash', empty: ['Trash is empty', 'Documents you move to the trash can be restored from here.'] },
]

type Sort = 'modified' | 'title'
type Layout = 'grid' | 'list'
type Dialog =
  | { kind: 'rename' | 'share' | 'delete' | 'template'; doc: DocMeta }
  | { kind: 'rename-folder' | 'delete-folder'; folder: Folder }
  | { kind: 'new-folder' }
  | { kind: 'move'; item: Item; from: string | null }
  | null

const stored = <T extends string>(key: string, fallback: T): T => {
  try { return (localStorage.getItem(key) as T) || fallback } catch { return fallback }
}

export function Dashboard() {
  const user = useUser()
  const navigate = useNavigate()
  const [view, setView] = useState<DocView>('mine')
  const [docs, setDocs] = useState<DocMeta[] | null>(null)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>(() => stored('gq-sort', 'modified'))
  const [layout, setLayout] = useState<Layout>(() => stored('gq-layout', 'grid'))
  const [menu, setMenu] = useState<{ doc: DocMeta; anchor: HTMLElement | { x: number; y: number } } | null>(null)
  const [folderMenu, setFolderMenu] = useState<{ folder: Folder; anchor: HTMLElement | { x: number; y: number } } | null>(null)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [dragging, setDragging] = useState(false)
  const [templates, setTemplates] = useState<DocMeta[]>([])
  const fileInput = useRef<HTMLInputElement>(null)
  const requestId = useRef(0)
  const [folders, setFolders] = useState<Folder[] | null>(null)
  /** Being dragged, to be dropped on a folder. */
  const dragged = useRef<Item | null>(null)
  // The open folder is in the address, so the back button leaves it and coming back from a document returns to it.
  const [params] = useSearchParams()
  const openId = params.get('folder')
  const folder = view === 'mine' ? folders?.find(f => f.id === openId) : undefined
  const here = folder?.id ?? null

  useEffect(() => { document.title = APP_NAME }, [])
  useEffect(() => { try { localStorage.setItem('gq-sort', sort); localStorage.setItem('gq-layout', layout) } catch {} }, [sort, layout])

  const load = useCallback(async (v: DocView = view) => {
    const id = ++requestId.current
    try {
      const { docs } = await api<{ docs: DocMeta[] }>(`/docs?view=${v}`)
      if (id === requestId.current) setDocs(docs)
    } catch (e) {
      if (id === requestId.current) { setDocs([]); toastError(e) }
    }
  }, [view])

  useEffect(() => { setDocs(null); load(view) }, [view]) // eslint-disable-line react-hooks/exhaustive-deps
  const loadFolders = useCallback(async () => {
    try { setFolders(tidyFolders((await api<{ folders: Folder[] }>('/folders')).folders)) }
    catch (e) { setFolders(f => f ?? []); toastError(e) }
  }, [])
  // Pick up edits made in other tabs when the user comes back to this one.
  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === 'visible') { load(); loadFolders() } }
    document.addEventListener('visibilitychange', onFocus)
    return () => document.removeEventListener('visibilitychange', onFocus)
  }, [load, loadFolders])

  const loadTemplates = useCallback(async () => {
    try { setTemplates((await api<{ docs: DocMeta[] }>('/docs?view=templates')).docs) }
    catch (e) { toastError(e) }
  }, [])
  useEffect(() => { if (view === 'mine') loadTemplates() }, [view, loadTemplates])

  useEffect(() => { loadFolders() }, [loadFolders])
  useEffect(() => { if (openId) { setView('mine'); setQuery('') } }, [openId])
  useEffect(() => { if (openId && folders && !folders.some(f => f.id === openId)) navigate('/', { replace: true }) }, [openId, folders, navigate])
  const goTo = (id: string | null) => { setQuery(''); navigate(id ? `/?folder=${id}` : '/') }
  const show = (v: DocView) => { setView(v); if (openId) navigate('/') }

  const visible = useMemo(() => {
    if (!docs || (view === 'mine' && !folders)) return null
    const q = query.trim().toLowerCase()
    const list = q ? docs.filter(d => d.title.toLowerCase().includes(q) || d.ownerName.toLowerCase().includes(q)) : view === 'mine' ? docs.filter(d => (folders!.some(f => f.id === d.folderId) ? d.folderId : null) === here)
      : docs.slice()
    if (sort === 'title') list.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true }))
    else if (view !== 'recent' && view !== 'trash') list.sort((a, b) => b.updatedAt - a.updatedAt)
    return list
  }, [docs, query, sort, view, folders, here])

  const shownFolders = useMemo(() => {
    if (view !== 'mine' || !folders || !docs) return []
    const q = query.trim().toLowerCase()
    return folders.filter(f => (q ? f.name.toLowerCase().includes(q) : f.parentId === here))
  }, [folders, docs, query, view, here])
  const countIn = (id: string) => (docs?.filter(d => d.folderId === id).length ?? 0) + (folders?.filter(f => f.parentId === id).length ?? 0)
  /** Search looks in every folder, so it says which one something is in. */
  const nameOf = (id: string | null) => (query && view === 'mine' ? folders?.find(f => f.id === id)?.name : undefined)

  // ── Actions ────────────────────────────────────────────────────────────────

  // New documents start as drafts: nothing is saved to your lists until you change something.
  const create = async (title?: string, content?: string, template = false) => {
    try {
      const { id } = await api<{ id: string }>('/docs', { body: { title, content, draft: true, template, folderId: template ? null : here } })
      navigate(`/d/${id}`)
    } catch (e) { toastError(e) }
  }
  const createFromOwn = async (doc: DocMeta) => {
    try {
      const { id } = await api<{ id: string }>(`/docs/${doc.id}/copy`, { body: { as: 'document', folderId: here } })
      navigate(`/d/${id}`)
    } catch (e) { toastError(e) }
  }
  const saveAsTemplate = async (doc: DocMeta, title: string) => {
    try {
      await api(`/docs/${doc.id}/copy`, { body: { as: 'template', title } })
      toast('Saved to My templates')
      loadTemplates()
    } catch (e) { toastError(e) }
  }

  const importFiles = async (files: File[]) => {
    const typ = files.filter(f => /\.(typ|txt)$/i.test(f.name) && f.size <= 2 * 1024 * 1024)
    if (typ.length === 0) { toast('Only .typ files up to 2 MB can be imported', true); return }
    try {
      const ids: string[] = []
      for (const f of typ.slice(0, 20)) {
        const { id } = await api<{ id: string }>('/docs', { body: { title: f.name.replace(/\.(typ|txt)$/i, ''), content: await f.text(), folderId: here } })
        ids.push(id)
      }
      if (ids.length === 1) navigate(`/d/${ids[0]}`)
      else { toast(`Imported ${ids.length} documents`); setView('mine'); load('mine') }
    } catch (e) { toastError(e) }
  }

  /** Apply a change optimistically, then confirm with the server (reloading on failure). */
  const mutate = async (update: (docs: DocMeta[]) => DocMeta[], call: () => Promise<unknown>, done?: string) => {
    setDocs(d => d && update(d))
    setTemplates(update)
    try { await call(); if (done) toast(done) }
    catch (e) { toastError(e); load(); loadTemplates() }
  }
  const patch = (doc: DocMeta, body: Partial<Pick<DocMeta, 'title' | 'starred'>> & { trashed?: boolean }, update: (docs: DocMeta[]) => DocMeta[], done?: string) =>
    mutate(update, () => api(`/docs/${doc.id}`, { method: 'PATCH', body }), done)
  const without = (doc: DocMeta) => (docs: DocMeta[]) => docs.filter(d => d.id !== doc.id)
  const replace = (doc: DocMeta, changes: Partial<DocMeta>) => (docs: DocMeta[]) => docs.map(d => (d.id === doc.id ? { ...d, ...changes } : d))

  const toggleStar = (doc: DocMeta) =>
    patch(doc, { starred: !doc.starred }, view === 'starred' && doc.starred ? without(doc) : replace(doc, { starred: !doc.starred }))
  const duplicate = async (doc: DocMeta) => {
    try {
      await api(`/docs/${doc.id}/copy`, { method: 'POST' })
      toast('Copy created in My documents')
      if (view === 'mine') load()
    } catch (e) { toastError(e) }
  }

  // ── Folders ────────────────────────────────────────────────────────────────

  const changeFolders = async (update: (folders: Folder[]) => Folder[], call: () => Promise<unknown>, done?: string) => {
    setFolders(f => f && tidyFolders(update(f)))
    try { await call(); if (done) toast(done) }
    catch (e) { toastError(e); loadFolders(); load() }
  }
  const createFolder = async (name: string, parentId: string | null): Promise<string | null> => {
    try {
      const made = (await api<{ folder: Folder }>('/folders', { body: { name, parentId } })).folder
      setFolders(f => tidyFolders([...(f ?? []), made]))
      return made.id
    } catch (e) { toastError(e); return null }
  }
  const moveTo = (item: Item, to: string | null) => {
    const done = `Moved to ${folders?.find(f => f.id === to)?.name ?? 'My documents'}`
    if (item.kind === 'doc') mutate(docs => docs.map(d => (d.id === item.id ? { ...d, folderId: to } : d)), () => api(`/docs/${item.id}`, { method: 'PATCH', body: { folderId: to } }), done)
    else changeFolders(all => all.map(f => (f.id === item.id ? { ...f, parentId: to } : f)), () => api(`/folders/${item.id}`, { method: 'PATCH', body: { parentId: to } }), done)
  }
  const removeFolder = (f: Folder) => {
    setDocs(d => d && d.map(x => (x.folderId === f.id ? { ...x, folderId: f.parentId } : x)))
    if (f.id === here) goTo(f.parentId)
    changeFolders(all => all.filter(x => x.id !== f.id).map(x => (x.parentId === f.id ? { ...x, parentId: f.parentId } : x)), () => api(`/folders/${f.id}`, { method: 'DELETE' }), 'Folder deleted')
  }
  const placeOf = (item: Item) => (item.kind === 'doc' ? docs?.find(d => d.id === item.id)?.folderId : folders?.find(f => f.id === item.id)?.parentId) ?? null
  const drag = {
    onDragItem: (item: Item | null) => { dragged.current = item },
    accepts: (to: string | null) => {
      const item = dragged.current
      return !!item && placeOf(item) !== to && !(item.kind === 'folder' && isInside(folders ?? [], to, item.id))
    },
    onDropInto: (to: string | null) => { const item = dragged.current; dragged.current = null; if (item) moveTo(item, to) },
  }

  const open = (doc: DocMeta) => { if (!doc.trashedAt) navigate(`/d/${doc.id}`) }
  const openMenu = (doc: DocMeta, anchor: HTMLElement | { x: number; y: number }) => setMenu({ doc, anchor })

  const current = VIEWS.find(v => v.id === view)!
  const m = menu?.doc

  /** Inside a folder, what is in it comes first. */
  const starters = view === 'mine' && !query && (
    <section aria-label="Start a new document">
      <h2 className="section-title">Start a new document</h2>
      <div className="template-group">
        <h3 className="template-group-title">My templates</h3>
        <div className="templates">
          <button className="template" onClick={() => create('Untitled template', '', true)} title="Write a template from scratch">
            <div className="sheet blank"><Icon name="plus" size={34} /></div>
            <div className="name">New template</div>
          </button>
          {templates.map(t => (
            <div key={t.id} className="template own" onContextMenu={e => { e.preventDefault(); openMenu(t, { x: e.clientX, y: e.clientY }) }}>
              <button className="use" onClick={() => createFromOwn(t)} title={`New document from ${t.title}`}>
                <div className="sheet thumb" aria-hidden="true"><Thumb doc={t} /></div>
                <div className="name truncate">{t.title}</div>
              </button>
              <button className="icon-btn more" aria-label={`Actions for template ${t.title}`} onClick={e => openMenu(t, e.currentTarget)}><Icon name="more" /></button>
            </div>
          ))}
        </div>
      </div>
      {TEMPLATE_GROUPS.map((group, gi) => (
        <div key={group} className="template-group">
          <h3 className="template-group-title">{group}</h3>
          <div className="templates">
            {gi === 0 && (
              <button className="template" onClick={() => create()} title="An empty document">
                <div className="sheet blank"><Icon name="plus" size={34} /></div>
                <div className="name">Blank</div>
              </button>
            )}
            {TEMPLATES.filter(t => t.group === group).map(t => (
              <button key={t.id} className="template" onClick={() => create(t.title, t.content)}
                title={t.description} aria-label={`${t.name}: ${t.description}`}>
                <div className="sheet thumb" aria-hidden="true">
                  <img src={`/templates/${t.id}.png`} alt="" loading="lazy" draggable={false} />
                </div>
                <div className="name">{t.name}</div>
              </button>
            ))}
          </div>
        </div>
      ))}
    </section>
  )

  return (
    <div className="dash">
      <header className="dash-top">
        <Link to="/" className="brand"><Logo /><b>{APP_NAME}</b></Link>
        <div className="dash-search">
          <Icon name="search" />
          <input className="input" type="search" placeholder="Search documents" aria-label="Search documents" value={query} onChange={e => setQuery(e.target.value)} />
        </div>
        <AccountMenu />
      </header>

      <nav className="dash-nav" aria-label="Document views">
        <button className="btn btn-primary btn-lg" onClick={() => create()}><Icon name="plus" />New document</button>
        {VIEWS.map(v => (
          <button key={v.id} className={`nav-item${view === v.id ? ' active' : ''}`} aria-current={view === v.id ? 'page' : undefined} onClick={() => show(v.id)}>
            <Icon name={v.icon} />{v.label}
          </button>
        ))}
        <div className="menu-sep hide-narrow" style={{ margin: '10px 8px' }} />
        <button className="nav-item" onClick={() => fileInput.current?.click()}><Icon name="upload" />Import .typ</button>
        <input ref={fileInput} type="file" accept=".typ,.txt" multiple hidden
          onChange={e => { if (e.target.files?.length) importFiles(Array.from(e.target.files)); e.target.value = '' }} />
      </nav>

      <main className={`dash-main${dragging ? ' dragging' : ''}`}
        onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true) } }}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false) }}
        onDrop={e => { if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault(); setDragging(false); importFiles(Array.from(e.dataTransfer.files)) }}>

        {!folder && starters}

        <div className="dash-head">
          {folder && !query ? <FolderPath folders={folders!} id={folder.id} onGo={goTo} {...drag} /> : <h1>{query ? `Results in ${current.label}` : current.label}</h1>}
          {view === 'mine' && !query && <button className="btn" onClick={() => setDialog({ kind: 'new-folder' })}><Icon name="folder" size={15} />New folder</button>}
          <select className="select" aria-label="Sort by" value={sort} onChange={e => setSort(e.target.value as Sort)}>
            <option value="modified">Last modified</option>
            <option value="title">Title</option>
          </select>
          <button className="icon-btn" title={layout === 'grid' ? 'List view' : 'Grid view'} aria-label={layout === 'grid' ? 'Switch to list view' : 'Switch to grid view'}
            onClick={() => setLayout(l => (l === 'grid' ? 'list' : 'grid'))}>
            <Icon name={layout === 'grid' ? 'list' : 'grid'} />
          </button>
        </div>

        {visible && shownFolders.length > 0 && (
          <div className="folder-grid">
            {shownFolders.map(f => <FolderCard key={f.id} folder={f} count={countIn(f.id)} where={nameOf(f.parentId)} onOpen={f => goTo(f.id)} onMenu={(folder, anchor) => setFolderMenu({ folder, anchor })} {...drag} />)}
          </div>
        )}

        {!visible ? (
          <div className="doc-grid" aria-busy="true">{[0, 1, 2, 3].map(i => <div key={i} className="skeleton" />)}</div>
        ) : visible.length === 0 ? shownFolders.length === 0 && (
          <div className="empty">
            <Icon name={query ? 'search' : folder ? 'folder' : current.icon} size={44} />
            <h3>{query ? 'No matching documents' : folder ? 'This folder is empty' : current.empty[0]}</h3>
            <p>{query ? `Nothing in ${current.label} matches “${query}”.` : folder ? 'New documents you make here are kept in it. You can also move others in.' : current.empty[1]}</p>
          </div>
        ) : layout === 'grid' ? (
          <div className="doc-grid">
            {visible.map(d => <DocCard key={d.id} doc={d} mine={d.ownerId === user.id} where={nameOf(d.folderId)} onDragItem={view === 'mine' ? drag.onDragItem : undefined} onOpen={open} onMenu={openMenu} onStar={toggleStar} />)}
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="doc-list">
              <thead><tr><th>Name</th><th className="hide-narrow">Owner</th><th>{view === 'trash' ? 'Trashed' : 'Modified'}</th><th style={{ width: 80 }} /></tr></thead>
              <tbody>
                {visible.map(d => (
                  <tr key={d.id} {...(view === 'mine' ? dragSource({ kind: 'doc', id: d.id, name: d.title }, drag.onDragItem) : {})} onClick={() => open(d)} onContextMenu={e => { e.preventDefault(); openMenu(d, { x: e.clientX, y: e.clientY }) }}>
                    <td><div className="name"><Thumb doc={d} className="mini" /><span className="truncate">{d.title}</span>{nameOf(d.folderId) && <small>in {nameOf(d.folderId)}</small>}</div></td>
                    <td className="hide-narrow">{d.ownerId === user.id ? 'me' : d.ownerName}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{timeAgo(d.trashedAt ?? d.updatedAt)}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {!d.trashedAt && <StarButton doc={d} onStar={toggleStar} />}
                      <button className="icon-btn" aria-label={`Actions for ${d.title}`} onClick={e => { e.stopPropagation(); openMenu(d, e.currentTarget) }}><Icon name="more" /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {folder && <div style={{ marginTop: 36 }}>{starters}</div>}
      </main>

      {menu && m && (
        <Menu anchor={menu.anchor} onClose={() => setMenu(null)}>
          {m.trashedAt ? <>
            <MenuItem icon="restore" onClick={() => patch(m, { trashed: false }, without(m), 'Document restored')}>Restore</MenuItem>
            <MenuItem icon="trash" danger onClick={() => setDialog({ kind: 'delete', doc: m })}>Delete forever</MenuItem>
          </> : m.template && m.ownerId === user.id ? <>
            <MenuItem icon="file" onClick={() => createFromOwn(m)}>New document from template</MenuItem>
            <MenuItem icon="edit" onClick={() => open(m)}>Edit template</MenuItem>
            <MenuItem icon="edit" onClick={() => setDialog({ kind: 'rename', doc: m })}>Rename</MenuItem>
            <div className="menu-sep" />
            <MenuItem icon="trash" danger onClick={() => patch(m, { trashed: true }, without(m), 'Template moved to trash')}>Move to trash</MenuItem>
          </> : <>
            <MenuItem icon="file" onClick={() => open(m)}>Open</MenuItem>
            <MenuItem icon="external" onClick={() => window.open(`/d/${m.id}`, '_blank', 'noopener')}>Open in new tab</MenuItem>
            <div className="menu-sep" />
            {m.role !== 'viewer' && <MenuItem icon="edit" onClick={() => setDialog({ kind: 'rename', doc: m })}>Rename</MenuItem>}
            {m.role === 'owner' && folders && <MenuItem icon="folder" onClick={() => setDialog({ kind: 'move', item: { kind: 'doc', id: m.id, name: m.title }, from: m.folderId })}>Move to folder…</MenuItem>}
            <MenuItem icon="copy" onClick={() => duplicate(m)}>Make a copy</MenuItem>
            <MenuItem icon="book" onClick={() => setDialog({ kind: 'template', doc: m })}>Save as template</MenuItem>
            <MenuItem icon="share" onClick={() => setDialog({ kind: 'share', doc: m })}>{m.role === 'owner' ? 'Share' : 'See who has access'}</MenuItem>
            <MenuItem icon="star" onClick={() => toggleStar(m)}>{m.starred ? 'Remove star' : 'Add star'}</MenuItem>
            {m.role === 'owner' && <>
              <div className="menu-sep" />
              <MenuItem icon="trash" danger onClick={() => patch(m, { trashed: true }, without(m), 'Moved to trash')}>Move to trash</MenuItem>
            </>}
          </>}
        </Menu>
      )}

      {folderMenu && (
        <Menu anchor={folderMenu.anchor} onClose={() => setFolderMenu(null)}>
          <MenuItem icon="folder" onClick={() => goTo(folderMenu.folder.id)}>Open</MenuItem>
          <MenuItem icon="edit" onClick={() => setDialog({ kind: 'rename-folder', folder: folderMenu.folder })}>Rename</MenuItem>
          <MenuItem icon="folder" onClick={() => setDialog({ kind: 'move', item: { kind: 'folder', id: folderMenu.folder.id, name: folderMenu.folder.name }, from: folderMenu.folder.parentId })}>Move to folder…</MenuItem>
          <div className="menu-sep" />
          <MenuItem icon="trash" danger onClick={() => setDialog({ kind: 'delete-folder', folder: folderMenu.folder })}>Delete folder</MenuItem>
        </Menu>
      )}

      {dialog?.kind === 'new-folder' && (
        <Prompt title="New folder" label="Name" initial="" action="Create" maxLength={80} onClose={() => setDialog(null)} onSubmit={name => createFolder(name, here)} />
      )}
      {dialog?.kind === 'rename-folder' && (
        <Prompt title="Rename folder" label="Name" initial={dialog.folder.name} action="Rename" maxLength={80} onClose={() => setDialog(null)}
          onSubmit={name => changeFolders(all => all.map(f => (f.id === dialog.folder.id ? { ...f, name } : f)), () => api(`/folders/${dialog.folder.id}`, { method: 'PATCH', body: { name } }))} />
      )}
      {dialog?.kind === 'delete-folder' && (
        <Confirm title="Delete folder?" action="Delete folder" danger onClose={() => setDialog(null)} onConfirm={() => removeFolder(dialog.folder)}
          message={<>“{dialog.folder.name}” will be deleted. Nothing in it is lost: its documents and folders move to {pathTo(folders ?? [], dialog.folder.parentId).pop()?.name ?? 'My documents'}.</>} />
      )}
      {dialog?.kind === 'move' && <MoveDialog item={dialog.item} from={dialog.from} folders={folders ?? []} onMove={to => moveTo(dialog.item, to)} onCreate={createFolder} onClose={() => setDialog(null)} />}

      {dialog?.kind === 'rename' && (
        <Prompt title={dialog.doc.template ? 'Rename template' : 'Rename document'} label="Title" initial={dialog.doc.title} action="Rename" onClose={() => setDialog(null)}
          onSubmit={title => patch(dialog.doc, { title }, replace(dialog.doc, { title }))} />
      )}
      {dialog?.kind === 'template' && (
        <Prompt title="Save as template" label="Template name" initial={dialog.doc.title} action="Save" onClose={() => setDialog(null)}
          onSubmit={title => saveAsTemplate(dialog.doc, title)} />
      )}
      {dialog?.kind === 'share' && <ShareDialog doc={dialog.doc} canManage={dialog.doc.role === 'owner'} onClose={() => { setDialog(null); load() }} />}
      {dialog?.kind === 'delete' && (
        <Confirm title="Delete forever?" action="Delete forever" danger onClose={() => setDialog(null)}
          message={<>“{dialog.doc.title}” and all of its files and version history will be permanently deleted. This cannot be undone.</>}
          onConfirm={() => mutate(without(dialog.doc), () => api(`/docs/${dialog.doc.id}`, { method: 'DELETE' }), 'Document deleted')} />
      )}
    </div>
  )
}

// ── Pieces ───────────────────────────────────────────────────────────────────

/** First-page preview rendered by the server; lazy-loaded and cached by document version. */
function Thumb({ doc, className }: { doc: DocMeta; className?: string }) {
  // Keyed by document version, so a cached image whose load event fires before effects run is never missed.
  const key = `${doc.id}:${doc.updatedAt}`
  const [result, setResult] = useState<{ key: string; state: 'loaded' | 'failed' } | null>(null)
  const state = result?.key === key ? result.state : 'loading'
  const setState = (next: 'loaded' | 'failed') => setResult({ key, state: next })
  if (state === 'failed') return className ? <span className={className} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: 'var(--muted-icon)' }}><Icon name="file" size={14} /></span> : <div className="ph"><Icon name="file" size={40} /></div>
  return <img className={`${className ?? ''}${state === 'loaded' ? ' loaded' : ''}`} src={thumbUrl(doc)} alt="" loading="lazy" decoding="async" draggable={false}
    onLoad={() => setState('loaded')} onError={() => setState('failed')} />
}

function StarButton({ doc, onStar, className = '' }: { doc: DocMeta; onStar: (d: DocMeta) => void; className?: string }) {
  return (
    <button className={`icon-btn ${className}${doc.starred ? ' on' : ''}`} aria-pressed={doc.starred} aria-label={doc.starred ? 'Remove star' : 'Add star'} title={doc.starred ? 'Remove star' : 'Add star'}
      onClick={e => { e.stopPropagation(); onStar(doc) }}>
      <Icon name="star" fill={doc.starred} />
    </button>
  )
}

const DocCard = React.memo(function DocCard({ doc, mine, where, onDragItem, onOpen, onMenu, onStar }: {
  doc: DocMeta; mine: boolean
  /** The folder it is in, when that is not the one being shown. */
  where?: string
  /** Left out where documents cannot be moved. */
  onDragItem?: (item: Item | null) => void
  onOpen: (d: DocMeta) => void
  onMenu: (d: DocMeta, anchor: HTMLElement | { x: number; y: number }) => void
  onStar: (d: DocMeta) => void
}) {
  return (
    <div className="doc-card" role="link" tabIndex={0} aria-label={doc.title} {...(onDragItem && dragSource({ kind: 'doc', id: doc.id, name: doc.title }, onDragItem))}
      onClick={() => onOpen(doc)}
      onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(doc) }}
      onContextMenu={e => { e.preventDefault(); onMenu(doc, { x: e.clientX, y: e.clientY }) }}>
      <div className="doc-thumb"><Thumb doc={doc} /></div>
      {!doc.trashedAt && <StarButton doc={doc} onStar={onStar} className="star" />}
      <div className="doc-info">
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="t truncate" title={doc.title}>{doc.title}</div>
          <div className="s truncate">
            {doc.trashedAt ? `${doc.template ? 'Template · ' : ''}Trashed ${timeAgo(doc.trashedAt)}` : `Edited ${timeAgo(doc.updatedAt)}`}
            {!mine && ` · ${doc.ownerName}`}{where && ` · in ${where}`}
          </div>
        </div>
        <button className="icon-btn" aria-label={`Actions for ${doc.title}`} onClick={e => { e.stopPropagation(); onMenu(doc, e.currentTarget) }}><Icon name="more" /></button>
      </div>
    </div>
  )
})
