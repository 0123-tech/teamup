import { useEffect, useRef } from 'react'
import { ago, type Notice } from '../logic/notices'
import { useStore } from '../state/store'
import { Avatar } from './Avatar'
import { EventArt } from './EventArt'
import { SparkleIcon, XIcon } from './Icons'
import { useFocusTrap } from './useFocusTrap'

/**
 * The bell's list. Opening it marks everything seen, but the rows that were
 * new when you opened it keep their dot until you close it: `seenAt` is the
 * stamp from BEFORE this open, captured once, so marking seen doesn't wipe
 * out the very highlight you opened the sheet to look at.
 */
export function NoticesSheet({
  notices,
  onPick,
  onClose,
}: {
  notices: Notice[]
  onPick: (n: Notice) => void
  onClose: () => void
}) {
  const { state, userById, markNoticesSeen } = useStore()
  const seenAt = useRef(state.noticesSeenAt).current
  const dialogRef = useRef<HTMLDivElement>(null)
  useFocusTrap(dialogRef)
  const now = useRef(Date.now()).current

  useEffect(() => {
    markNoticesSeen()
  }, [markNoticesSeen])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        className="sheet notices-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Notifications"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="sheet-grabber" aria-hidden="true" />
        <header className="notices-head">
          <h2>Notifications</h2>
          <button className="ps-icon-btn notices-close" onClick={onClose} aria-label="Close notifications">
            <XIcon size={14} />
          </button>
        </header>

        {notices.length === 0 ? (
          <p className="notices-empty">
            Nothing yet. Invites, people joining your courts, matches, new events and opportunities will show up here.
          </p>
        ) : (
          <ul className="notices-list">
            {notices.map((n) => {
              const user = n.userId ? userById(n.userId) : undefined
              const event = n.eventId ? state.events.find((e) => e.id === n.eventId) : undefined
              const fresh = n.ts > seenAt
              return (
                <li key={n.id}>
                  <button className={`notice ${fresh ? 'fresh' : ''}`} onClick={() => onPick(n)}>
                    <span className="notice-pic" aria-hidden="true">
                      {user ? (
                        // plain, not PersonAvatar: the whole row is the tap
                        <Avatar name={user.name} photoUrl={user.photoUrl} size={44} />
                      ) : event ? (
                        <EventArt id={event.id} imageUrl={event.imageUrl} type={event.type} iconSize={22} />
                      ) : n.opportunityId ? (
                        <span className="notice-opp">
                          <SparkleIcon size={20} />
                        </span>
                      ) : null}
                    </span>
                    <span className="notice-text">
                      <strong>{n.strong}</strong> {n.text}
                    </span>
                    <span className="notice-time">{ago(n.ts, now)}</span>
                    {fresh && <span className="notice-dot" aria-label="New" />}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
