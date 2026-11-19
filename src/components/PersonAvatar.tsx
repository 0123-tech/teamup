import type { User } from '../types'
import { useOpenProfile } from '../state/profile'
import { ME_ID } from '../data/seed'
import { Avatar } from './Avatar'

/**
 * An avatar you can tap to see that person's profile.
 *
 * A span with role="button" rather than a <button>, because most avatars sit
 * inside something that is already a button (a chat row, a card) and buttons
 * can't nest. The tap stops there so the row underneath doesn't also fire.
 * Your own avatar renders plain.
 */
export function PersonAvatar({
  user,
  size,
  className = '',
}: {
  user: User
  size: number
  className?: string
}) {
  const openProfile = useOpenProfile()
  if (user.id === ME_ID) {
    return <Avatar name={user.name} photoUrl={user.photoUrl} size={size} className={className} />
  }
  const open = (e: React.SyntheticEvent) => {
    e.stopPropagation()
    e.preventDefault()
    openProfile(user.id)
  }
  return (
    <span
      role="button"
      tabIndex={0}
      className="person-link"
      aria-label={`View ${user.name}'s profile`}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') open(e)
      }}
    >
      <Avatar name={user.name} photoUrl={user.photoUrl} size={size} className={className} />
    </span>
  )
}
