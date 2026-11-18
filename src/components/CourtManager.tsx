import { useEffect, useRef, useState } from 'react'
import { scoreCandidate, type Scored } from '../logic/matching'
import { useStore } from '../state/store'
import type { User } from '../types'
import { Avatar } from './Avatar'
import { domainFor } from '../data/domains'
import { CourtRing, type SpotView } from './CourtRing'
import { ProfileSheet } from './ProfileSheet'
import { XIcon, ZapIcon } from './Icons'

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
  const { state, userById, interestedInYou, deprioritized, assignSpot, removeMember } = store
  // callers mount this only once a team exists (the creation flow owns the
  // no-team state), so assert it here
  const activeTeam = store.activeTeam!
  const spotViews = store.activeSpots
  const [drag, setDrag] = useState<DragState | null>(null)
  /** an invitee's profile, opened from the tray — where an invite is withdrawn */
  const [profileOf, setProfileOf] = useState<User | null>(null)
  const [hot, setHot] = useState<number | null>(null)
  const [openNodeId, setOpenNodeId] = useState<string | null>(null)
  const [pressed, setPressed] = useState(false)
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
      rating: user ? scoreFor(user).percent : undefined,
    }
  })

  /** everyone actually on the roster — the only people this board can move */
  const roster: User[] = spotViews
    .map((sp) => (sp.member ? userById(sp.member.userId) : undefined))
    .filter((u): u is User => !!u)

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

  const connectionsOf = (u: User): User[] => {
    const classes = new Set(u.classes.filter((c) => c.visible).map((c) => c.code))
    return roster.filter(
      (o) =>
        o.id !== u.id &&
        (o.classes.some((c) => c.visible && classes.has(c.code)) ||
          o.interestedEventIds.some((e) => u.interestedEventIds.includes(e))),
    )
  }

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
        setOpenNodeId(null)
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
        setOpenNodeId((cur) => (cur === p.userId ? null : p.userId))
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

  const openNode = openNodeId ? roster.find((u) => u.id === openNodeId) : undefined
  const openNodeConnections = openNode ? connectionsOf(openNode) : []
  const openNodeSpot = openNode
    ? spotViews.find((sp) => sp.member?.userId === openNode.id)
    : undefined

  return (
    <div className="arena-shell">
      <div ref={courtRef} className="court-zone">
        <CourtRing
          spots={spots}
          you={state.me}
          positions={domain.positions}
          youRole={{
            code: domain.you.code,
            role: activeTeam.ownerRole ?? domain.you.role,
          }}
          onRemove={(id) => {
            removeMember(activeTeam.id, id)
            if (openNodeId === id) setOpenNodeId(null)
          }}
          highlightNextOpen={false}
          hotIndex={hot}
          liftedUserId={drag?.userId ?? null}
          activeUserId={openNodeId}
          pulseUserIds={openNodeConnections.map((u) => u.id)}
          onGrabPlayer={startPress}
        />
        {hint && <span className="dropzone-hint">{hint}</span>}

        {openNode && openNodeSpot && (
          <NodeCard
            user={openNode}
            scored={scoreFor(openNode)}
            position={POSITIONS[openNodeSpot.index] ?? domain.you}
            spotRole={openNodeSpot.roleLabel}
            confirmed={openNodeSpot.member?.status === 'confirmed'}
            connections={openNodeConnections}
            onJump={(id) => setOpenNodeId(id)}
            onRemove={() => {
              removeMember(activeTeam.id, openNode.id)
              setOpenNodeId(null)
            }}
            onClose={() => setOpenNodeId(null)}
          />
        )}
      </div>

      {/* Replaces the bench tray. Not a shortlist — just what's outstanding. */}
      {/* Only when there is something to show. Empty, it was a permanent
          dark panel under the court explaining an absence. */}
      {(awaiting.length > 0 || drag) && (
        <div className="bench-tray attached">
          <p className="bench-tray-title">
            {awaiting.length > 0 ? 'Invited' : 'Move'}
            <span className="bench-tray-sub">
              {drag ? 'Drop on a position to swap roles' : 'Waiting on an answer'}
            </span>
          </p>
          {awaiting.length > 0 && (
            <div className="tray-row">
              {awaiting.map(({ user, roleLabel }) => (
                <button
                  key={user.id}
                  className="tray-chip"
                  onClick={() => setProfileOf(user)}
                  aria-label={`${user.name}, invited as ${roleLabel}. Open profile`}
                >
                  <Avatar name={user.name} photoUrl={user.photoUrl} size={44} />
                  <span className="tray-chip-name">{user.name.split(' ')[0]}</span>
                  <span className="tray-chip-role">{roleLabel}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {profileOf && (
        <ProfileSheet
          scored={scoreFor(profileOf)}
          onInterested={() => {}}
          onClose={() => setProfileOf(null)}
        />
      )}

      {drag && dragUser && (
        <div className="drag-chip" style={{ left: drag.x, top: drag.y }} aria-hidden="true">
          <Avatar name={dragUser.name} photoUrl={dragUser.photoUrl} size={56} />
        </div>
      )}
    </div>
  )
}

/** Orbital-timeline style node card: status, fit energy bar, connections. */
function NodeCard({
  user,
  scored,
  position,
  spotRole,
  confirmed,
  connections,
  onJump,
  onRemove,
  onClose,
}: {
  user: User
  scored: Scored
  position: { code: string; role: string } | null
  spotRole?: string | null
  /** both sides agreed. Pending means they haven't answered the invite yet. */
  confirmed: boolean
  connections: User[]
  onJump: (id: string) => void
  onRemove: () => void
  onClose: () => void
}) {
  return (
    <div className="node-card" role="dialog" aria-label={`${user.name} details`}>
      <span className="node-card-stem" aria-hidden="true" />
      <div className="node-card-head">
        <Avatar name={user.name} photoUrl={user.photoUrl} size={34} />
        <div className="node-card-title">
          <strong>{user.name}</strong>
          <span>{position ? `${position.code} · ${spotRole ?? position.role}` : 'Teammate'}</span>
        </div>
        <span className={`node-status ${confirmed ? 'matched' : 'waiting'}`}>
          {confirmed ? 'ON TEAM' : 'INVITED'}
        </span>
        <button className="node-close" onClick={onClose} aria-label="Close details">
          <XIcon size={11} />
        </button>
      </div>

      <div className="node-energy">
        <span className="node-energy-label">
          <ZapIcon size={11} /> Fit energy
        </span>
        <span className="node-energy-num">{scored.percent}%</span>
      </div>
      <div className="node-energy-bar">
        <span style={{ width: `${scored.percent}%` }} />
      </div>
      <p className="node-why">{scored.why}</p>

      {connections.length > 0 && (
        <div className="node-connections">
          <span className="node-conn-label">Connected</span>
          <div className="node-conn-row">
            {connections.map((c) => (
              <button key={c.id} className="node-conn-chip" onClick={() => onJump(c.id)}>
                {c.name.split(' ')[0]} <ChevronMini />
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="node-actions">
        <button className="btn ghost small danger" onClick={onRemove}>
          Remove from team
        </button>
      </div>
    </div>
  )
}

function ChevronMini() {
  return (
    <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m9 5 7 7-7 7" />
    </svg>
  )
}
