import { useEffect, useRef, useState } from 'react'
import { SCOUT_PROJECT } from '../data/seed'
import type { Scored } from '../logic/matching'
import { useStore } from '../state/store'
import type { DraftTarget, User } from '../types'
import { Avatar } from './Avatar'
import { CourtManager } from './CourtManager'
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
 * Photo-forward profile sheet. "Add to bench" benches the person without
 * leaving the profile; "Open MyCourt" opens the full roster board where the
 * bench is a tray at the bottom — drag anyone from it onto the floor.
 */
export function ProfileSheet({
  scored,
  onDrafted,
  onClose,
}: {
  scored: Scored
  onDrafted: (target: DraftTarget) => void
  onClose: () => void
}) {
  const { user, percent, why, wantsYou } = scored
  const { state, activeProject, activeCourt, draft, openCourtFlow, requestJoin, joinRequestFor, setDeprioritized } =
    useStore()
  const ownTeam = state.openTeams.find((t) => t.ownerId === user.id)
  const ownAsk = ownTeam ? joinRequestFor(ownTeam.id) : undefined
  const project = activeProject ?? SCOUT_PROJECT
  const needed = new Set(project.neededRoles.map((r) => r.toLowerCase()))

  const onCourtNow = activeCourt?.spots.some((s) => s.occupantId === user.id) ?? false
  const onBenchNow = activeCourt?.bench.includes(user.id) ?? false

  const [courtOpen, setCourtOpen] = useState(false)
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    closeRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (courtOpen) setCourtOpen(false)
      else onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, courtOpen])

  // Closing the overlay hands back to Find (toast + close) if they got placed
  const closeOverlay = () => {
    setCourtOpen(false)
    if (activeCourt?.spots.some((s) => s.occupantId === user.id)) onDrafted('court')
    else if (activeCourt?.bench.includes(user.id)) onDrafted('bench')
  }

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
              <h2>{user.name}</h2>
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
                    {ownTeam.filled}/{ownTeam.size} on
                  </span>
                </div>
                <p className="team-card-pitch">{ownTeam.pitch}</p>
                {ownAsk ? (
                  <div className={`team-ask-state ${ownAsk.status}`}>
                    {ownAsk.status === 'pending' &&
                      `Asked to join as ${ownAsk.roleLabel}. Waiting on ${user.name.split(' ')[0]}.`}
                    {ownAsk.status === 'accepted' && `You're on this team as ${ownAsk.roleLabel}.`}
                    {ownAsk.status === 'declined' && 'They went with someone else this time.'}
                  </div>
                ) : ownTeam.openRoles.length > 0 ? (
                  <div className="team-roles">
                    {ownTeam.openRoles.map((role) => (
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
            <button
              className="btn primary"
              onClick={() => (activeCourt ? setCourtOpen(true) : openCourtFlow())}
            >
              {activeCourt ? 'Open MyCourt' : 'Build a court'}
            </button>
            {onCourtNow ? (
              <button className="btn ghost" disabled>
                On your court ✓
              </button>
            ) : onBenchNow ? (
              <button className="btn ghost" disabled>
                On bench ✓
              </button>
            ) : (
              <button
                className="btn ghost"
                onClick={() => (activeCourt ? draft(user.id, 'bench') : openCourtFlow())}
              >
                Add to bench
              </button>
            )}
            {/* A demote, not a block: they drop to the back of the grid and
                stay fully reachable. Someone may simply not have filled in
                their bio yet, and in a small class the pool is all you get. */}
            {state.deprioritized.includes(user.id) ? (
              <button className="btn ghost" onClick={() => setDeprioritized(user.id, false)}>
                Move back up
              </button>
            ) : (
              <button
                className="btn ghost"
                onClick={() => {
                  setDeprioritized(user.id, true)
                  onClose()
                }}
                title="Sends them to the back of your Find grid. Not a block."
              >
                Not right now
              </button>
            )}
            <button className="btn ghost" onClick={onClose}>
              {onCourtNow || onBenchNow ? 'Done' : 'Skip'}
            </button>
          </div>
        </div>

        {courtOpen && <DraftCourtOverlay candidate={user} onClose={closeOverlay} />}
      </div>
    </div>
  )
}

function DraftCourtOverlay({ candidate, onClose }: { candidate: User; onClose: () => void }) {
  const store = useStore()
  const { draft } = store
  const activeProject = store.activeProject!
  const activeCourt = store.activeCourt!
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    closeRef.current?.focus()
  }, [])

  const courtFull = activeCourt.spots.every((s) => !!s.occupantId)
  const filled = activeCourt.spots.filter((s) => s.occupantId).length
  const candidateUnplaced =
    !activeCourt.spots.some((s) => s.occupantId === candidate.id) &&
    !activeCourt.bench.includes(candidate.id)

  return (
    <div className="court-overlay" role="dialog" aria-modal="true" aria-label="Your court">
      <header className="court-overlay-head">
        <div>
          <p className="court-overlay-title">{activeProject.name}</p>
          <p className="court-overlay-sub">
            {filled}/{activeProject.teamSize - 1} spots filled · {activeCourt.bench.length} on bench
          </p>
        </div>
        <button ref={closeRef} className="sheet-close static" onClick={onClose} aria-label="Close court">
          <XIcon size={14} />
        </button>
      </header>

      <CourtManager candidate={candidate} />

      <div className="overlay-buttons">
        {candidateUnplaced && (
          <>
            <button
              className="btn primary small"
              disabled={courtFull}
              onClick={() => draft(candidate.id, 'court')}
            >
              Invite {candidate.name.split(' ')[0]}
            </button>
            <button className="btn ghost small" onClick={() => draft(candidate.id, 'bench')}>
              Add to bench
            </button>
          </>
        )}
        <button className="btn ghost small" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  )
}
