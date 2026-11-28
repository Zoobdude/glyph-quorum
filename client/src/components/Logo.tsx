import { useId } from 'react'
import { useLocation } from 'react-router-dom'

/**
 * The "Fo" ligature logo, inline so it can redraw itself: it is keyed on the
 * current path, so every page change remounts it and replays the draw-in.
 * Keep in sync with public/logo.svg (README) and public/favicon.svg and the other icons.
 */
export function Logo() {
  const { pathname } = useLocation()
  const gradient = useId()
  return (
    <svg key={pathname} className="logo" viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3b82f6" />
          <stop offset="1" stopColor="#4338ca" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill={`url(#${gradient})`} />
      <g fill="none" stroke="#fff" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round">
        <path className="logo-stroke" pathLength={1} d="M23 50V22c0-5 3-8 8-8h13" />
        <path className="logo-stroke logo-stroke-2" pathLength={1} d="M16 32h25a8 8 0 1 1 0 16a8 8 0 1 1 0-16" />
      </g>
    </svg>
  )
}
