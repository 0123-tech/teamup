import { useEffect, useRef, useState } from 'react'
import type { Scored } from '../logic/matching'
import { useStore } from '../state/store'
import { Avatar } from './Avatar'
import { StarIcon, XIcon } from './Icons'

/** % that counts up on open; respects reduced motion */
function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(0)
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(value)
      return
    }
    let raf = 0
    const t0 = performance.now()
    const dur = 620
    const tick = (now: number) => {
      const p = Math.min((now - t0) / dur, 1)
      setShown(Math.round(value * (1 - Math.pow(1 - p, 3))))
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [value])
  return <>{shown}</>
}

/**
 * Photo-forward profile sheet — the action surface for discovery.
 *
 * v2 actions, in the order they matter: say you're interested (mutual = a
 * match and a chat), set them aside for later, save them privately, or — if
 * you own a team with a seat free — invite them to it. If THEY own a public
 * team with an open role, you can ask to join from here too.
 *
 * What's gone: "Add to bench" and dragging them onto your court. Recruiting
 * is a formal handshake in v2, so a gesture can't put anyone on a roster.
 */
export function ProfileSheet({
  scored,
  onInterested,
  onClose,
}: {
  scored: Scored
  /** fired after a mutual-capable 'yes', so Find can toast */
  onInterested: () => void
  onClose: () => void
}) {
  const { user, percent, why, wantsYou } = scored
  const {
    state,
    activeTeam,
    setInterest,
    toggleSaved,
    requestJoin,
    myRequestFor,
    requestGate,
    inviteToTeam,
    availableTeams,
    rosterOf,
    matches,
    deprioritized,
    activeSpots,
  } = useStore()

  // a public team of THEIRS with a seat free — you can ask to join from here
  const ownTeam = availableTeams().find((t) => t.ownerId === user.id)
  const ownAsk = ownTeam ? myRequestFor(ownTeam.id) : undefined
  const ownGate = ownTeam ? requestGate(ownTeam.id) : undefined
  const ownRoster = ownTeam ? rosterOf(ownTeam.id) : []
  const ownOpenRoles = ownTeam
    ? ownTeam.roles.filter((r) => !ownRoster.map((m) => m.roleLabel).includes(r))
    : []

  // roles MY team still needs — only a display cue on their skill chips
  const needed = new Set((activeTeam?.roles ?? []).map((r) => r.toLowerCase()))

  const matched = matches.some((m) => m.userId === user.id)
  const setAside = deprioritized.includes(user.id)
  const savedNow = state.saved.includes(user.id)
  const onMyTeam = activeSpots.some((sp) => sp.member?.userId === user.id)
  /** an open seat on my team I could invite them into */
  const openSeat = activeSpots.find((sp) => !sp.member)

  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    closeRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={`${user.name}'s profile`}
        onClick={(e) => e.stopPropagation()}
      >
        <span className="sheet-grabber" aria-hidden="true" />
        <div className="sheet-photo">
          <Avatar name={user.name} photoUrl={user.photoUrl} size={120} className="sheet-photo-img" />
          <div className="sheet-scrim">
            <div className="sheet-name-row">
              <h2>
              {user.name}
              {user.isSample && <span className="sample-chip">SAMPLE</span>}
            </h2>
              <span className="fit-badge big"><CountUp value={percent} />%</span>
            </div>
            <p className="sheet-meta">
              {user.year} · {user.major}
            </p>
          </div>
          <button ref={closeRef} className="sheet-close" onClick={onClose} aria-label="Close profile">
            <XIcon size={14} />
          </button>
        </div>

        <div className="sheet-body">
          <p className="why-line">Estimated fit: {why}</p>
          {wantsYou && (
            <p className="wants-you-banner">
              <StarIcon size={13} /> Already has you on their court
            </p>
          )}

          <p className="sheet-bio">{user.bio}</p>
          {user.lookingFor && (
            <p className="sheet-looking">
              <strong>Looking for:</strong> {user.lookingFor}
            </p>
          )}

          <h3 className="sheet-h">Skills</h3>
          <div className="chip-row">
            {user.skills.map((s) => (
              <span
                key={s.name}
                className={`skill-chip ${needed.has(s.name.toLowerCase()) ? 'needed' : ''}`}
              >
                {s.name}
                <span className="skill-dots" aria-label={`level ${s.level} of 3`}>
                  {'●'.repeat(s.level)}
                  {'○'.repeat(3 - s.level)}
                </span>
              </span>
            ))}
          </div>

          {(user.clubs?.length ?? 0) > 0 && (
            <>
              <h3 className="sheet-h">Clubs &amp; orgs</h3>
              <div className="chip-row">
                {user.clubs!.map((c) => (
                  <span key={c} className="skill-chip">
                    {c}
                  </span>
                ))}
              </div>
              <p className="sheet-commit">Self-reported, not verified.</p>
            </>
          )}

          {user.classes.some((c) => c.visible) && (
            <>
              <h3 className="sheet-h">Open to team up in</h3>
              <div className="chip-row">
                {user.classes
                  .filter((c) => c.visible)
                  .map((c) => (
                    <span key={c.code} className="class-chip">
                      {c.code}
                    </span>
                  ))}
              </div>
            </>
          )}

          <p className="sheet-commit">
            Commitment: {['casual', 'steady', 'serious', 'all-in'][user.commitment - 1]}
          </p>

          {ownTeam && (
            <section className="event-teams" aria-label={`${user.name}'s team is recruiting`}>
              <h3 className="event-teams-h">Their team is recruiting</h3>
              <article className="team-card">
                <div className="team-card-top">
                  <span className="team-card-name">
                    <strong>{ownTeam.name}</strong>
                    <span>
                      {state.events.find((e) => e.id === ownTeam.eventId)?.name ?? 'Side project'}
                    </span>
                  </span>
                  <span className="team-card-count">
                    {ownRoster.length + 1}/{ownTeam.size} on
                  </span>
                </div>
                {ownTeam.blurb && <p className="team-card-pitch">{ownTeam.blurb}</p>}
                {ownAsk && ownAsk.status !== 'declined' ? (
                  <div className={`team-ask-state ${ownAsk.status}`}>
                    {ownAsk.status === 'pending' &&
                      `Asked to join as ${ownAsk.roleLabel}. Waiting on ${user.name.split(' ')[0]}.`}
                    {ownAsk.status === 'accepted' && `You're on this team as ${ownAsk.roleLabel}.`}
                  </div>
                ) : ownGate && !ownGate.allowed ? (
                  <div className="team-ask-state declined">{ownGate.reason}</div>
                ) : ownOpenRoles.length > 0 ? (
                  <div className="team-roles">
                    {ownOpenRoles.map((role) => (
                      <button
                        key={role}
                        className="team-role-btn"
                        onClick={() => requestJoin(ownTeam.id, role)}
                      >
                        Ask to join · {role}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="team-full-note">Roster&apos;s full.</p>
                )}
              </article>
            </section>
          )}
        </div>

        <div className="sheet-actions">
          <div className="sheet-buttons">
            {/* Interest is the primary action now. Mutual interest is a match,
                which opens a chat — and the chat is where joining a team
                actually gets decided. */}
            {matched ? (
              <button className="btn ghost" disabled>
                Matched ✓
              </button>
            ) : (
              <button
                className="btn primary"
                onClick={() => {
                  setInterest(user.id, 'yes')
                  onInterested()
                  onClose()
                }}
              >
                {wantsYou ? `${user.name.split(' ')[0]} is interested — match` : 'Interested'}
              </button>
            )}

            {/* Only the owner of a team with a free seat can invite. This is
                the formal path onto a roster; there is no gesture for it. */}
            {activeTeam && openSeat && !onMyTeam && (
              <button
                className="btn ghost"
                onClick={() => {
                  inviteToTeam(activeTeam.id, user.id, openSeat.roleLabel)
                  onClose()
                }}
                title={`Invites them to ${activeTeam.name} as ${openSeat.roleLabel}. They have to accept.`}
              >
                Invite to {activeTeam.name}
              </button>
            )}
            {onMyTeam && (
              <button className="btn ghost" disabled>
                On your team ✓
              </button>
            )}

            <button className="btn ghost" onClick={() => toggleSaved(user.id)}>
              {savedNow ? 'Saved ✓' : 'Save'}
            </button>

            {/* A demote, not a block: they drop to the back of the grid and
                stay fully reachable. Someone may simply not have filled in
                their bio yet, and in a small class the pool is all you get. */}
            {setAside ? (
              <button className="btn ghost" onClick={() => setInterest(user.id, null)}>
                Move back up
              </button>
            ) : (
              <button
                className="btn ghost"
                onClick={() => {
                  setInterest(user.id, 'later')
                  onClose()
                }}
                title="Sends them to the back of your Find grid. Not a block."
              >
                Not right now
              </button>
            )}
            <button className="btn ghost" onClick={onClose}>
              Close
            </button>
          </div>
          {activeTeam && openSeat && !onMyTeam && (
            <p className="sheet-actions-note">
              Inviting is an ask, not an add — they choose whether to accept.
            </p>
          )}
        </div>

      </div>
    </div>
  )
}
