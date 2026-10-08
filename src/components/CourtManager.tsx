import { useEffect, useRef, useState } from 'react'
import { scoreCandidate, type Scored } from '../logic/matching'
import { useStore } from '../state/store'
import type { User } from '../types'
import { Avatar } from './Avatar'
import { domainFor } from '../data/domains'
import { CourtRing, type SpotView } from './CourtRing'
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
export function CourtManager({ candidate }: { candidate?: User }) {
  const store = useStore()
  const { state, matches, userById, draft, placeAt, remove, requestDrafts } = store
  // callers only mount the manager once a court exists (creation flow owns
  // the no-court state), so assert the actives here
  const activeProject = store.activeProject!
  const activeCourt = store.activeCourt!
  const [drag, setDrag] = useState<DragState | null>(null)
  const [hot, setHot] = useState<number | null>(null)
  const [overTray, setOverTray] = useState(false)
  const [openNodeId, setOpenNodeId] = useState<string | null>(null)
  const [pressed, setPressed] = useState(false)
  const courtRef = useRef<HTMLDivElement>(null)
  const trayRef = useRef<HTMLDivElement>(null)
  const pressRef = useRef<Press | null>(null)
  const domain = domainFor(activeProject.type)
  const POSITIONS = domain.positions

  const matchedIds = new Set(
    matches.filter((m) => m.projectId === activeProject.id).map((m) => m.userId),
  )
  const placed = activeCourt.spots
    .map((s) => s.occupantId)
    .filter((id): id is string => !!id)
    .map((id) => userById(id))
    .filter((u): u is User => !!u)
  const scoreFor = (u: User): Scored =>
    scoreCandidate(u, {
      viewer: state.me,
      project: activeProject,
      teammates: placed.filter((p) => p.id !== u.id),
      incomingDrafts: requestDrafts,
      events: state.events,
    })
  const spots: SpotView[] = activeCourt.spots.map((s) => {
    const user = s.occupantId ? userById(s.occupantId) ?? null : null
    return {
      user,
      matched: s.status === 'confirmed',
      pending: s.status === 'pending',
      roleLabel: s.roleLabel,
      rating: user ? scoreFor(user).percent : undefined,
    }
  })

  // the bench is a RANKED backup list — ordered by current fit, best first
  const benchUsers = activeCourt.bench
    .map((id) => userById(id))
    .filter((u): u is User => !!u)
    .sort((a, b) => scoreFor(b).percent - scoreFor(a).percent)
  const candidateUnplaced =
    !!candidate &&
    !activeCourt.spots.some((s) => s.occupantId === candidate.id) &&
    !activeCourt.bench.includes(candidate.id)
  const tray: { user: User; isNew: boolean }[] = [
    ...(candidate && candidateUnplaced ? [{ user: candidate, isNew: true }] : []),
    ...benchUsers.map((u) => ({ user: u, isNew: false })),
  ]

  // everyone currently in the roster picture (for node-card connections)
  const roster: User[] = [...placed, ...benchUsers, ...(candidate && candidateUnplaced ? [candidate] : [])]
  const connectionsOf = (u: User): User[] => {
    const classes = new Set(u.classes.filter((c) => c.visible).map((c) => c.code))
    return roster.filter(
      (o) =>
        o.id !== u.id &&
        (o.classes.some((c) => c.visible && classes.has(c.code)) ||
          o.interestedEventIds.some((e) => u.interestedEventIds.includes(e))),
    )
  }

  // Hit-test the pointer against pad centers (in floor space) + the tray
  const resolveTargets = (x: number, y: number) => {
    let nextHot: number | null = null
    let onFloor = false
    const rect = courtRef.current?.querySelector('.court-flat')?.getBoundingClientRect()
    if (rect && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
      onFloor = true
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
    const tr = trayRef.current?.getBoundingClientRect()
    const onTray = !!tr && x >= tr.left && x <= tr.right && y >= tr.top && y <= tr.bottom
    return { nextHot, onTray, onFloor }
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
        const { nextHot, onTray } = resolveTargets(e.clientX, e.clientY)
        setHot(nextHot)
        setOverTray(onTray)
      }
    }
    const onUp = (e: PointerEvent) => {
      const p = pressRef.current
      if (!p) return
      if (p.dragging) {
        const { nextHot, onTray, onFloor } = resolveTargets(e.clientX, e.clientY)
        const nextOpen = activeCourt.spots.findIndex((s) => !s.occupantId)
        if (nextHot !== null) placeAt(p.userId, nextHot)
        else if (
          onFloor &&
          nextOpen >= 0 &&
          !activeCourt.spots.some((s) => s.occupantId === p.userId)
        )
          placeAt(p.userId, nextOpen) // loose drop on the floor → next open spot
        else if (onTray && !activeCourt.bench.includes(p.userId)) draft(p.userId, 'bench')
      } else {
        setOpenNodeId((cur) => (cur === p.userId ? null : p.userId)) // a tap — toggle the node card
      }
      pressRef.current = null
      setPressed(false)
      setDrag(null)
      setHot(null)
      setOverTray(false)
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
  }, [pressed, activeCourt])

  const dragUser = drag ? userById(drag.userId) : undefined
  const dragFromCourt = drag ? activeCourt.spots.some((s) => s.occupantId === drag.userId) : false
  const hint =
    drag && hot !== null
      ? spots[hot].user
        ? spots[hot].user!.id === drag.userId
          ? null
          : `Swap with ${spots[hot].user!.name.split(' ')[0]}`
        : `Sub in at ${(POSITIONS[hot] ?? POSITIONS[POSITIONS.length - 1]).code}`
      : drag && overTray && dragFromCourt
        ? 'Sub out to the bench'
        : null

  const openNode = openNodeId ? roster.find((u) => u.id === openNodeId) : undefined
  const openNodeConnections = openNode ? connectionsOf(openNode) : []

  // Pass 3: when a starter spot is open and backups are waiting, suggest
  // promoting the top-ranked backup
  const openSpotIdx = activeCourt.spots.findIndex((s) => !s.occupantId)
  const topBackup = benchUsers[0]
  const suggestPromote = openSpotIdx >= 0 && !!topBackup && !drag && !openNode

  return (
    <div className="arena-shell">
      <div ref={courtRef} className="court-zone">
        <CourtRing
          spots={spots}
          you={state.me}
          positions={domain.positions}
          youRole={{
            code: domain.you.code,
            role: activeProject.ownerRole ?? domain.you.role,
          }}
          onRemove={(id) => {
            remove(id)
            if (openNodeId === id) setOpenNodeId(null)
          }}
          highlightNextOpen={!!drag && hot === null}
          hotIndex={hot}
          liftedUserId={drag?.userId ?? null}
          activeUserId={openNodeId}
          pulseUserIds={openNodeConnections.map((u) => u.id)}
          onGrabPlayer={startPress}
        />
        {hint && <span className="dropzone-hint">{hint}</span>}

        {openNode && (
          <NodeCard
            user={openNode}
            scored={scoreFor(openNode)}
            position={
              activeCourt.spots.some((s) => s.occupantId === openNode.id)
                ? POSITIONS[activeCourt.spots.findIndex((s) => s.occupantId === openNode.id)] ??
                  domain.you
                : null
            }
            matched={matchedIds.has(openNode.id)}
            spotRole={
              activeCourt.spots.find((s) => s.occupantId === openNode.id)?.roleLabel ?? null
            }
            onBench={activeCourt.bench.includes(openNode.id)}
            courtFull={activeCourt.spots.every((s) => !!s.occupantId)}
            connections={openNodeConnections}
            onJump={(id) => setOpenNodeId(id)}
            onSubIn={() => {
              const open = activeCourt.spots.findIndex((s) => !s.occupantId)
              if (open >= 0) placeAt(openNode.id, open)
            }}
            onSubOut={() => draft(openNode.id, 'bench')}
            onRemove={() => {
              remove(openNode.id)
              setOpenNodeId(null)
            }}
            onClose={() => setOpenNodeId(null)}
          />
        )}
      </div>

      <div ref={trayRef} className={`bench-tray attached ${overTray && drag ? 'armed' : ''}`}>
        {suggestPromote && (
          <div className="promote-banner">
            <span>
              <strong>{(POSITIONS[openSpotIdx] ?? POSITIONS[POSITIONS.length - 1]).code}</strong> is
              open. Promote your top backup?
            </span>
            <button
              className="btn primary small"
              onClick={() => placeAt(topBackup.id, openSpotIdx)}
            >
              Promote {topBackup.name.split(' ')[0]}
            </button>
          </div>
        )}
        <p className="bench-tray-title">
          Bench
          <span className="bench-tray-sub">
            {drag ? 'drop here to bench them' : 'Your backups, in order. Drag or tap one to move it up.'}
          </span>
        </p>
        {tray.length === 0 ? (
          <p className="bench-tray-empty">No backups yet. People you bench wait here.</p>
        ) : (
          <div className="tray-row">
            {tray.map(({ user, isNew }, trayIdx) => (
              <div
                key={user.id}
                className={`tray-chip ${isNew ? 'new' : ''} ${drag?.userId === user.id ? 'lifted' : ''} ${openNodeId === user.id ? 'node-active' : ''} ${openNodeConnections.some((c) => c.id === user.id) ? 'node-related' : ''}`}
                onPointerDown={(e) => startPress(user.id, e)}
                role="button"
                tabIndex={0}
                aria-label={`${user.name}: drag onto a court position, or press Enter to sub in`}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return
                  e.preventDefault()
                  const open = activeCourt.spots.findIndex((s) => !s.occupantId)
                  if (open >= 0) placeAt(user.id, open)
                }}
              >
                <Avatar name={user.name} photoUrl={user.photoUrl} size={44} />
                <span className="tray-chip-name">{user.name.split(' ')[0]}</span>
                <span className="tray-chip-rating">{scoreFor(user).percent}</span>
                {isNew ? (
                  <span className="tray-chip-tag">NEW</span>
                ) : (
                  <span className="tray-chip-rank">#{trayIdx + (candidate && candidateUnplaced ? 0 : 1)}</span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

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
  matched,
  onBench,
  courtFull,
  connections,
  onJump,
  onSubIn,
  onSubOut,
  onRemove,
  onClose,
}: {
  user: User
  scored: Scored
  position: { code: string; role: string } | null
  spotRole?: string | null
  matched: boolean
  onBench: boolean
  courtFull: boolean
  connections: User[]
  onJump: (id: string) => void
  onSubIn: () => void
  onSubOut: () => void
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
          <span>{position ? `${position.code} · ${spotRole ?? position.role}` : onBench ? 'Backup' : 'Prospect'}</span>
        </div>
        <span className={`node-status ${matched ? 'matched' : onBench ? 'bench' : 'waiting'}`}>
          {matched ? 'ON TEAM' : onBench ? 'BACKUP' : 'INVITED'}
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
        {onBench && (
          <button className="btn primary small" disabled={courtFull} onClick={onSubIn}>
            Promote to starter
          </button>
        )}
        {position && (
          <button className="btn ghost small" onClick={onSubOut}>
            Send to bench
          </button>
        )}
        <button className="btn ghost small danger" onClick={onRemove}>
          Remove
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
