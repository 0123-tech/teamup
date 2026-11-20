import { useEffect, useRef, useState } from 'react'
import { scoreCandidate, type Scored } from '../logic/matching'
import { ME_ID } from '../data/seed'
import { useOpenProfile } from '../state/profile'
import { useStore } from '../state/store'
import type { User } from '../types'
import { Avatar } from './Avatar'
import { domainFor } from '../data/domains'
import { CourtRing, type SpotView } from './CourtRing'

interface DragState {
  userId: string
  x: number
  y: number
}

interface Press {
  userId: string
  x: number
  y: number
  dragging: boolean
}

/**
 * The full roster board: the court plus a bench tray, with free rearranging.
 * Drag to swap / sub in / sub out; TAP a player to open their node card —
 * status, fit energy, connections (orbital-timeline style).
 */
/**
 * The roster board: the court, plus a tray of people who've been invited and
 * haven't answered yet.
 *
 * v2 repoints the drag. You can no longer drag a stranger from Find onto the
 * floor — recruiting is a formal handshake now (request or invite, then an
 * accept). Dragging instead REASSIGNS roles among people already on the
 * roster: drop someone on another position and the two swap labels. The
 * gesture survives; what it means changed.
 *
 * The bench is gone. It was both a private shortlist and a matching signal,
 * so it read as neither; saving someone is now a Find-side bookmark that
 * never touches a team.
 */
export function CourtManager() {
  const store = useStore()
  const { state, userById, interestedInYou, deprioritized, assignSpot, removeMember, incomingRequests, answerRequest } = store
  // callers mount this only once a team exists (the creation flow owns the
  // no-team state), so assert it here
  const activeTeam = store.activeTeam!
  const spotViews = store.activeSpots
  const [drag, setDrag] = useState<DragState | null>(null)
  const [hot, setHot] = useState<number | null>(null)
  const [pressed, setPressed] = useState(false)
  const openProfile = useOpenProfile()
  /**
   * Who holds the point. On your own court that's you; on a court you've
   * joined it's the owner. It used to always be you, so a member saw
   * themselves twice (at the point AND in their seat) and never saw the
   * person who owns the team.
   */
  const isOwner = activeTeam.ownerId === ME_ID
  const lead = isOwner ? state.me : userById(activeTeam.ownerId) ?? state.me
  const courtRef = useRef<HTMLDivElement>(null)
  const pressRef = useRef<Press | null>(null)
  const domain = domainFor(activeTeam.type)
  const POSITIONS = domain.positions

  const scoreFor = (u: User): Scored =>
    scoreCandidate(u, { viewer: state.me, interestedInYou, deprioritized })

  const spots: SpotView[] = spotViews.map((sp) => {
    const user = sp.member ? userById(sp.member.userId) ?? null : null
    return {
      user,
      matched: sp.member?.status === 'confirmed',
      pending: sp.member?.status === 'pending',
      roleLabel: sp.roleLabel,
      // a fit score for yourself means nothing
      rating: user && user.id !== ME_ID ? scoreFor(user).percent : undefined,
      isMe: user?.id === ME_ID,
    }
  })

  /**
   * Invited and still deciding. An invite is a JoinRequest until it is
   * accepted — there is no roster row to find. This used to filter the ROSTER
   * for `status === 'pending'`, which nothing ever sets, so the tray said
   * "Nothing outstanding" no matter how many invites were out.
   */
  const awaiting = state.requests
    .filter((r) => r.teamId === activeTeam.id && r.direction === 'invite' && r.status === 'pending')
    .map((r) => ({ user: userById(r.userId), roleLabel: r.roleLabel }))
    .filter((x): x is { user: User; roleLabel: string } => !!x.user)
  /** people asking to join — a public court's other half of the handshake */
  const asking = incomingRequests(activeTeam.id)
    .map((r) => ({ id: r.id, user: userById(r.userId), roleLabel: r.roleLabel }))
    .filter((x): x is { id: string; user: User; roleLabel: string } => !!x.user)
  const isPublic = activeTeam.visibility === 'open'

  /** hit-test the pointer against pad centres in floor space */
  const resolveTargets = (x: number, y: number) => {
    let nextHot: number | null = null
    const rect = courtRef.current?.querySelector('.court-flat')?.getBoundingClientRect()
    if (rect && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
      let best = Infinity
      for (let i = 0; i < spots.length; i++) {
        const p = POSITIONS[i] ?? POSITIONS[POSITIONS.length - 1]
        const cx = rect.left + (p.x / 100) * rect.width
        const cy = rect.top + (p.y / 100) * rect.height
        const d = Math.hypot(x - cx, y - cy)
        if (d < 48 && d < best) {
          best = d
          nextHot = i
        }
      }
    }
    return { nextHot }
  }

  const startPress = (userId: string, e: React.PointerEvent) => {
    e.preventDefault()
    pressRef.current = { userId, x: e.clientX, y: e.clientY, dragging: false }
    setPressed(true)
  }

  useEffect(() => {
    if (!pressed) return
    const onMove = (e: PointerEvent) => {
      const p = pressRef.current
      if (!p) return
      if (!p.dragging && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 7) {
        p.dragging = true
      }
      if (p.dragging) {
        setDrag({ userId: p.userId, x: e.clientX, y: e.clientY })
        setHot(resolveTargets(e.clientX, e.clientY).nextHot)
      }
    }
    const onUp = (e: PointerEvent) => {
      const p = pressRef.current
      if (!p) return
      if (p.dragging) {
        const { nextHot } = resolveTargets(e.clientX, e.clientY)
        const from = spotViews.findIndex((sp) => sp.member?.userId === p.userId)
        if (nextHot !== null && from >= 0 && nextHot !== from) {
          // swap the two ROLE LABELS. Nobody joins or leaves by dragging.
          const target = spotViews[nextHot]
          assignSpot(activeTeam.id, p.userId, target.roleLabel)
          if (target.member) {
            assignSpot(activeTeam.id, target.member.userId, spotViews[from].roleLabel)
          }
        }
      } else {
        // a tap, not a drag: show who it is
        openProfile(p.userId)
      }
      pressRef.current = null
      setPressed(false)
      setDrag(null)
      setHot(null)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pressed, spotViews])

  const dragUser = drag ? userById(drag.userId) : undefined
  const hint =
    drag && hot !== null
      ? spots[hot]?.user
        ? spots[hot].user!.id === drag.userId
          ? null
          : `Swap roles with ${spots[hot].user!.name.split(' ')[0]}`
        : `Move to ${(POSITIONS[hot] ?? POSITIONS[POSITIONS.length - 1]).code}`
      : null

  return (
    <div className="arena-shell">
      <div ref={courtRef} className="court-zone">
        <CourtRing
          spots={spots}
          you={lead}
          youLabel={isOwner ? 'YOU' : lead.name.split(' ')[0].toUpperCase()}
          positions={domain.positions}
          youRole={{
            code: isOwner ? domain.you.code : 'LEAD',
            role: activeTeam.ownerRole ?? domain.you.role,
          }}
          // Moving people and removing them are the owner's. Both were wired
          // for everyone, so a member could drag their teammates (the server
          // refused) and saw a remove button on their own seat.
          onRemove={isOwner ? (id) => removeMember(activeTeam.id, id) : undefined}
          highlightNextOpen={false}
          hotIndex={hot}
          liftedUserId={drag?.userId ?? null}
          onGrabPlayer={isOwner ? startPress : undefined}
          onTapPlayer={openProfile}
        />
        {hint && <span className="dropzone-hint">{hint}</span>}

      </div>

      {/* What's outstanding, both directions, for the owner only: people you
          invited who haven't answered, and — on a public court — people
          asking to join, answered right here. Requests used to sit in a
          strip above the court, apart from the invites they mirror. */}
      {isOwner && (drag || awaiting.length > 0 || asking.length > 0 || isPublic) && (
        <div className="bench-tray attached">
          {drag ? (
            <p className="bench-tray-title">
              Move<span className="bench-tray-sub">Drop on a position to swap roles</span>
            </p>
          ) : (
            <>
              {isPublic && (
                <>
                  <p className="bench-tray-title">
                    Requests
                    <span className="bench-tray-sub">
                      {asking.length ? 'Waiting on you' : 'Nobody has asked to join yet'}
                    </span>
                  </p>
                  {asking.length > 0 && (
                    <div className="tray-row">
                      {asking.map(({ id, user, roleLabel }) => (
                        <div key={id} className="tray-chip asking">
                          <button
                            className="tray-chip-face"
                            onClick={() => openProfile(user.id)}
                            aria-label={`${user.name} wants to join. Open profile`}
                          >
                            <Avatar name={user.name} photoUrl={user.photoUrl} size={44} />
                            <span className="tray-chip-name">{user.name.split(' ')[0]}</span>
                            <span className="tray-chip-role">{roleLabel}</span>
                          </button>
                          <span className="tray-answer">
                            <button
                              className="yes"
                              onClick={() => answerRequest(id, true)}
                              aria-label={`Accept ${user.name}`}
                            >
                              ✓
                            </button>
                            <button
                              className="no"
                              onClick={() => answerRequest(id, false)}
                              aria-label={`Decline ${user.name}`}
                            >
                              ✕
                            </button>
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
              {awaiting.length > 0 && (
                <>
                  <p className="bench-tray-title">
                    Invited<span className="bench-tray-sub">Waiting on them</span>
                  </p>
                  <div className="tray-row">
                    {awaiting.map(({ user, roleLabel }) => (
                      <button
                        key={user.id}
                        className="tray-chip"
                        onClick={() => openProfile(user.id)}
                        aria-label={`${user.name}, invited as ${roleLabel}. Open profile`}
                      >
                        <Avatar name={user.name} photoUrl={user.photoUrl} size={44} />
                        <span className="tray-chip-name">{user.name.split(' ')[0]}</span>
                        <span className="tray-chip-role">{roleLabel}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}

      {drag && dragUser && (
        <div className="drag-chip" style={{ left: drag.x, top: drag.y }} aria-hidden="true">
          <Avatar name={dragUser.name} photoUrl={dragUser.photoUrl} size={56} />
        </div>
      )}
    </div>
  )
}
