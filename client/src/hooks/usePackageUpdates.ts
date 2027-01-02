import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, apiBytes, ApiError } from '../lib/api'
import { isNewer, packageImports, withUpdates, type PackageUpdate } from '../lib/packages'

/** Opening a document comes first: its text, its preview, and only then this. */
const DELAY_MS = 2000
const DISMISSED_KEY = 'folio-package-updates-dismissed'

const readDismissed = (): string[] => {
  try { const v = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]'); return Array.isArray(v) ? v : [] } catch { return [] }
}

/** Settings a text is compiled with. */
interface Compile { citationStyle: string; useLibrary: boolean }

/**
 * Looks, in the background, for newer versions of the packages a document imports: once after it is
 * opened, and again when it imports another one. Nothing is changed until someone asks for it.
 */
export function usePackageUpdates(docId: string, content: string, enabled: boolean) {
  const [latest, setLatest] = useState<Record<string, string>>({})
  const [dismissed, setDismissed] = useState(readDismissed)

  const imports = useMemo(() => (enabled ? packageImports(content) : []), [content, enabled])
  const names = [...new Set(imports.map(i => i.name))].sort().slice(0, 100).join()

  useEffect(() => {
    if (!names) return
    const ctrl = new AbortController()
    const timer = setTimeout(() => {
      api<{ latest: Record<string, string> }>(`/packages/latest?names=${encodeURIComponent(names)}`, { signal: ctrl.signal })
        .then(r => setLatest(r.latest))
        .catch(() => {}) // Only a courtesy: there is nothing to tell anyone when it does not work.
    }, DELAY_MS)
    return () => { clearTimeout(timer); ctrl.abort() }
  }, [names])

  const outdated = useMemo(() => imports.flatMap((i): PackageUpdate[] => {
    const to = latest[i.name]
    return to && isNewer(to, i.version) ? [{ ...i, latest: to }] : []
  }), [imports, latest])

  const key = useCallback((u: PackageUpdate) => `${docId}/${u.name}:${u.latest}`, [docId])
  const updates = useMemo(() => outdated.filter(u => !dismissed.includes(key(u))), [outdated, dismissed, key])

  /** Say no more about these versions in this document. Later ones are mentioned again. */
  const dismiss = useCallback((list: PackageUpdate[]) => {
    const next = [...new Set([...readDismissed(), ...list.map(key)])].slice(-300)
    try { localStorage.setItem(DISMISSED_KEY, JSON.stringify(next)) } catch { /* only for this visit, then */ }
    setDismissed(next)
  }, [key])

  /**
   * Find out which updates the document still compiles with: all of them together or, if that fails,
   * each in turn on top of those that worked. `broken` has the error each of the others gives.
   */
  const tryOut = useCallback(async (text: string, list: PackageUpdate[], settings: Compile) => {
    const problem = async (source: string): Promise<string | null> => {
      try { await apiBytes(`/docs/${docId}/compile`, { body: { content: source, ...settings } }); return null }
      catch (e) { if ((e as ApiError).status === 422) return (e as Error).message; throw e }
    }
    // A document that has errors as it is cannot show whether an update causes any.
    if (!await problem(withUpdates(text, list)) || await problem(text)) return { works: list, broken: [] }
    const byName = [...new Set(list.map(u => u.name))].map(name => list.filter(u => u.name === name))
    const works: PackageUpdate[] = []
    const broken: { updates: PackageUpdate[]; error: string }[] = []
    for (const updates of byName) {
      const error = await problem(withUpdates(text, [...works, ...updates]))
      if (error) broken.push({ updates, error })
      else works.push(...updates)
    }
    return { works, broken }
  }, [docId])

  return { updates, dismiss, tryOut }
}
