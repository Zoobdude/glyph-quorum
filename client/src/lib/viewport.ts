/**
 * Keeps the app exactly over the part of the screen that can be seen.
 *
 * On an iPad or phone the on-screen keyboard covers the page instead of resizing it, and Safari lets
 * the whole page be dragged up behind it, sometimes leaving it there, half cut off, once the keyboard
 * has gone. So the app is given the size and position of the visible area (see --view-* in styles.css):
 * then it all fits, and wherever the page is dragged the app stays put.
 */

const viewport = window.visualViewport

/** Top and bottom of the visible area, in the coordinates used by fixed elements and getBoundingClientRect. */
export function visibleArea(): { top: number; bottom: number } {
  // While the page is zoomed in, the visible area is only a detail of it.
  if (!viewport || viewport.scale > 1.01) return { top: 0, bottom: document.documentElement.clientHeight }
  const top = Math.max(0, viewport.offsetTop)
  return { top, bottom: top + viewport.height }
}

export function trackViewport(): void {
  if (!viewport) return
  const root = document.documentElement
  let queued = false

  const update = () => {
    queued = false
    // Someone zooming in with their fingers wants to look around: leave the layout as it is.
    if (viewport.scale > 1.01) return
    const { top, bottom } = visibleArea()
    const full = root.clientHeight
    const covered = full - (bottom - top) > 1
    if (covered) {
      root.style.setProperty('--view-top', `${top}px`)
      root.style.setProperty('--view-height', `${bottom - top}px`)
      root.style.setProperty('--view-below', `${Math.max(0, full - bottom)}px`)
    } else {
      for (const name of ['--view-top', '--view-height', '--view-below']) root.style.removeProperty(name)
      // Nothing is covered, so there is no reason for the page to be anywhere but at its start.
      if (window.scrollX || window.scrollY) window.scrollTo(0, 0)
    }
  }
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(update) } }

  viewport.addEventListener('resize', queue)
  viewport.addEventListener('scroll', queue)
  window.addEventListener('scroll', queue)
  window.addEventListener('resize', queue)
  // Safari can leave the page moved without saying so when the keyboard closes.
  document.addEventListener('focusout', () => setTimeout(queue, 300))
  update()
}
