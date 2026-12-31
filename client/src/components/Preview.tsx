import React, { memo, useRef, useEffect, useState, useCallback, useLayoutEffect } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import type { PDFDocumentProxy } from 'pdfjs-dist'
// @ts-ignore
import workerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url'
pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl
import type { JumpTarget } from '../hooks/useCompiler'
import type { PreviewTarget } from '../lib/placements'

interface Props {
  pdfBytes: Uint8Array | null
  error: string | null
  isCompiling: boolean
  /** What is under a point of a page (1-based, in pt from the top left). Source positions are the caller's to act on. */
  onLocate?: (page: number, x: number, y: number) => Promise<JumpTarget | null>
  /** Bring this place into view, if it is not already. */
  target?: PreviewTarget | null
  /** The preview was scrolled or zoomed by hand. */
  onUserScroll?: () => void
}

interface Loaded { doc: PDFDocumentProxy; version: number; sizes: { w: number; h: number }[] }

const GUTTER = 28
const MAX_CANVAS_PIXELS = 16_000_000
const MIN_ZOOM = 0.25
const MAX_ZOOM = 3
/** While zooming, pages are stretched; they are redrawn sharply once the zoom has settled for this long. */
const ZOOM_SETTLE_MS = 140

/** How long a glide takes: longer for places further away, but never long enough to wait for. */
const glideTime = (screens: number): number => Math.min(900, 280 + 120 * Math.log2(1 + screens))

/** Safari's own pinch events (trackpads, and touch alongside the standard touch events). */
interface GestureEvent extends UIEvent { scale: number; clientX: number; clientY: number }

/**
 * PDF preview that only rasterises the pages near the viewport.
 * Page containers persist between compiles and each canvas is swapped in place once
 * its replacement is ready, so typing never causes flicker or a scroll jump.
 */
export const Preview = memo(function Preview({ pdfBytes, error, isCompiling, onLocate, target, onUserScroll }: Props) {
  const scrollRef  = useRef<HTMLDivElement>(null)
  const pageRefs   = useRef<(HTMLDivElement | null)[]>([])
  const visible    = useRef(new Set<number>())
  const loadedRef  = useRef<Loaded | null>(null)
  const scaleRef   = useRef(1)
  const queue      = useRef<Promise<void>>(Promise.resolve())
  const versionRef = useRef(0)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [zoom, setZoom]     = useState(1)
  const [width, setWidth]   = useState(0)
  const zoomRef    = useRef(1)
  const drawnScale = useRef(0)
  /** The spot on a page to hold still under the pointer or fingers while the scale changes. */
  const anchor     = useRef<{ index: number; fx: number; fy: number; x: number; y: number } | null>(null)

  // Track container width so pages re-fit when the panel is resized
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(entries => setWidth(Math.round(entries[0].contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Parse each new PDF (cheap), keeping the previous one on screen until it is ready.
  useEffect(() => {
    if (!pdfBytes) return
    const version = ++versionRef.current
    let cancelled = false
    ;(async () => {
      try {
        // pdf.js takes ownership of the buffer, so hand it a copy.
        const doc = await pdfjsLib.getDocument({ data: pdfBytes.slice() }).promise
        const sizes: Loaded['sizes'] = []
        for (let p = 1; p <= doc.numPages; p++) {
          const vp = (await doc.getPage(p)).getViewport({ scale: 1 })
          sizes.push({ w: vp.width, h: vp.height })
        }
        if (cancelled || version !== versionRef.current) { doc.loadingTask.destroy(); return }
        const previous = loadedRef.current
        loadedRef.current = { doc, version, sizes }
        setLoaded(loadedRef.current)
        // Free the old document once in-flight renders against it have drained.
        if (previous) queue.current = queue.current.then(() => { return previous.doc.loadingTask.destroy() })
      } catch (e) {
        console.error('PDF load error:', e)
      }
    })()
    return () => { cancelled = true }
  }, [pdfBytes])

  useEffect(() => () => { loadedRef.current?.doc.loadingTask.destroy(); loadedRef.current = null }, [])

  const widest = loaded ? Math.max(...loaded.sizes.map(s => s.w)) : 1
  const scale = width > 0 ? Math.max(0.1, ((width - GUTTER * 2) / widest) * zoom) : 0
  scaleRef.current = scale

  const renderPage = useCallback((index: number) => {
    queue.current = queue.current.then(async () => {
      const cur = loadedRef.current
      const host = pageRefs.current[index]
      const s = scaleRef.current
      if (!cur || !host || s <= 0 || index >= cur.sizes.length || !visible.current.has(index)) return
      const key = `${cur.version}:${s.toFixed(4)}`
      if (host.dataset.rendered === key) return
      try {
        const page = await cur.doc.getPage(index + 1)
        let ratio = Math.min(window.devicePixelRatio || 1, 2)
        const base = page.getViewport({ scale: s })
        if (base.width * base.height * ratio * ratio > MAX_CANVAS_PIXELS) ratio = Math.sqrt(MAX_CANVAS_PIXELS / (base.width * base.height))
        const vp = page.getViewport({ scale: s * ratio })
        const canvas = document.createElement('canvas')
        canvas.width = Math.floor(vp.width)
        canvas.height = Math.floor(vp.height)
        await page.render({ canvas, canvasContext: canvas.getContext('2d', { alpha: false })!, viewport: vp }).promise
        // Skip the swap if a newer document or zoom level arrived while rendering.
        if (loadedRef.current !== cur || scaleRef.current !== s) return
        host.replaceChildren(canvas)
        host.dataset.rendered = key
      } catch (e) {
        if ((e as Error)?.name !== 'RenderingCancelledException') console.error('PDF render error:', e)
      }
    })
  }, [])

  /** The glide under way: where on the pages it ends, and how to stop it. */
  const glide = useRef<{ end: () => number; stop: () => void } | null>(null)

  /**
   * Scroll smoothly until this place (a page index and a height in pt) is `lead` px below the top.
   * The browser's own smooth scrolling aims once, at a fixed position, and arrives before a page far
   * away has been drawn. This one draws that page first, and keeps aim if pages change on the way.
   */
  const glideTo = useCallback((index: number, y: number, lead: number) => {
    const root = scrollRef.current
    if (!root) return
    const moving = !!glide.current
    glide.current?.stop()
    const end = () => {
      const host = pageRefs.current[index]
      if (!host) return root.scrollTop
      const top = root.scrollTop + host.getBoundingClientRect().top - root.getBoundingClientRect().top + y * scaleRef.current - lead
      return Math.max(0, Math.min(root.scrollHeight - root.clientHeight, top))
    }
    const from = root.scrollTop
    const distance = Math.abs(end() - from)
    if (distance < 1) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { root.scrollTop = end(); return }

    const early = !visible.current.has(index)
    if (early) { visible.current.add(index); renderPage(index) }
    const duration = glideTime(distance / root.clientHeight)
    let started = 0
    let frame = 0
    const stop = () => {
      cancelAnimationFrame(frame)
      glide.current = null
      // Stopped on the way: the observer never saw the page, so it would not take it off the list.
      const box = early && pageRefs.current[index]?.getBoundingClientRect()
      const view = root.getBoundingClientRect()
      if (box && (box.top > view.bottom || box.bottom < view.top)) visible.current.delete(index)
    }
    const step = (now: number) => {
      started ||= now
      const t = Math.min(1, (now - started) / duration)
      // Speed up and slow down, or only slow down when already moving.
      const eased = moving || t >= 0.5 ? 1 - (moving ? 1 : 4) * (1 - t) ** 3 : 4 * t ** 3
      root.scrollTop = from + (end() - from) * eased
      if (t < 1) frame = requestAnimationFrame(step)
      else stop()
    }
    frame = requestAnimationFrame(step)
    glide.current = { end, stop }
  }, [renderPage])

  useEffect(() => () => glide.current?.stop(), [])

  // Render pages as they approach the viewport…
  useEffect(() => {
    const root = scrollRef.current
    if (!root || !loaded) return
    const io = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const index = Number((entry.target as HTMLElement).dataset.index)
        if (entry.isIntersecting) { visible.current.add(index); renderPage(index) }
        else visible.current.delete(index)
      }
    }, { root, rootMargin: '800px 0px' })
    pageRefs.current.slice(0, loaded.sizes.length).forEach(el => el && io.observe(el))
    return () => { io.disconnect(); visible.current.clear() }
  }, [loaded?.sizes.length, scale > 0, renderPage]) // eslint-disable-line react-hooks/exhaustive-deps

  // …and refresh the ones already on screen whenever the document or scale changes.
  useEffect(() => {
    if (!loaded || scale <= 0) return
    const zooming = drawnScale.current !== 0 && drawnScale.current !== scale
    const t = setTimeout(() => { drawnScale.current = scale; visible.current.forEach(renderPage) }, zooming ? ZOOM_SETTLE_MS : 0)
    return () => clearTimeout(t)
  }, [loaded, scale, renderPage])

  /** Zoom, keeping whatever is at this point of the screen (default: the middle of the panel) where it is. */
  const zoomTo = useCallback((next: number, clientX?: number, clientY?: number) => {
    const root = scrollRef.current
    const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next))
    if (!root || z === zoomRef.current) return
    glide.current?.stop()
    const box = root.getBoundingClientRect()
    const x = clientX ?? box.left + box.width / 2
    const y = clientY ?? box.top + box.height / 2
    // The page under the point, or the nearest one above it.
    let index = -1
    pageRefs.current.forEach((el, i) => { if (el && (index < 0 || el.getBoundingClientRect().top <= y)) index = i })
    const page = pageRefs.current[index]?.getBoundingClientRect()
    anchor.current = page ? { index, fx: (x - page.left) / page.width, fy: (y - page.top) / page.height, x, y } : null
    zoomRef.current = z
    setZoom(z)
  }, [])

  useLayoutEffect(() => {
    const a = anchor.current
    const root = scrollRef.current
    const page = a && pageRefs.current[a.index]?.getBoundingClientRect()
    anchor.current = null
    if (!a || !root || !page) return
    root.scrollLeft += page.left + a.fx * page.width - a.x
    root.scrollTop += page.top + a.fy * page.height - a.y
  }, [zoom])

  const changeZoom = useCallback((delta: number) => {
    zoomTo(Math.round((zoomRef.current + delta) * 100) / 100)
  }, [zoomTo])

  // A click on a page: links are followed here, anything else is the caller's (it moves the cursor).
  const onPageClick = useCallback(async (e: React.MouseEvent<HTMLDivElement>, index: number) => {
    const size = loadedRef.current?.sizes[index]
    if (!onLocate || !size || e.button !== 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    const x = ((e.clientX - rect.left) / rect.width) * size.w
    const y = ((e.clientY - rect.top) / rect.height) * size.h
    let target: JumpTarget | null
    try { target = await onLocate(index + 1, x, y) } catch { return }
    if (!target) return
    if ('url' in target) {
      if (/^(https?|mailto):/i.test(target.url)) window.open(target.url, '_blank', 'noopener,noreferrer')
    } else if ('page' in target) {
      glideTo(target.page - 1, target.y, 40)
    }
  }, [onLocate, glideTo])

  // Follow the cursor. Moving only when the place is out of view keeps the page still while a line is being written.
  const reached = useRef<PreviewTarget | null>(null)
  useEffect(() => {
    const root = scrollRef.current
    const host = target && pageRefs.current[target.page - 1]
    // A page that is not there yet comes with the next document, which runs this again.
    if (!root || !host || !loaded || target.page > loaded.sizes.length || scale <= 0 || reached.current === target) return
    reached.current = target
    const view = root.clientHeight
    // Measured from where the preview is heading, if it is on its way somewhere.
    const heading = (glide.current?.end() ?? root.scrollTop) - root.scrollTop
    const y = host.getBoundingClientRect().top - root.getBoundingClientRect().top + target.y * scale - heading
    const margin = Math.min(48, view / 6)
    if (y < margin || y > view - margin) glideTo(target.page - 1, target.y, view * 0.4)
  }, [target, loaded, scale, glideTo])

  useEffect(() => {
    const root = scrollRef.current
    if (!root) return
    const byHand = () => { glide.current?.stop(); onUserScroll?.() }
    // The scroll event itself does not say who scrolled. A press on the panel but not on a page is on its scrollbar.
    const press = (e: PointerEvent) => { if (e.target === root) byHand() }
    root.addEventListener('wheel', byHand, { passive: true })
    root.addEventListener('touchmove', byHand, { passive: true })
    root.addEventListener('pointerdown', press)
    return () => {
      root.removeEventListener('wheel', byHand)
      root.removeEventListener('touchmove', byHand)
      root.removeEventListener('pointerdown', press)
    }
  }, [onUserScroll])

  // Ctrl/⌘ + wheel zooms the preview, like any document viewer.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      // Trackpad pinches arrive as many small steps, wheel notches as single large ones.
      const step = Math.max(-10, Math.min(10, e.deltaMode ? e.deltaY * 10 : e.deltaY))
      zoomTo(zoomRef.current * Math.exp(-step / 100), e.clientX, e.clientY)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomTo])

  // Pinching zooms the preview rather than the whole page. Touch screens report the fingers; Safari
  // also sends its own gesture events, which are the only sign of a pinch on a trackpad there.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let pinch: { distance: number; zoom: number } | null = null
    let gestureZoom = 1
    let frame = 0
    const apply = (z: number, x: number, y: number) => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => zoomTo(z, x, y))
    }
    const measure = ({ touches: [a, b] }: TouchEvent) => ({
      distance: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
      x: (a.clientX + b.clientX) / 2,
      y: (a.clientY + b.clientY) / 2,
    })
    const onTouch = (e: TouchEvent) => {
      if (e.touches.length !== 2) { pinch = null; return }
      e.preventDefault()
      const { distance, x, y } = measure(e)
      if (!pinch) pinch = { distance, zoom: zoomRef.current }
      else apply(pinch.zoom * (distance / pinch.distance), x, y)
    }
    const onGestureStart = (e: Event) => { e.preventDefault(); gestureZoom = zoomRef.current }
    const onGestureChange = (e: Event) => {
      e.preventDefault()
      const g = e as GestureEvent
      if (!pinch) apply(gestureZoom * g.scale, g.clientX, g.clientY)
    }
    const active = { passive: false }
    el.addEventListener('touchstart', onTouch, active)
    el.addEventListener('touchmove', onTouch, active)
    el.addEventListener('touchend', onTouch, active)
    el.addEventListener('touchcancel', onTouch, active)
    el.addEventListener('gesturestart', onGestureStart, active)
    el.addEventListener('gesturechange', onGestureChange, active)
    return () => {
      cancelAnimationFrame(frame)
      el.removeEventListener('touchstart', onTouch)
      el.removeEventListener('touchmove', onTouch)
      el.removeEventListener('touchend', onTouch)
      el.removeEventListener('touchcancel', onTouch)
      el.removeEventListener('gesturestart', onGestureStart)
      el.removeEventListener('gesturechange', onGestureChange)
    }
  }, [zoomTo])

  return (
    <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative' }}>
      <div ref={scrollRef} className="preview-scroll">
        {loaded && scale > 0 && loaded.sizes.map((size, i) => (
          <div
            key={i}
            ref={el => { pageRefs.current[i] = el }}
            data-index={i}
            className="preview-page"
            onClick={onLocate ? e => onPageClick(e, i) : undefined}
            style={{ width: Math.floor(size.w * scale), height: Math.floor(size.h * scale) }}
          />
        ))}
        {!loaded && (
          <div className="center-fill" style={{ position: 'absolute', inset: 0 }}>
            {isCompiling || pdfBytes
              ? <><div className="spinner" /><span>Compiling…</span></>
              : !error && <span>Start typing to see the preview</span>}
          </div>
        )}
      </div>

      {error && (
        <div role="alert" style={{ flexShrink: 0, maxHeight: '38%', overflow: 'auto', padding: '10px 14px', borderTop: '1px solid var(--danger-line)', background: 'var(--danger-bg)', whiteSpace: 'pre-wrap', fontFamily: 'var(--mono)', fontSize: 12, lineHeight: 1.55, color: 'var(--danger)' }}>
          {error}
        </div>
      )}

      {loaded && (
        <div className="panel-foot">
          <button className="icon-btn" onClick={() => changeZoom(-0.1)} aria-label="Zoom out">−</button>
          <button onClick={() => zoomTo(1)} title="Fit to width" style={{ fontSize: 12, color: 'var(--subtext)', background: 'none', border: 'none', minWidth: 44, textAlign: 'center' }}>
            {Math.round(zoom * 100)}%
          </button>
          <button className="icon-btn" onClick={() => changeZoom(0.1)} aria-label="Zoom in">+</button>
          <span style={{ marginLeft: 8, color: 'var(--overlay)' }}>{loaded.sizes.length} {loaded.sizes.length === 1 ? 'page' : 'pages'}</span>
        </div>
      )}
    </div>
  )
})
