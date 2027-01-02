/**
 * Keeps the app exactly over the part of the screen that can be seen.
 *
 * On an iPad or phone the on-screen keyboard covers the page instead of resizing it, and Safari lets
 * the whole page be dragged up behind it, sometimes leaving it there, half cut off, once the keyboard
 * has gone. So the app is given the size and position of the visible area (see --view-* in styles.css):
 * then it all fits, and wherever the page is dragged the app stays put.
 *
 * With a hardware keyboard, iPadOS reports a strip along the bottom as covered too, though all it
 * shows there is a small floating button. Making room for that would leave an empty band, so the app
 * carries on underneath it and only menus and dialogs keep clear.
 */

const viewport = window.visualViewport

/** The strip is some 55 to 70 px high; the smallest on-screen keyboards are well over this. */
const MAX_STRIP = 100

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
    const covered = full - (bottom - top)
    const keyboard = covered > MAX_STRIP
    const strip = !keyboard && covered > 1
    const set = (name: string, px: number) => { if (px) root.style.setProperty(name, `${px}px`); else root.style.removeProperty(name) }
    set('--view-top', keyboard || strip ? top : 0)
    set('--view-height', keyboard ? bottom - top : 0)
    // Negative when the page is dragged up behind a strip: the app then reaches as far below the page.
    set('--view-below', keyboard ? Math.max(0, full - bottom) : strip ? -top : 0)
    set('--view-strip', strip ? covered : 0)
    if (!keyboard) {
      // Nothing much is covered, so there is no reason for the page to be anywhere but at its start.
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
