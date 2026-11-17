import { useEffect, useRef } from 'react'
import { useStore } from '../state/store'
import type { Match } from '../types'
import { Avatar } from './Avatar'

/**
 * Full-screen mutual-match moment — the one place we go big.
 *
 * v2: a match is a CONNECTION between two people, not a roster seat. It opens
 * a chat and nothing else; whether either of you joins the other's team is
 * decided in that conversation. The old copy ("X is on your team", "You're on
 * Zot n Go") claimed a team outcome a match never granted.
 */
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
        <p className="celebrate-kicker">You both said yes</p>
        <h2>You matched with {other.name.split(' ')[0]}</h2>
        <div className="celebrate-pair">
          <Avatar name={state.me.name} photoUrl={state.me.photoUrl} size={88} className="pair-a" />
          <span className="pair-line" aria-hidden="true" />
          <Avatar name={other.name} photoUrl={other.photoUrl} size={88} className="pair-b" />
        </div>
        <p className="celebrate-names">
          You + {other.name.split(' ')[0]}
          <span className="strength-tag">Chat is open. Take it from there.</span>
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
