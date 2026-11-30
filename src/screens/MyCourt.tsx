import { useEffect, useState } from 'react'
import { Avatar, avatarHueFor } from '../components/Avatar'
import { PersonAvatar } from '../components/PersonAvatar'
import { CourtManager } from '../components/CourtManager'
import { NewProjectModal } from '../components/NewProjectModal'
import { XIcon } from '../components/Icons'
import { ME_ID } from '../data/seed'
import { useStore } from '../state/store'
import type { Team, User } from '../types'

/**
 * Court notices you've closed, as `<teamId>:<kind>`. Per device, like the
 * profile nudge (`teamup.profilePrompt.dismissed`): it is a hint, not a
 * setting, so it isn't worth a column. Keyed by kind as well as team so a
 * second kind of notice can be added without inheriting this one's dismissal.
 */
const NOTICE_KEY = 'teamup.courtNotice.dismissed'
const readDismissed = (): string[] => {
  try {
    const v = JSON.parse(window.localStorage.getItem(NOTICE_KEY) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

/**
 * Outbound side of the handshake: teams I asked to join and where each ask
 * stands. Lives on MyCourt so the whole team picture is one screen.
 */
function MyAsks() {
  const { state, userById, teamById, withdrawRequest } = useStore()
  // An accepted ask is finished business: you're on the team, and it's in
  // the team switcher. It used to stay here as "you're on" indefinitely.
  const mine = state.requests.filter(
    (r) => r.userId === 'me' && r.direction === 'request' && (r.status === 'pending' || r.status === 'declined'),
  )
  if (mine.length === 0) return null
  return (
    <section aria-label="Teams you asked to join">
      <h2 className="section-h">Teams you asked to join</h2>
      <div className="my-asks">
        {mine.map((r) => {
          const team = teamById(r.teamId)
          if (!team) return null
          const owner = userById(team.ownerId)
          const first = owner?.name.split(' ')[0]
          return (
            <div key={r.id} className={`my-ask ${r.status}`}>
              {owner && <PersonAvatar user={owner} size={38} />}
              <span className="my-ask-text">
                <strong>{team.name}</strong>
                <em>
                  {r.status === 'pending' && `asked as ${r.roleLabel} · waiting on ${first}`}
                  {r.status === 'declined' &&
                    (r.exhausted
                      ? 'declined · no more requests for this team'
                      : `declined · ${Math.max(0, 3 - r.attempts)} request${
                          3 - r.attempts === 1 ? '' : 's'
                        } left`)}
                </em>
              </span>
              {r.status === 'pending' && !/^jr_\d+$/.test(r.id) && (
                <button className="btn ghost small" onClick={() => withdrawRequest(r.id)}>
                  Withdraw
                </button>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

/**
 * MyCourt: the formal side of the app. A court is the committed artifact —
 * created deliberately, joined only by an accepted request or invite. You
 * can't drag a stranger onto it; recruiting happens through the handshake.
 */
export function MyCourt({
  goFind,
  goChat,
}: {
  goFind: () => void
  /** open the Chat tab, optionally straight into one conversation */
  goChat: (threadId?: string) => void
}) {
  const store = useStore()
  const {
    state,
    userById,
    setActiveTeam,
    openCourtFlow,
    rosterOf,
    myTeams,
    activeSpots,
    matches,
    createGroup,
    addToGroup,
  } = store
  const [openingChat, setOpeningChat] = useState(false)
  const matchThread = (userId: string) => matches.find((m) => m.userId === userId)?.id
  const [editing, setEditing] = useState(false)
  const [dismissed, setDismissed] = useState(readDismissed)
  const dismiss = (key: string) => {
    const next = [...dismissed, key].slice(-50)
    setDismissed(next)
    try {
      window.localStorage.setItem(NOTICE_KEY, JSON.stringify(next))
    } catch {
      /* private mode: it stays closed until reload, which is fine for a hint */
    }
  }

  const activeTeam = store.activeTeam

  // first-timers have no court: the creation experience is the screen
  if (!activeTeam) {
    return (
      <div className="screen mycourt">
        <header className="screen-head">
          <h1>MyCourt</h1>
          <p className="subtitle">You don’t have a court yet.</p>
        </header>
        <div className="build-cta">
          <p className="build-cta-line">
            Every team starts with a court. You don’t need one to browse people or ask to join
            someone else’s.
          </p>
          <button className="btn primary" onClick={() => openCourtFlow()}>
            Build your court
          </button>
        </div>
        <MyAsks />
      </div>
    )
  }

  const roster = rosterOf(activeTeam.id)
  const assignedEvent = activeTeam.eventId
    ? state.events.find((e) => e.id === activeTeam.eventId)
    : undefined
  const confirmed = roster.filter((m) => m.status === 'confirmed')
  const isOwner = activeTeam.ownerId === 'me'
  /**
   * Everyone on the team except you, owner first. The roster rows never
   * include the owner, so a member used to see themselves here and not the
   * person who runs the team.
   */
  const owner = isOwner ? undefined : userById(activeTeam.ownerId)
  /**
   * The team's group chat. Teams have no thread of their own, so this is an
   * ordinary group chat named after the team: found if one exists (same
   * name, nobody in it who isn't on the team), topped up with anyone who has
   * joined since, and created the first time. Any member can do all three —
   * teammates are connections, which is the API's rule for groups.
   */
  const openTeamChat = async () => {
    const people = teammates.map((t) => t.user.id)
    const existing = state.groups.find(
      (g) => g.name === activeTeam.name && g.memberIds.every((id) => people.includes(id)),
    )
    if (existing) {
      const missing = people.filter((id) => !existing.memberIds.includes(id))
      if (missing.length) addToGroup(existing.id, missing)
      goChat(existing.id)
      return
    }
    setOpeningChat(true)
    const id = await createGroup(activeTeam.name, people, avatarHueFor(activeTeam.name))
    setOpeningChat(false)
    if (id) goChat(id)
  }
  const teammates = [
    ...(owner ? [{ user: owner, role: activeTeam.ownerRole ?? 'Team lead' }] : []),
    ...confirmed
      .filter((m) => m.userId !== 'me')
      .map((m) => ({ user: userById(m.userId), role: m.roleLabel }))
      .filter((x): x is { user: NonNullable<typeof x.user>; role: string } => !!x.user),
  ]

  return (
    <div className="screen mycourt">
      <header className="screen-head row">
        <div>
          <h1>MyCourt</h1>
          <p className="subtitle">
            {activeTeam.name}
            {assignedEvent && <span className="tag-pill" style={{ marginLeft: 8 }}>{assignedEvent.name}</span>}
            {activeTeam.classCode && (
              <span className="tag-pill" style={{ marginLeft: 8 }}>{activeTeam.classCode}</span>
            )}
            {activeTeam.visibility === 'invite' && (
              <span className="tag-pill" style={{ marginLeft: 8 }}>
                Invite only
              </span>
            )}
          </p>
        </div>
        <div className="court-head-actions">
          {myTeams.length > 1 && (
            <select
              className="project-select"
              value={activeTeam.id}
              aria-label="Switch team"
              onChange={(e) => setActiveTeam(e.target.value)}
            >
              {myTeams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
          {isOwner && (
            <button className="btn ghost small" onClick={() => setEditing(true)}>
              Edit
            </button>
          )}
          <button className="btn ghost small" onClick={() => openCourtFlow()}>
            + New team
          </button>
        </div>
      </header>

      {/* Only a private court needs a note. A public one used to get "not
          listed" whenever it had no event or class, because browse was per
          event; Find's Courts tab lists every public court with a seat. */}
      {isOwner &&
        activeTeam.visibility === 'invite' &&
        !dismissed.includes(`${activeTeam.id}:invite`) && (
          <div className="notice closable">
            <p>
              Private court. Only people you invite can join.{' '}
              <button className="gate-link" onClick={() => setEditing(true)}>
                Change
              </button>
            </p>
            <button
              className="notice-close"
              onClick={() => dismiss(`${activeTeam.id}:invite`)}
              aria-label="Dismiss"
            >
              <XIcon size={12} />
            </button>
          </div>
        )}

      <div className="scoreboard" role="status">
        <span className="scoreboard-cell">
          <span className="scoreboard-num">
            {roster.length}/{activeTeam.size - 1}
          </span>
          <span className="scoreboard-label">Spots</span>
        </span>
        <span className="scoreboard-divider" />
        <span className="scoreboard-cell">
          <span className="scoreboard-num gold">{confirmed.length}</span>
          <span className="scoreboard-label">Confirmed</span>
        </span>
        {activeTeam.roles.length > 0 && (
          <>
            <span className="scoreboard-divider" />
            <span className="scoreboard-cell wide">
              <span className="scoreboard-roles">{activeTeam.roles.join(' · ')}</span>
              <span className="scoreboard-label">Roles</span>
            </span>
          </>
        )}
      </div>

      <CourtManager />

      <MyAsks />

      {activeSpots.every((s) => !s.member) && (
        <div className="empty on-court">
          <p>No one on your court yet</p>
          <p className="empty-sub">
            Match with people in Find, talk it through, then invite them. Nobody joins by accident.
          </p>
          <button className="btn primary" onClick={goFind}>
            Find people
          </button>
        </div>
      )}

      {teammates.length > 0 && (
        <section className="match-list" aria-labelledby="roster-h">
          <div className="roster-head">
            <h2 id="roster-h" className="section-h">
              On this team
            </h2>
            <button className="btn primary small" onClick={openTeamChat} disabled={openingChat}>
              {openingChat ? 'Opening…' : 'Team chat'}
            </button>
          </div>
          <ul>
            {teammates.map(({ user: u, role }) => {
              return (
                <li key={u.id} className="match-item">
                  <PersonAvatar user={u} size={40} />
                  <div>
                    <strong>{u.name}</strong>
                    <span className="strength">{role}</span>
                  </div>
                  {/* their 1:1 thread if you've matched; teammates who never
                      matched only share the team chat */}
                  {matchThread(u.id) && (
                    <button className="btn ghost small" onClick={() => goChat(matchThread(u.id))}>
                      Message
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}

      <CourtExit key={activeTeam.id} team={activeTeam} isOwner={isOwner} />

      {editing && <NewProjectModal editProject={activeTeam} onClose={() => setEditing(false)} />}
    </div>
  )
}

/**
 * The way off a team. A member leaves; an owner can't just leave, because a
 * team has exactly one owner, so they hand it to someone on it or disband it.
 *
 * The server always allowed all three; nothing on screen did, while the
 * accept-an-invite warning told people to "disband it in MyCourt". Each is
 * one tap to arm and a second to confirm, and each says who will be told:
 * the server writes a notice for them in the same transaction (notice_log).
 */
function CourtExit({ team, isOwner }: { team: Team; isOwner: boolean }) {
  const { leaveTeam, disbandTeam, transferOwnership, rosterOf, userById } = useStore()
  const [arming, setArming] = useState<null | 'leave' | 'disband' | 'handover'>(null)
  // The confirm opens at the very bottom of the page, under the floating tab
  // bar on a phone: bring it up to where its buttons can be reached.
  useEffect(() => {
    if (arming) document.querySelector('.court-exit')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [arming])
  const [heir, setHeir] = useState('')
  const others = rosterOf(team.id)
    .filter((m) => m.status === 'confirmed' && m.userId !== ME_ID)
    .map((m) => userById(m.userId))
    .filter((u): u is User => !!u)
  const owner = userById(team.ownerId)
  const first = (u?: User) => u?.name.split(' ')[0] ?? 'They'
  const heirUser = others.find((u) => u.id === heir)

  if (arming === 'leave') {
    return (
      <div className="confirm-inline court-exit" role="alertdialog" aria-label={`Confirm leaving ${team.name}`}>
        <span>
          Leave <strong>{team.name}</strong>? {first(owner)} will be told, and you&apos;d need a new
          invite or request to get back on.
        </span>
        <button className="btn ghost small" onClick={() => setArming(null)}>
          Cancel
        </button>
        <button className="btn primary small danger" onClick={() => leaveTeam(team.id)}>
          Leave team
        </button>
      </div>
    )
  }
  if (arming === 'disband') {
    return (
      <div className="confirm-inline court-exit" role="alertdialog" aria-label={`Confirm disbanding ${team.name}`}>
        <span>
          Disband <strong>{team.name}</strong>?{' '}
          {others.length > 0
            ? `${others.map(first).join(', ')} will be told, and the team is gone for everyone. This can’t be undone.`
            : 'Nobody else is on it. This can’t be undone.'}
        </span>
        <button className="btn ghost small" onClick={() => setArming(null)}>
          Cancel
        </button>
        <button className="btn primary small danger" onClick={() => disbandTeam(team.id)}>
          Disband
        </button>
      </div>
    )
  }
  if (arming === 'handover') {
    // pick a face, then confirm. One teammate is picked for you.
    const pick = heirUser ?? (others.length === 1 ? others[0] : undefined)
    return (
      <div className="handover court-exit" role="dialog" aria-label={`Hand over ${team.name}`}>
        <p className="handover-title">New owner</p>
        <div className="handover-people" role="radiogroup" aria-label="New owner">
          {others.map((u) => (
            <button
              key={u.id}
              role="radio"
              aria-checked={pick?.id === u.id}
              className={`handover-person ${pick?.id === u.id ? 'on' : ''}`}
              onClick={() => setHeir(u.id)}
            >
              <Avatar name={u.name} photoUrl={u.photoUrl} size={32} />
              <span>{u.name}</span>
            </button>
          ))}
        </div>
        <div className="handover-actions">
          <button className="btn ghost small" onClick={() => setArming(null)}>
            Cancel
          </button>
          <button
            className="btn primary small"
            disabled={!pick}
            onClick={() => {
              if (pick) transferOwnership(team.id, pick.id)
              setArming(null)
            }}
          >
            Hand over
          </button>
        </div>
      </div>
    )
  }
  return (
    <div className="court-exit-row">
      {isOwner ? (
        <>
          {others.length > 0 && (
            <button className="btn ghost small" onClick={() => setArming('handover')}>
              Hand over team
            </button>
          )}
          <button className="btn ghost small danger-text" onClick={() => setArming('disband')}>
            Disband team
          </button>
        </>
      ) : (
        <button className="btn ghost small danger-text" onClick={() => setArming('leave')}>
          Leave team
        </button>
      )}
    </div>
  )
}
