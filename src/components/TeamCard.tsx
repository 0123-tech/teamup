import { YOU_XY } from './CourtRing'
import { spotsOf } from '../logic/teams'
import { useStore } from '../state/store'
import type { Team, User } from '../types'
import { Avatar } from './Avatar'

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
export function TeamCard({ team, reason }: { team: Team; reason?: string }) {
  const { state, userById, requestJoin, myRequestFor, requestGate } = useStore()
  const owner = userById(team.ownerId)
  const first = owner?.name.split(' ')[0]
  const ask = myRequestFor(team.id)
  const gate = requestGate(team.id)
  const spots = spotsOf(team, state.members)
  const openRoles = spots.filter((s) => !s.member).map((s) => s.roleLabel)
  const seatsLeft = openRoles.length
  const context = team.eventId
    ? state.events.find((e) => e.id === team.eventId)?.name
    : team.classCode

  return (
    <article className="court-card">
      <div className="mini-court" aria-hidden="true">
        <span className="mini-floor" />
        <span className="mini-key" />
        <span className="mini-tag">{context ?? 'Side project'}</span>
        <span className="mini-need">{seatsLeft === 0 ? 'Full' : `Needs ${seatsLeft} more`}</span>
        {owner && (
          <span className="mini-seat owner" style={{ left: `${YOU_XY.x}%`, top: `${YOU_XY.y}%` }}>
            <Avatar name={owner.name} photoUrl={owner.photoUrl} size={40} />
          </span>
        )}
        {spots.map((s, i) => {
          const xy = SEAT_XY[i] ?? SEAT_XY[SEAT_XY.length - 1]
          const u = s.member ? userById(s.member.userId) : undefined
          return (
            <span key={i} className={`mini-seat ${u ? '' : 'open'}`} style={{ left: `${xy.x}%`, top: `${xy.y}%` }}>
              {u && <Avatar name={u.name} photoUrl={u.photoUrl} size={32} />}
            </span>
          )
        })}
      </div>

      <div className="court-card-body">
        <h3>{team.name}</h3>
        <p className="court-card-owner">
          {[first && `${first}'s team`, owner?.major].filter(Boolean).join(' · ')}
        </p>
        {team.blurb && <p className="court-card-pitch">{team.blurb}</p>}
        {openRoles.length > 0 && (
          <p className="court-card-roles">
            <span>Looking for</span> {openRoles.join(' · ')}
          </p>
        )}
        {reason && <p className="court-card-reason">{reason}</p>}

        {ask && ask.status !== 'declined' ? (
          <div className={`team-ask-state ${ask.status}`}>
            {ask.status === 'pending' && `Asked to join. Waiting on ${first}.`}
            {ask.status === 'accepted' && "You're on this team."}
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
