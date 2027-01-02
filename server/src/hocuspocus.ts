import { Hocuspocus } from '@hocuspocus/server'
import * as Y from 'yjs'
import type { User } from './auth.js'
import { ID_RE } from './db.js'
import { normaliseStyle } from './citationStyles.js'
import { getAccess, loadState, saveState, changedAt, renameDocument, keepDocument, cleanTitle, type Role } from './documents.js'
import { trackDocument, keepState, saveVersions, type Snapshot } from './versions.js'
import { restoreText } from './restore.js'

interface ConnectionContext { user?: User; role?: Role; agent?: boolean }

/** Open documents already known not to be drafts, so typing does not query the database. */
const kept = new WeakSet<Y.Doc>()

/**
 * Earlier releases kept a log of every edit among the suggestions, and suggestions after they were
 * dealt with. Version history replaced it, and it quotes text that viewers may not be meant to see.
 */
function removeOldLog(doc: Y.Doc): void {
  const suggestions = doc.getArray<{ status?: string } | null>('changes')
  doc.transact(() => {
    const all = suggestions.toArray()
    for (let i = all.length - 1; i >= 0; i--) if (all[i]?.status !== 'pending') suggestions.delete(i, 1)
  })
}

export const hocuspocus = new Hocuspocus<ConnectionContext>({
  // Persist shortly after edits settle, and at least every 8s during continuous typing.
  debounce: 1500,
  maxDebounce: 8000,
  timeout: 30_000,

  /** Every connection is authorised per document; the user comes from the session cookie on the upgrade request. */
  async onConnect({ documentName, context, connectionConfig }) {
    const user = context.user
    if (!user || !ID_RE.test(documentName)) throw new Error('Unauthorized')
    const access = await getAccess(user.id, documentName)
    if (!access) throw new Error('Forbidden')
    // Enforced by the server: updates from read-only connections are discarded.
    connectionConfig.readOnly = access.role === 'viewer'
    return { user, role: access.role }
  },

  async onLoadDocument({ document, documentName }) {
    const state = await loadState(documentName)
    if (state) {
      try { Y.applyUpdate(document, state) }
      catch (e) { console.warn(`[folio] failed to load document ${documentName}:`, e) }
    }
    removeOldLog(document)
    trackDocument(document, await changedAt(documentName))
    return document
  },

  /** The first change to a draft is what turns it into a saved document. */
  async onChange({ document, documentName }) {
    if (kept.has(document)) return
    kept.add(document)
    try { await keepDocument(documentName) }
    catch (e) { kept.delete(document); throw e }
  },

  async onStoreDocument({ document, documentName }) {
    if (!await saveState(documentName, Y.encodeStateAsUpdate(document))) return
    const title = document.getMap('settings').get('title')
    if (typeof title === 'string') await renameDocument(documentName, cleanTitle(title))
    await saveVersions(documentName, document)
  },
})

/** Current text and settings of a document, whether or not anyone has it open. */
export async function readDocument(docId: string): Promise<{ content: string; citationStyle: string; useLibrary: boolean; state: Uint8Array | null }> {
  const live = hocuspocus.documents.get(docId)
  const ydoc = live ?? new Y.Doc()
  let state: Uint8Array | null = null
  if (live) state = Y.encodeStateAsUpdate(live)
  else {
    state = await loadState(docId)
    if (state) Y.applyUpdate(ydoc, state)
  }
  const result = {
    content: ydoc.getText('content').toString(),
    citationStyle: normaliseStyle(ydoc.getMap('settings').get('citationStyle')),
    useLibrary: ydoc.getMap('settings').get('useLibrary') !== false,
    state,
  }
  if (!live) ydoc.destroy()
  return result
}

/**
 * Apply a server-side change to a document so that connected editors see it live.
 * An AI assistant's (`agent`) is a version of its own, with the document as it was before kept as another.
 */
export async function editDocument(docId: string, user: User, fn: (doc: Y.Doc) => void, { agent = false } = {}): Promise<void> {
  const conn = await hocuspocus.openDirectConnection(docId, { user, role: 'owner', agent } satisfies ConnectionContext)
  try { await conn.transact(doc => { if (agent) keepState(doc); fn(doc) }) }
  finally { await conn.disconnect() }
}

/** Take a document back to a version. What it replaces is kept as a version too, so this can be undone. */
export async function restoreDocument(docId: string, user: User, version: Snapshot & { createdAt: number }): Promise<void> {
  const conn = await hocuspocus.openDirectConnection(docId, { user, role: 'owner' } satisfies ConnectionContext)
  try {
    let changed: Y.Doc | undefined
    await conn.transact(doc => {
      keepState(doc)
      restoreText(doc, version.content)
      const settings = doc.getMap('settings')
      if (version.citationStyle !== null) settings.set('citationStyle', version.citationStyle)
      if (version.useLibrary !== null) settings.set('useLibrary', version.useLibrary)
      changed = doc
    })
    // Who made the change is only known once it is complete.
    if (changed) keepState(changed, version.createdAt)
  } finally { await conn.disconnect() }
}

/** Drop every connection to a document; clients reconnect and are re-authorised with current permissions. */
export function reauthorize(docId: string): void {
  const sockets = hocuspocus.documents.get(docId)?.getConnections().map(c => c.webSocket) ?? []
  hocuspocus.closeConnections(docId)
  // closeConnections only closes the document, not the socket, and the client
  // only reconnects (and so re-authorises) when the socket closes.
  for (const socket of sockets) socket.close(4205, 'Reset Connection')
}
