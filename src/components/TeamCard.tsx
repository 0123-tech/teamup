import { useState } from 'react'
import { YOU_XY } from './CourtRing'
import { domainFor } from '../data/domains'
import { spotsOf } from '../logic/teams'
import { ME_ID } from '../data/seed'
import { useOpenCourt } from '../state/court'
import { useStore } from '../state/store'
import type { Team, User } from '../types'
import { PersonAvatar } from './PersonAvatar'

/**
 * The open role a request should carry, chosen for the asker.
 *
 * The API stores a role on every request, but asking to join is ONE button:
 * a role picker on a stranger's team was a row of "Ask to join · X" buttons
 * that read like a form. So pick the seat that fits — a role they said they
 * like, then one named after a skill they have, then the next free seat — and
 * let the owner move people between seats on the court once they're in.
 */
function roleFor(me: User, openRoles: string[]): string | undefined {
  const lower = (s: string) => s.toLowerCase()
  const liked = new Set((me.desiredRoles ?? []).map(lower))
  const skills = new Set(me.skills.map((s) => lower(s.name)))
  return (
    openRoles.find((r) => liked.has(lower(r))) ??
    openRoles.find((r) => skills.has(lower(r))) ??
    openRoles[0]
  )
}

/**
 * A public court with a seat free, drawn as a court: the owner at the point,
 * teammates on their seats, open seats as dashed rings. Shared by Find's
 * Courts tab, the event sheet and the profile sheet, so the ask, the throttle
 * message and the waiting state can't drift apart between them.
 *
 * Asking is all it does. You are on the team when the owner accepts, never
 * before (docs/team-model.md).
 */
export function TeamCard({
  team,
  reason,
  detailed = false,
  linked = true,
}: {
  team: Team
  reason?: string
  /** in the court sheet: the full roster with each person's role */
  detailed?: boolean
  /**
   * Off inside the profile sheet: a court sheet opened from there would land
   * underneath it.
   */
  linked?: boolean
}) {
  const { state, userById, requestJoin, myRequestFor, requestGate, answerRequest, eventConflict, withdrawRequest } = useStore()
  /** accepting would move you off another team at this event: asked first */
  const [confirmMove, setConfirmMove] = useState(false)
  const openCourt = useOpenCourt()
  /** an invite to this court waiting on YOU — Accept / Decline replace Ask */
  const invite = state.requests.find(
    (r) => r.teamId === team.id && r.userId === ME_ID && r.direction === 'invite' && r.status === 'pending',
  )
  const isOwner = team.ownerId === ME_ID
  const onIt = state.members.some((m) => m.teamId === team.id && m.userId === ME_ID)
  const owner = userById(team.ownerId)
  const first = owner?.name.split(' ')[0]
  const ask = myRequestFor(team.id)
  const gate = requestGate(team.id)
  const spots = spotsOf(team, state.members)
  const openRoles = spots.filter((s) => !s.member).map((s) => s.roleLabel)
  const seatsLeft = openRoles.length
  const event = team.eventId ? state.events.find((e) => e.id === team.eventId) : undefined
  const clash = invite ? eventConflict(team.eventId, team.id) : undefined
  const context = event?.name ?? team.classCode
  const label = domainFor(team.type).label
  const kind = label.charAt(0).toUpperCase() + label.slice(1)
  /** who's already on it, owner first, so you know who you'd be working with */
  const people = [
    ...(owner ? [owner] : []),
    ...spots.map((s) => (s.member ? userById(s.member.userId) : undefined)).filter((u): u is NonNullable<typeof u> => !!u),
  ]
  /**
   * The facts a stranger needs before asking to join. The card used to give
   * a name, an owner and a list of roles, which said nothing about how much
   * work it is, when it's due, or who you'd be working with.
   */
  const facts = [
    // the corner tag already names the class or event, so the type goes here
    context ? kind : undefined,
    // the tag can only hold one: with an event there, the class goes here
    event && team.classCode ? team.classCode : undefined,
    `${people.length} of ${team.size} on`,
    // owners write "Demos due Dec 5" as often as "Dec 5"; don't print "Due Demos due"
    team.deadline && (/\b(due|deadline)\b/i.test(team.deadline) ? team.deadline : `Due ${team.deadline}`),
    !team.deadline && event?.date,
    owner && owner.commitment ? `${['Casual', 'Steady', 'Serious', 'All-in'][owner.commitment - 1]} pace` : undefined,
  ].filter(Boolean) as string[]

  return (
    <article className="court-card">
      <div className="mini-court">
        <span className="mini-floor" aria-hidden="true" />
        <span className="mini-key" aria-hidden="true" />
        <span className="mini-tag">{context ?? kind}</span>
        <span className="mini-need">{seatsLeft === 0 ? 'Full' : `Needs ${seatsLeft} more`}</span>
        {owner && (
          <span className="mini-seat owner" style={{ left: `${YOU_XY.x}%`, top: `${YOU_XY.y}%` }}>
            <PersonAvatar user={owner} size={40} />
          </span>
        )}
        {spots.map((s, i) => {
          const xy = SEAT_XY[i] ?? SEAT_XY[SEAT_XY.length - 1]
          const u = s.member ? userById(s.member.userId) : undefined
          return (
            <span key={i} className={`mini-seat ${u ? '' : 'open'}`} style={{ left: `${xy.x}%`, top: `${xy.y}%` }}>
              {u && <PersonAvatar user={u} size={32} />}
            </span>
          )
        })}
      </div>

      <div className="court-card-body">
        {/* outside the sheet, the name opens the court in full */}
        {!detailed && linked && openCourt ? (
          <h3>
            <button className="court-card-open" onClick={() => openCourt(team.id)}>
              {team.name}
            </button>
          </h3>
        ) : (
          <h3>{team.name}</h3>
        )}
        <p className="court-card-owner">
          {[first && `${first}'s team`, owner?.major].filter(Boolean).join(' · ')}
        </p>
        <ul className="court-card-facts">
          {facts.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
        {/* In the full sheet the description gets a heading of its own: run
            straight into the roster, it read as one more line of facts and
            the sheet looked like nothing but positions. */}
        {team.blurb &&
          (detailed ? (
            <>
              <h4 className="sheet-h court-sheet-h">About</h4>
              <p className="court-card-pitch">{team.blurb}</p>
            </>
          ) : (
            <p className="court-card-pitch">{team.blurb}</p>
          ))}
        {detailed && <h4 className="sheet-h court-sheet-h">Roster</h4>}
        {detailed ? (
          <ul className="court-roster">
            <li>
              {owner && <PersonAvatar user={owner} size={36} />}
              <span>
                <strong>{owner && owner.id !== ME_ID ? owner.name : 'You'}</strong>
                <em>{team.ownerRole ?? 'Team lead'}</em>
              </span>
            </li>
            {spots.map((s) => {
              const u = s.member ? userById(s.member.userId) : undefined
              return (
                <li key={s.index} className={u ? '' : 'open'}>
                  {u ? <PersonAvatar user={u} size={36} /> : <span className="court-roster-open" aria-hidden="true" />}
                  <span>
                    <strong>{u ? (u.id === ME_ID ? 'You' : u.name) : 'Open'}</strong>
                    <em>{s.roleLabel}</em>
                  </span>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="court-card-team">
            <span>On it</span>{' '}
            {people.map((u) => (u.id === ME_ID ? 'You' : u.name.split(' ')[0])).join(', ')}
          </p>
        )}
        {openRoles.length > 0 && (
          <p className="court-card-roles">
            <span>Looking for</span> {openRoles.join(' · ')}
          </p>
        )}
        {reason && <p className="court-card-reason">{reason}</p>}

        {isOwner ? (
          <div className="team-ask-state accepted">This is your court.</div>
        ) : onIt ? (
          <div className="team-ask-state accepted">You&apos;re on this team.</div>
        ) : invite ? (
          <div className="court-card-invite">
            <p>
              <strong>{first ?? 'The owner'} invited you</strong> as {invite.roleLabel}
            </p>
            {/* One team per event. A team you're ON, you can move off right
                here (docs/team-model.md); one you RUN needs a hand-over or a
                disband first, so Accept says so instead of failing. */}
            {clash?.team.ownerId === ME_ID ? (
              <p className="court-card-clash">
                You run <strong>{clash.team.name}</strong> for this event. Hand it to a teammate or
                disband it in MyCourt, then accept.
              </p>
            ) : confirmMove && clash ? (
              <p className="court-card-clash">
                You&apos;re on <strong>{clash.team.name}</strong> for this event. Accepting moves you
                off it and onto {team.name}.
              </p>
            ) : null}
            <div>
              {clash?.team.ownerId === ME_ID ? null : confirmMove && clash ? (
                <>
                  <button
                    className="btn primary"
                    onClick={() => {
                      setConfirmMove(false)
                      answerRequest(invite.id, true, clash.team.id)
                    }}
                  >
                    Move to {team.name}
                  </button>
                  <button className="btn ghost" onClick={() => setConfirmMove(false)}>
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  className="btn primary"
                  onClick={() => (clash ? setConfirmMove(true) : answerRequest(invite.id, true))}
                >
                  Accept invitation
                </button>
              )}
              {!confirmMove && (
                <button className="btn ghost" onClick={() => answerRequest(invite.id, false)}>
                  Decline
                </button>
              )}
            </div>
          </div>
        ) : ask && (ask.status === 'pending' || ask.status === 'accepted') ? (
          <div className={`team-ask-state ${ask.status}`}>
            {ask.status === 'pending' && `Asked to join. Waiting on ${first}.`}
            {ask.status === 'accepted' && "You're on this team."}
            {/* changed your mind: take it back. Still counts as one of your
                tries, so asking and withdrawing can't be used to spam */}
            {ask.status === 'pending' && !/^jr_\d+$/.test(ask.id) && (
              <button className="btn ghost small team-ask-withdraw" onClick={() => withdrawRequest(ask.id)}>
                Withdraw
              </button>
            )}
          </div>
        ) : !gate.allowed ? (
          <div className="team-ask-state declined">{gate.reason}</div>
        ) : seatsLeft > 0 ? (
          <button
            className="btn primary wide court-card-ask"
            onClick={() => {
              const role = roleFor(state.me, openRoles)
              if (role) requestJoin(team.id, role)
            }}
          >
            Ask to join
          </button>
        ) : (
          <p className="team-full-note">Roster&apos;s full.</p>
        )}
      </div>
    </article>
  )
}

/**
 * Seat positions on the card's court, oriented like MyCourt's: the owner at
 * the point up top, two wings on the navy beyond the arc, two corners on the
 * maple inside it, the fifth at the top of the key. Flattened for a card that
 * is wide and short.
 */
const SEAT_XY = [
  { x: 20, y: 44 },
  { x: 80, y: 44 },
  { x: 30, y: 80 },
  { x: 70, y: 80 },
  { x: 50, y: 60 },
]
