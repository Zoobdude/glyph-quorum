import { useState, useEffect, useRef, useCallback } from 'react'
import { api, apiBytes, ApiError } from '../lib/api'
import type { Placement, PlacementMap } from '../lib/placements'
import { DEFAULT_CITATION_STYLE, type CitationStyle } from '../lib/citationStyles'

/** Groups settings changed together. The caller already waits for a pause in typing before `content` changes. */
const DEBOUNCE_MS = 50

/** Where a click on the preview leads. `offset` counts UTF-16 code units of the text that was compiled. */
export type JumpTarget = { offset: number } | { url: string } | { page: number; x: number; y: number }

/**
 * Compiles the document to PDF as it changes.
 * At most one request is in flight; edits made meanwhile are coalesced into a
 * single follow-up compile, so the preview is never more than one compile behind.
 */
export function useCompiler(content: string, docId: string, citationStyle: CitationStyle = DEFAULT_CITATION_STYLE, useLibrary = true, enabled = true) {
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isCompiling, setIsCompiling] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latest = useRef({ content, citationStyle, useLibrary })
  latest.current = { content, citationStyle, useLibrary }
  /** What produced the PDF on screen, so a click on it can be traced back to the source. */
  const shown = useRef<typeof latest.current | null>(null)
  const running = useRef(false)
  const dirty = useRef(false)
  const alive = useRef(true)

  const compile = useCallback(async () => {
    if (running.current) { dirty.current = true; return }
    running.current = true
    setIsCompiling(true)
    do {
      dirty.current = false
      try {
        const sent = latest.current
        const bytes = await apiBytes(`/docs/${docId}/compile`, { body: sent })
        if (!alive.current) return
        shown.current = sent
        setPdfBytes(bytes)
        setError(null)
      } catch (e) {
        if (!alive.current) return
        // 422: the document has errors. 503: too much to compile at the moment.
        const answered = (e as ApiError).status === 422 || (e as ApiError).status === 503
        setError(answered ? (e as Error).message : `Could not compile: ${(e as Error).message}`)
        if (!answered) break // server/network trouble: wait for the next edit instead of hammering
      }
    } while (dirty.current)
    running.current = false
    setIsCompiling(false)
  }, [docId])

  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])

  // Debounced compile on content change
  useEffect(() => {
    if (!enabled) return
    timerRef.current = setTimeout(compile, DEBOUNCE_MS)
    return () => { if (timerRef.current) clearTimeout(timerRef.current) }
  }, [content, citationStyle, useLibrary, compile, enabled])

  // Immediate recompile (e.g. after asset upload)
  const recompile = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    compile()
  }, [compile])

  /**
   * What is under a point (in pt, from the top left) of a page (1-based) of the PDF on screen.
   * Source offsets come back relative to the text the PDF was compiled from: `compiled`.
   */
  const locate = useCallback(async (page: number, x: number, y: number): Promise<{ target: JumpTarget; compiled: string } | null> => {
    const source = shown.current
    if (!source) return null
    // An empty object means nothing there leads anywhere (blank space, generated text).
    const target = await api<Partial<{ offset: number; url: string; page: number; x: number; y: number }>>(`/docs/${docId}/jump`, { body: { ...source, page, x, y } })
    if (target.offset !== undefined) return { target: { offset: target.offset }, compiled: source.content }
    if (target.url !== undefined) return { target: { url: target.url }, compiled: source.content }
    if (target.page !== undefined) return { target: { page: target.page, x: target.x ?? 0, y: target.y ?? 0 }, compiled: source.content }
    return null
  }, [docId])

  /** Where every part of the source is in the PDF on screen. */
  const fetchPlacements = useCallback(async (): Promise<PlacementMap | null> => {
    const source = shown.current
    if (!source) return null
    const { placements } = await api<{ placements: Placement[] }>(`/docs/${docId}/placements`, { body: source })
    return { compiled: source.content, placements }
  }, [docId])
  const isShown = useCallback((text: string) => shown.current?.content === text, [])

  return { pdfBytes, error, isCompiling, recompile, locate, fetchPlacements, isShown }
}
