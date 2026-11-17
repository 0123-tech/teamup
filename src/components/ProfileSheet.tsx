import { useEffect, useRef, useState } from 'react'
import type { Scored } from '../logic/matching'
import { useStore } from '../state/store'
import { Avatar, avatarHueFor } from './Avatar'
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
 * v2 actions, in the order they matter: send a match request (mutual = a
 * match and a chat), skip them to the bottom of the list, save them privately,
 * or — if you own a team with a seat free — invite them to it. If THEY own a
 * public team with an open role, you can ask to join from here too.
 *
 * The action bar is two rows at most and never scrolls sideways. It was five
 * equal buttons in one flex row, which overflowed any phone the moment a team
 * name made "Invite to …" wrap — and one of the five was a second Close.
 * Save lives on the header now, mirroring the heart on the grid card.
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
  /** I've already said yes and they haven't answered — the request is out */
  const sent =
    !matched && state.interests.some((i) => i.toId === user.id && i.fromId !== user.id && i.choice === 'yes')
  const invited =
    !!activeTeam &&
    state.requests.some(
      (r) =>
        r.teamId === activeTeam.id &&
        r.userId === user.id &&
        r.direction === 'invite' &&
        r.status === 'pending',
    )
  const first = user.name.split(' ')[0]
  const hue = user.photoUrl.startsWith('gen:')
    ? Number(user.photoUrl.slice(4)) || avatarHueFor(user.name)
    : avatarHueFor(user.name)
  // A profile that skipped setup has neither; joining them blind printed a
  // lone "·" under the name.
  const meta = [user.year, user.major].filter(Boolean).join(' · ')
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
        className="sheet profile-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={`${user.name}'s profile`}
        onClick={(e) => e.stopPropagation()}
      >
        <span className="sheet-grabber" aria-hidden="true" />
        <header className="ps-hero" style={{ ['--hue' as string]: hue }}>
          <button
            className={`ps-icon-btn left ${savedNow ? 'on' : ''}`}
            onClick={() => toggleSaved(user.id)}
            aria-pressed={savedNow}
            aria-label={savedNow ? `Remove ${user.name} from your saved list` : `Save ${user.name} for later`}
            title={savedNow ? 'Saved — only you can see this' : 'Save privately'}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M12 20.5 5 13.6a4.6 4.6 0 0 1 6.5-6.5l.5.5.5-.5A4.6 4.6 0 0 1 19 13.6Z"
                fill={savedNow ? 'currentColor' : 'none'}
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          <button ref={closeRef} className="ps-icon-btn right" onClick={onClose} aria-label="Close profile">
            <XIcon size={14} />
          </button>

          <Avatar name={user.name} photoUrl={user.photoUrl} size={104} className="ps-avatar" />
          <h2>{user.name}</h2>
          {meta && <p className="ps-meta">{meta}</p>}
          <div className="ps-fit">
            <span className="ps-fit-pct">
              <CountUp value={percent} />% fit
            </span>
            {why && <span className="ps-fit-why">{why}</span>}
          </div>
        </header>

        <div className="sheet-body">
          {wantsYou && (
            <p className="wants-you-banner">
              <StarIcon size={13} /> {first} wants to team up with you
            </p>
          )}

          {user.bio && <p className="sheet-bio">{user.bio}</p>}
          {user.lookingFor && (
            <p className="sheet-looking">
              <strong>Looking for</strong> {user.lookingFor}
            </p>
          )}

          {user.skills.length > 0 && (
            <>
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
            </>
          )}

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

          <h3 className="sheet-h">Commitment</h3>
          <div className="ps-commit">
            <span className="ps-bars" aria-hidden="true">
              {[1, 2, 3, 4].map((n) => (
                <i key={n} className={n <= user.commitment ? 'on' : ''} />
              ))}
            </span>
            {['Casual', 'Steady', 'Serious', 'All-in'][user.commitment - 1]}
          </div>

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

        <div className="ps-actions">
          {/* Only the owner of a team with a free seat can invite. This is
              the formal path onto a roster; there is no gesture for it. */}
          {activeTeam && openSeat && !onMyTeam && (
            <button
              className="ps-invite"
              disabled={invited}
              onClick={() => {
                inviteToTeam(activeTeam.id, user.id, openSeat.roleLabel)
                onClose()
              }}
            >
              <span className="ps-invite-plus" aria-hidden="true">
                {invited ? '✓' : '+'}
              </span>
              <span className="ps-invite-text">
                <strong>{invited ? `Invited to ${activeTeam.name}` : `Invite to ${activeTeam.name}`}</strong>
                <small>
                  {invited
                    ? `Waiting on ${first} to answer`
                    : `As ${openSeat.roleLabel} · ${first} chooses whether to accept`}
                </small>
              </span>
            </button>
          )}
          {onMyTeam && <p className="ps-note">{first} is on your team.</p>}

          <div className="ps-action-row">
            {/* A demote, not a block: they drop to the back of the grid and
                stay fully reachable. Someone may simply not have filled in
                their bio yet, and in a small class the pool is all you get. */}
            {!matched &&
              (setAside ? (
                <button className="ps-skip" onClick={() => setInterest(user.id, null)}>
                  Undo skip
                </button>
              ) : (
                <button
                  className="ps-skip"
                  onClick={() => {
                    setInterest(user.id, 'later')
                    onClose()
                  }}
                  title="Moves them to the bottom of your list. Not a block — you can undo it."
                >
                  Skip
                </button>
              ))}

            {/* The match request is the primary action. Mutual interest is a
                match, which opens a chat — and the chat is where joining a
                team actually gets decided. */}
            {matched ? (
              <button className="ps-primary done" disabled>
                Matched ✓
              </button>
            ) : sent ? (
              <button
                className="ps-primary done"
                onClick={() => setInterest(user.id, null)}
                title="Tap to take the request back"
              >
                Request sent ✓ <span>Undo</span>
              </button>
            ) : (
              <button
                className="ps-primary"
                onClick={() => {
                  setInterest(user.id, 'yes')
                  onInterested()
                  onClose()
                }}
              >
                {wantsYou ? `Match with ${first}` : 'Send match request'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
