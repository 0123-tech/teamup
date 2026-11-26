import { useEffect, useRef, useState } from 'react'
import { ME_ID } from '../data/seed'
import type { Scored } from '../logic/matching'
import { spotsOf } from '../logic/teams'
import { useStore } from '../state/store'
import { Avatar, avatarHueFor } from './Avatar'
import { StarIcon, XIcon } from './Icons'
import { ReportSheet } from './ReportSheet'
import { TeamCard } from './TeamCard'

/**
 * Photo-forward profile sheet — the action surface for discovery.
 *
 * v2 actions, in the order they matter: send a match request (mutual = a
 * match and a chat), skip them to the bottom of the list, save them privately,
 * or — if you own a team with a seat free — invite them to it. If THEY own a
 * public team with an open role, you can ask to join from here too.
 *
 * The pinned action bar is one row (Skip, match request) and never scrolls
 * sideways; court invites scroll with the profile, at the end. It was five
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
  const [reporting, setReporting] = useState(false)
  const {
    state,
    activeTeam,
    setInterest,
    toggleSaved,
    inviteToTeam,
    rescindInvite,
    availableTeams,
    matches,
    deprioritized,
    myTeams,
  } = useStore()

  // a public team of THEIRS with a seat free — you can ask to join from here
  const ownTeam = availableTeams().find((t) => t.ownerId === user.id)
  // roles MY team still needs — only a display cue on their skill chips
  const needed = new Set((activeTeam?.roles ?? []).map((r) => r.toLowerCase()))

  const matched = matches.some((m) => m.userId === user.id)
  const setAside = deprioritized.includes(user.id)
  /** I've already said yes and they haven't answered — the request is out */
  const sent =
    !matched && state.interests.some((i) => i.toId === user.id && i.fromId !== user.id && i.choice === 'yes')
  const first = user.name.split(' ')[0]
  const hue = user.photoUrl.startsWith('gen:')
    ? Number(user.photoUrl.slice(4)) || avatarHueFor(user.name)
    : avatarHueFor(user.name)
  // A profile that skipped setup has neither; joining them blind printed a
  // lone "·" under the name.
  const meta = [user.year, user.major].filter(Boolean).join(' · ')
  const savedNow = state.saved.includes(user.id)
  /**
   * Every court you OWN, each with its own invite row. This used to offer
   * only the court currently selected in MyCourt, so inviting someone to your
   * other one meant leaving, switching courts, and finding them again. It
   * also offered the invite on courts you'd merely joined, which the server
   * refuses: only an owner can invite.
   */
  const courts = myTeams
    .filter((t) => t.ownerId === ME_ID)
    .map((team) => ({
      team,
      onIt: state.members.some((m) => m.teamId === team.id && m.userId === user.id),
      invite: state.requests.find(
        (r) =>
          r.teamId === team.id &&
          r.userId === user.id &&
          r.direction === 'invite' &&
          r.status === 'pending',
      ),
      seat: spotsOf(team, state.members).find((s) => !s.member),
    }))
  const invitable = courts.filter((c) => !c.onIt && (c.invite || c.seat))
  const onMine = courts.filter((c) => c.onIt).map((c) => c.team.name)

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
            title={savedNow ? 'Saved. Only you can see this.' : 'Save privately'}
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
              {percent}% fit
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
                {[...user.skills].sort((a, b) => b.level - a.level).map((s) => (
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
              <TeamCard team={ownTeam} linked={false} />
            </section>
          )}

          {/* Only the owner of a team with a free seat can invite. This is
              the formal path onto a roster; there is no gesture for it.
              It scrolls with the profile, last: pinned in the footer, one row
              per court you own ate the screen and covered the very details
              you'd read before deciding to invite someone. */}
          {invitable.length > 0 && (
            <>
              <h3 className="sheet-h">Invite to your courts</h3>
              <div className="ps-invites">
                {invitable.map(({ team, invite, seat }) => {
                  // A new invite carries the store's local `inv_` id until the
                  // server answers with the real one. Cancelling inside that
                  // second sent an id the server never issued: a 404, a resync,
                  // and the invite snapped back as if the tap did nothing.
                  const sending = invite?.id.startsWith('inv_') ?? false
                  return (
                    <button
                      key={team.id}
                      className={`ps-invite ${invite ? 'sent' : ''}`}
                      disabled={sending}
                      onClick={() => {
                        // tapping a sent invite takes it back; the sheet stays open
                        // so the change is visible and can be undone with one tap
                        if (invite) rescindInvite(invite.id)
                        else if (seat) inviteToTeam(team.id, user.id, seat.roleLabel)
                      }}
                    >
                      <span className="ps-invite-plus" aria-hidden="true">
                        {invite ? '✓' : '+'}
                      </span>
                      <span className="ps-invite-text">
                        <strong>{invite ? `Invited to ${team.name}` : `Invite to ${team.name}`}</strong>
                        <small>
                          {sending
                            ? 'Sending…'
                            : invite
                              ? `Waiting on ${first}. Tap to cancel the invite.`
                              : `As ${seat?.roleLabel} · sent to your chat with ${first}`}
                        </small>
                      </span>
                    </button>
                  )
                })}
              </div>
            </>
          )}
          {onMine.length > 0 && (
            <p className="ps-note">
              {first} is on {onMine.join(' and ')}.
            </p>
          )}
          <button className="ps-report" onClick={() => setReporting(true)}>
            Report or block {first}
          </button>
        </div>

        <div className="ps-actions">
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
                  title="Moves them to the bottom of your list. Not a block. You can undo it."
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
      {reporting && (
        <ReportSheet
          user={user}
          onDone={(blocked) => blocked && onClose()}
          onClose={() => setReporting(false)}
        />
      )}
    </div>
  )
}
