import { db, newId, now } from './db.js'
import { HttpError } from './security.js'

/**
 * Folders sort a user's own documents, and only for that user: they say nothing about who can see
 * a document, and nobody else is shown them.
 */
export interface Folder { id: string; name: string; parentId: string | null }

export const MAX_FOLDERS = 1000
export const MAX_FOLDER_NAME = 80
/** Folders within folders, counting the outermost. */
const MAX_DEPTH = 10

const SELECT = { id: true, name: true, parentId: true } as const

export const listFolders = (ownerId: string): Promise<Folder[]> => db.folder.findMany({ where: { ownerId }, select: SELECT })

/** The folder asked for, if it is the user's. null means outside of any folder. */
export async function ownFolder(ownerId: string, id: unknown): Promise<string | null> {
  if (id === null) return null
  const folder = typeof id === 'string' ? await db.folder.findFirst({ where: { id, ownerId }, select: { id: true } }) : null
  if (!folder) throw new HttpError(404, 'That folder no longer exists')
  return folder.id
}

/** How many folders deep `id` is, or Infinity when it is inside `within`. */
function depthOf(folders: Map<string, Folder>, id: string | null, within?: string): number {
  let depth = 0
  for (let at = id; at !== null; at = folders.get(at)?.parentId ?? null) {
    if (at === within || ++depth > MAX_FOLDERS) return Infinity
  }
  return depth
}

const byId = (list: Folder[]): Map<string, Folder> => new Map(list.map(f => [f.id, f]))

export async function createFolder(ownerId: string, name: string, parentId: string | null): Promise<Folder> {
  const folders = byId(await listFolders(ownerId))
  if (folders.size >= MAX_FOLDERS) throw new HttpError(400, `You can have at most ${MAX_FOLDERS} folders`)
  if (depthOf(folders, parentId) >= MAX_DEPTH) throw new HttpError(400, `Folders can be at most ${MAX_DEPTH} deep`)
  return db.folder.create({ data: { id: newId(), ownerId, name, parentId, createdAt: now() }, select: SELECT })
}

export async function renameFolder(ownerId: string, id: string, name: string): Promise<void> {
  await db.folder.updateMany({ where: { id, ownerId }, data: { name } })
}

export async function moveFolder(ownerId: string, id: string, parentId: string | null): Promise<void> {
  const list = await listFolders(ownerId)
  const folders = byId(list)
  const above = depthOf(folders, parentId, id)
  if (above === Infinity) throw new HttpError(400, 'A folder cannot be moved into itself')
  const own = depthOf(folders, id)
  const deepest = Math.max(...list.filter(f => depthOf(folders, f.id, id) === Infinity).map(f => depthOf(folders, f.id)))
  if (above + deepest - own + 1 > MAX_DEPTH) throw new HttpError(400, `Folders can be at most ${MAX_DEPTH} deep`)
  await db.folder.updateMany({ where: { id, ownerId }, data: { parentId } })
}

/** Delete a folder. What is in it, including documents in the trash, moves to where the folder was. */
export async function deleteFolder(ownerId: string, id: string): Promise<void> {
  await db.$transaction(async tx => {
    const folder = await tx.folder.findFirst({ where: { id, ownerId }, select: SELECT })
    if (!folder) return
    await tx.document.updateMany({ where: { folderId: id }, data: { folderId: folder.parentId } })
    await tx.folder.updateMany({ where: { parentId: id }, data: { parentId: folder.parentId } })
    await tx.folder.delete({ where: { id } })
  })
}
