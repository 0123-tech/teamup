import { useId } from 'react'
/** SF-Symbols-style line icons, drawn for the iOS tab bar and controls. */

const base = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
}

export function HomeIcon({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...base} aria-hidden="true">
      <path d="M3.5 10.5 12 3.5l8.5 7" />
      <path d="M5.5 9.5V19a1.5 1.5 0 0 0 1.5 1.5h10A1.5 1.5 0 0 0 18.5 19V9.5" />
      <path d="M9.75 20.5v-5.25a1 1 0 0 1 1-1h2.5a1 1 0 0 1 1 1v5.25" />
    </svg>
  )
}

export function FindIcon({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...base} aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m16.5 16.5 4 4" />
    </svg>
  )
}

/** TeamUp's mark: two people, gold and blue, side by side. Same shapes as
 *  the app icon (scripts/ios-assets.ts) and public/icon.svg. */
export function LogoMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="14 20 72 64" aria-hidden="true">
      <circle cx="40" cy="36" r="9" fill="#e8b23a" />
      <circle cx="62" cy="36" r="9" fill="#3d82e6" />
      <path d="M22 76c0-14 8-22 18-22s18 8 18 22z" fill="#e8b23a" />
      <path d="M44 76c0-14 8-22 18-22s18 8 18 22z" fill="#3d82e6" />
    </svg>
  )
}

/** MyCourt's tab: a solid basketball whose seams are cut out, so the tab
 *  bar's own background shows through as the lines. A mask rather than
 *  background-coloured strokes, so it stays right on any surface and theme.
 *  The id is per instance: two icons on one page must not share a mask. */
export function CourtIcon({ size = 26 }: { size?: number }) {
  const id = `ball-${useId().replace(/:/g, '')}`
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <mask id={id}>
        <rect width="24" height="24" fill="#fff" />
        <g fill="none" stroke="#000" strokeWidth="1.6" strokeLinecap="round">
          <path d="M12 3v18M3 12h18" />
          <path d="M5.6 5.7C7.9 7.4 9.2 9.6 9.2 12s-1.3 4.6-3.6 6.3" />
          <path d="M18.4 5.7c-2.3 1.7-3.6 3.9-3.6 6.3s1.3 4.6 3.6 6.3" />
        </g>
      </mask>
      <circle cx="12" cy="12" r="9.5" fill="currentColor" mask={`url(#${id})`} />
    </svg>
  )
}

export function ChatIcon({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...base} aria-hidden="true">
      <path d="M12 4c5 0 9 3.4 9 7.6S17 19.2 12 19.2c-1 0-2-.13-2.9-.37L5 20.5l1.2-3.1C4.2 16 3 13.9 3 11.6 3 7.4 7 4 12 4Z" />
    </svg>
  )
}

export function StarIcon({ size = 13, filled = true }: { size?: number; filled?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={filled ? 0 : 1.7}
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 2.5 14.9 8.6l6.6.8-4.9 4.6 1.3 6.5L12 17.3l-5.9 3.2 1.3-6.5L2.5 9.4l6.6-.8Z" />
    </svg>
  )
}

export function ChevronIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...base} strokeWidth={2.2} aria-hidden="true">
      <path d="m9 5 7 7-7 7" />
    </svg>
  )
}

export function XIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...base} strokeWidth={2.4} aria-hidden="true">
      <path d="m6 6 12 12M18 6 6 18" />
    </svg>
  )
}

export function PlusIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...base} strokeWidth={2} aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

export function SendIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 3.5a1 1 0 0 1 .74.33l6 6.5a1 1 0 1 1-1.48 1.34L13 7.06V19.5a1 1 0 1 1-2 0V7.06l-4.26 4.61a1 1 0 1 1-1.48-1.34l6-6.5A1 1 0 0 1 12 3.5Z" />
    </svg>
  )
}

export function BackIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...base} strokeWidth={2.2} aria-hidden="true">
      <path d="M15 4.5 7.5 12l7.5 7.5" />
    </svg>
  )
}

export function SparkleIcon({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2c.4 4.9 2.4 7.4 8 8-5.6.6-7.6 3.1-8 8-.4-4.9-2.4-7.4-8-8 5.6-.6 7.6-3.1 8-8Z" />
    </svg>
  )
}

export function GiftIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...base} aria-hidden="true">
      <rect x="3.5" y="8.5" width="17" height="4" rx="1" />
      <path d="M5 12.5V20h14v-7.5M12 8.5V20" />
      <path d="M12 8.5C10.5 5 7 4.5 7 6.6 7 8 9 8.5 12 8.5ZM12 8.5c1.5-3.5 5-4 5-1.9 0 1.4-2 1.9-5 1.9Z" />
    </svg>
  )
}

export function MoreIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="2" />
      <circle cx="12" cy="12" r="2" />
      <circle cx="19" cy="12" r="2" />
    </svg>
  )
}

export function ZapIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...base} aria-hidden="true">
      <path d="M13 2 4.5 13.5h6L11 22l8.5-11.5h-6L13 2Z" />
    </svg>
  )
}

export function TrophyIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...base} aria-hidden="true">
      <path d="M7 4h10v5a5 5 0 0 1-10 0V4Z" />
      <path d="M7 5H4.5a0 0 0 0 0 0 0c0 3 1.2 4.5 2.9 4.8M17 5h2.5c0 3-1.2 4.5-2.9 4.8" />
      <path d="M12 14v3.5M8.5 20.5h7M10 20.5c0-1.7.8-3 2-3s2 1.3 2 3" />
    </svg>
  )
}

export function PenIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...base} aria-hidden="true">
      <path d="m4 20 1.2-4.2L16.4 4.6a2 2 0 0 1 2.8 0l.2.2a2 2 0 0 1 0 2.8L8.2 18.8 4 20Z" />
      <path d="m14.5 6.5 3 3" />
    </svg>
  )
}

export function RocketIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...base} aria-hidden="true">
      <path d="M12 15c-1.5-4.5.5-9.5 4.5-11.5 2 4-.5 9.5-4.5 11.5Z" transform="rotate(45 12 12)" />
      <path d="M9 12.5c-2 .3-3.5 2-4 4.5 2.5-.5 4.2-2 4.5-4M12 15l-2.5-2.5" />
      <circle cx="14.8" cy="9.2" r="1.1" />
    </svg>
  )
}

export function BookIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...base} aria-hidden="true">
      <path d="M5 4.5A2.5 2.5 0 0 1 7.5 2H19v17.5H7.5A2.5 2.5 0 0 0 5 22V4.5Z" />
      <path d="M5 19.5A2.5 2.5 0 0 1 7.5 17H19" />
    </svg>
  )
}

export function BriefcaseIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...base} aria-hidden="true">
      <rect x="3" y="7.5" width="18" height="12.5" rx="2.2" />
      <path d="M9 7.5V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.5M3 12.5h18" />
    </svg>
  )
}

export function FlaskIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...base} aria-hidden="true">
      <path d="M9.5 3h5M10.5 3v6l-5.4 8.6A2 2 0 0 0 6.8 20.5h10.4a2 2 0 0 0 1.7-2.9L13.5 9V3" />
      <path d="M8 14.5h8" />
    </svg>
  )
}

export function FilmIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...base} aria-hidden="true">
      <rect x="3" y="4.5" width="18" height="15" rx="2.2" />
      <path d="M7.5 4.5v15M16.5 4.5v15M3 9h4.5M3 15h4.5M16.5 9H21M16.5 15H21" />
    </svg>
  )
}

export function MicIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...base} aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3.5M9 21.5h6" />
    </svg>
  )
}

export function UsersIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...base} aria-hidden="true">
      <circle cx="9" cy="8.5" r="3.2" />
      <path d="M3.5 20a5.5 5.5 0 0 1 11 0" />
      <path d="M15.5 5.8a3.2 3.2 0 0 1 0 5.9M17.5 14.6a5.5 5.5 0 0 1 3 4.9" />
    </svg>
  )
}

export function HeartIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...base} aria-hidden="true">
      <path d="M12 20.5 5 13.6a4.6 4.6 0 0 1 6.5-6.5l.5.5.5-.5A4.6 4.6 0 0 1 19 13.6Z" />
    </svg>
  )
}

export function BrainIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...base} aria-hidden="true">
      <path d="M12 4.5a3 3 0 0 0-5.9.6A3.3 3.3 0 0 0 4 8.4a3.4 3.4 0 0 0 .6 5.8A3.2 3.2 0 0 0 9.9 17c.9-.4 2.1-.4 2.1-1.8V6a1.5 1.5 0 0 0 0-1.5Z" />
      <path d="M12 4.5a3 3 0 0 1 5.9.6A3.3 3.3 0 0 1 20 8.4a3.4 3.4 0 0 1-.6 5.8A3.2 3.2 0 0 1 14.1 17c-.9-.4-2.1-.4-2.1-1.8" />
    </svg>
  )
}

export function BellIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...base} strokeWidth={1.9} aria-hidden="true">
      <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2H4.5Z" />
      <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
    </svg>
  )
}
