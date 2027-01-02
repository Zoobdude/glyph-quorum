export interface Folder { id: string; name: string; parentId: string | null }

const byName = (a: Folder, b: Folder) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })

/** The folders, by name. One that is not in any other, as its parent is gone or is inside it, is put at the top, so it can always be reached. */
export function tidyFolders(list: Folder[]): Folder[] {
  const all = new Map(list.map(f => [f.id, f]))
  return list.map(f => {
    const seen = new Set<string>([f.id])
    for (let at = f.parentId; at !== null; at = all.get(at)!.parentId) {
      if (seen.has(at) || !all.has(at)) return { ...f, parentId: null }
      seen.add(at)
    }
    return f
  }).sort(byName)
}

/** From the outermost folder to this one. */
export function pathTo(folders: Folder[], id: string | null): Folder[] {
  const path: Folder[] = []
  for (let f = folders.find(f => f.id === id); f && !path.includes(f); f = folders.find(p => p.id === f!.parentId)) path.unshift(f)
  return path
}

/** Every folder in the order of a tree, with how deep it is. */
export function folderTree(folders: Folder[], parentId: string | null = null, depth = 0): { folder: Folder; depth: number }[] {
  return folders.filter(f => f.parentId === parentId).flatMap(folder => [{ folder, depth }, ...folderTree(folders, folder.id, depth + 1)])
}

/** Whether `id` is `folder`, or somewhere inside it. */
export const isInside = (folders: Folder[], id: string | null, folder: string): boolean => pathTo(folders, id).some(f => f.id === folder)
