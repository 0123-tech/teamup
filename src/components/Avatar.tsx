import { useState } from 'react'
import { photoSrc } from '../api/client'

const HUES = [212, 28, 158, 262, 92, 340, 190]
const hueFor = (name: string) =>
  HUES[[...name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % HUES.length]

/** Greens, yellows and cyans are far brighter than blues and reds at the same
 *  HSL lightness: at 45% the green tile put white initials at 2.6:1. Darken
 *  that band hardest, and orange a little, so every hue clears 4.5:1 with
 *  white (36% / 45% only cleared 3:1, and the visual audit flagged ~4:1). */
const tileLightness = (hue: number) => {
  const h = ((hue % 360) + 360) % 360
  return h >= 40 && h <= 200 ? 32 : h >= 20 && h < 40 ? 40 : 45
}

const initialsOf = (name: string) =>
  name
    .split(' ')
    .filter(Boolean)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase() || '?'

/**
 * Profile image with a generated fallback, Google-style: no photo means a
 * colored initials tile, with the color picked deterministically from the
 * name so it's stable everywhere (grid, sheet, court, chat).
 *
 * photoUrl forms:
 *   ''            → auto initials tile (hue from name)
 *   'gen:<hue>'   → initials tile with a user-chosen hue
 *   'photo:<id>:<v>' → an uploaded photo, served by the API (see photoSrc)
 *   anything else → image URL (falls back to the tile if it fails to load)
 */
export function Avatar({
  name,
  photoUrl,
  size = 48,
  className = '',
}: {
  name: string
  photoUrl: string
  size?: number
  className?: string
}) {
  const [failed, setFailed] = useState(false)
  const generated = !photoUrl || photoUrl.startsWith('gen:')
  const hue = photoUrl.startsWith('gen:') ? Number(photoUrl.slice(4)) || hueFor(name) : hueFor(name)

  return (
    <span
      className={`avatar ${className}`}
      style={{ width: size, height: size, fontSize: size * 0.38 }}
      aria-hidden="true"
    >
      {generated || failed ? (
        <span className="avatar-fallback" style={{ background: `hsl(${hue} 55% ${tileLightness(hue)}%)` }}>
          {initialsOf(name)}
        </span>
      ) : (
        <img src={photoSrc(photoUrl)} alt="" onError={() => setFailed(true)} loading="lazy" />
      )}
    </span>
  )
}

export { hueFor as avatarHueFor, HUES as AVATAR_HUES, tileLightness as avatarTileLightness }
