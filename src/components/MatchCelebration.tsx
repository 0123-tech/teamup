import { useEffect, useRef } from 'react'
import { useStore } from '../state/store'
import type { Match } from '../types'
import { Avatar } from './Avatar'

/** Full-screen mutual-match moment — the one place we go big. */
export function MatchCelebration({
  match,
  onChat,
  onClose,
}: {
  match: Match
  onChat: () => void
  onClose: () => void
}) {
  const { state, userById } = useStore()
  const other = userById(match.userId)
  // accepted outbound ask: the direction flips — you joined THEIR team
  const joinedTeam = match.id.startsWith('m_join_')
    ? state.openTeams.find((t) => t.id === match.projectId)
    : undefined
  const chatRef = useRef<HTMLButtonElement>(null)
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches

  useEffect(() => {
    chatRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  if (!other) return null

  return (
    <div className="celebrate-backdrop" role="dialog" aria-modal="true" aria-label="It's a match">
      {!reduced && (
        <div className="confetti" aria-hidden="true">
          {Array.from({ length: 24 }, (_, i) => (
            <span key={i} style={{ ['--i' as string]: i }} />
          ))}
        </div>
      )}
      <div className="celebrate">
        <p className="celebrate-kicker">It’s official</p>
        <h2>
          {joinedTeam
            ? `You're on ${joinedTeam.name}`
            : `${other.name.split(' ')[0]} is on your team`}
        </h2>
        <div className="celebrate-pair">
          <Avatar name={state.me.name} photoUrl={state.me.photoUrl} size={88} className="pair-a" />
          <span className="pair-line" aria-hidden="true" />
          <Avatar name={other.name} photoUrl={other.photoUrl} size={88} className="pair-b" />
        </div>
        <p className="celebrate-names">
          You + {other.name.split(' ')[0]}
          <span className="strength-tag">Both sides said yes</span>
        </p>
        <div className="sheet-buttons center">
          <button ref={chatRef} className="btn primary" onClick={onChat}>
            Open chat
          </button>
          <button className="btn ghost" onClick={onClose}>
            Keep scouting
          </button>
        </div>
      </div>
    </div>
  )
}
