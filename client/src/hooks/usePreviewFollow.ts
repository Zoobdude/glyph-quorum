import { useCallback, useEffect, useRef, useState } from 'react'
import type { editor as MonacoEditor } from 'monaco-editor'
import { ApiError } from '../lib/api'
import { carryOffset, placeOf, type PlacementMap, type PreviewTarget } from '../lib/placements'

/** After typing or moving the cursor, how long to wait before the preview moves. */
const FOLLOW_DELAY_MS = 150
/** Working out where everything is takes the server about as long as a compile, so it waits for a longer pause. */
const REFRESH_DELAY_MS = 600

const SETTING_KEY = 'folio-preview-follow'

export function usePreviewFollowSetting(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => { try { return localStorage.getItem(SETTING_KEY) !== 'off' } catch { return true } })
  const update = useCallback((next: boolean) => {
    setOn(next)
    try { localStorage.setItem(SETTING_KEY, next ? 'on' : 'off') } catch { /* private browsing: lasts until reload */ }
  }, [])
  return [on, update]
}

interface Options {
  editor: MonacoEditor.IStandaloneCodeEditor | null
  /** Changes with every new PDF. */
  pdf: Uint8Array | null
  /** Fetches the map of the PDF on screen; null while there is none. */
  fetchPlacements: () => Promise<PlacementMap | null>
  /** Is this the text the PDF on screen was made from? */
  isShown: (text: string) => boolean
  /** The setting is on and the preview is visible. */
  enabled: boolean
}

/**
 * Keeps the preview at the part of the document being edited. It follows this person's own typing and
 * cursor, never other people's edits, and rests once they scroll the preview themselves (`onUserScroll`)
 * until they next type or move the cursor.
 */
export function usePreviewFollow({ editor, pdf, fetchPlacements, isShown, enabled }: Options) {
  const [target, setTarget] = useState<PreviewTarget | null>(null)
  const map = useRef<PlacementMap | null>(null)
  const wanted = useRef(false)
  const unavailable = useRef(false)
  const alive = useRef(true)
  const followTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const fetching = useRef(false)
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled

  const show = useCallback(() => {
    const model = editor?.getModel()
    const position = editor?.getPosition()
    if (!wanted.current || !enabledRef.current || !map.current || !model || !position) return
    // The map may be a few edits behind. That is close enough to move at once; a fresh one corrects it.
    const { compiled, placements } = map.current
    const place = placeOf(placements, carryOffset(model.getValue(), compiled, model.getOffsetAt(position)))
    if (place) setTarget(place)
  }, [editor])

  const refresh = useCallback(async () => {
    if (fetching.current || unavailable.current || !wanted.current || !enabledRef.current) return
    if (map.current && isShown(map.current.compiled)) return
    fetching.current = true
    try {
      const next = await fetchPlacements()
      if (!alive.current || !next) return
      map.current = next
      show()
    } catch (e) {
      // Not installed on this server: stop asking. Anything else may work after the next edit.
      if ((e as ApiError).status === 501) unavailable.current = true
      return
    } finally { fetching.current = false }
    // A newer PDF arrived meanwhile.
    if (!isShown(map.current!.compiled)) refreshTimer.current = setTimeout(refresh, REFRESH_DELAY_MS)
  }, [fetchPlacements, isShown, show])

  const follow = useCallback(() => {
    clearTimeout(followTimer.current)
    clearTimeout(refreshTimer.current)
    if (!wanted.current || !enabledRef.current) return
    followTimer.current = setTimeout(show, FOLLOW_DELAY_MS)
    refreshTimer.current = setTimeout(refresh, map.current ? REFRESH_DELAY_MS : 0)
  }, [show, refresh])

  useEffect(() => {
    if (!editor) return
    const listener = editor.onDidChangeCursorPosition(e => {
      // 'api' is the cursor being put where the preview was clicked. 'modelChange' is it being pushed
      // along by someone else's edit, except when undoing (5) or redoing (6).
      if (e.source === 'api' || (e.source === 'modelChange' && e.reason !== 5 && e.reason !== 6)) return
      wanted.current = true
      follow()
    })
    return () => listener.dispose()
  }, [editor, follow])

  useEffect(() => { if (pdf) follow() }, [pdf, follow])

  // The preview has just been opened or following switched on: go to where the cursor is, if it has been used.
  useEffect(() => { if (enabled) follow() }, [enabled, follow])

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; clearTimeout(followTimer.current); clearTimeout(refreshTimer.current) }
  }, [])

  const onUserScroll = useCallback(() => { wanted.current = false; clearTimeout(followTimer.current) }, [])
  return { target: enabled ? target : null, onUserScroll }
}
