import { useState } from 'react'
import { TYPE_HUES, iconForType, stockPhotoFor } from './eventTypes'

/**
 * An event's picture, with two fallbacks behind it.
 *
 * 1. The event's own photo, when it has one.
 * 2. A bundled stock photo for its type (`stockPhotoFor`), when it has none
 *    or the link is dead. It ships with the app, so it looks exactly like a
 *    photo that loaded.
 * 3. A drawn panel: navy lit in the type's hue with its icon large and faint.
 *    Only reached if even the bundled file fails, which in practice means a
 *    broken deploy.
 *
 * Events used to set the photo as a CSS background, which can't tell you it
 * failed: a dead URL and a missing one both left a flat grey block (light
 * mode) or nothing at all.
 *
 * `failed` holds the URLs that errored, not a flag, so the same instance
 * shown a different event (the Home hero rotates) starts from that event's
 * own photo instead of inheriting the last one's failure.
 */
export function EventArt({
  id,
  imageUrl,
  type,
  className = '',
  iconSize = 96,
}: {
  /** the event's id: picks its stock photo, the same one everywhere */
  id: string
  imageUrl?: string
  type: string
  className?: string
  iconSize?: number
}) {
  const [failed, setFailed] = useState<string[]>([])
  const Icon = iconForType(type)
  const src = [imageUrl, stockPhotoFor(id, type)].find((s): s is string => !!s && !failed.includes(s))
  return (
    <span
      className={`event-art ${src ? 'has-photo' : ''} ${className}`}
      style={{ ['--h' as string]: TYPE_HUES[type] ?? 222 }}
      aria-hidden="true"
    >
      {src ? (
        <img key={src} src={src} alt="" loading="lazy" onError={() => setFailed((f) => [...f, src])} />
      ) : (
        <span className="event-art-icon">
          <Icon size={iconSize} />
        </span>
      )}
    </span>
  )
}
