import { useState } from 'react'
import { Avatar } from '../components/Avatar'
import { CourtManager } from '../components/CourtManager'
import { NewProjectModal } from '../components/NewProjectModal'
import { XIcon } from '../components/Icons'
import { useStore } from '../state/store'

/**
 * Court notices you've closed, as `<teamId>:<kind>`. Per device, like the
 * profile nudge (`teamup.profilePrompt.dismissed`): it is a hint, not a
 * setting, so it isn't worth a column. Keyed by kind as well as team so
 * closing "not listed" doesn't also swallow "invite only" later.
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
function MyAsks({ goChat }: { goChat: () => void }) {
  const { state, userById, teamById } = useStore()
  const mine = state.requests.filter((r) => r.userId === 'me' && r.direction === 'request')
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
              {owner && <Avatar name={owner.name} photoUrl={owner.photoUrl} size={38} />}
              <span className="my-ask-text">
                <strong>{team.name}</strong>
                <em>
                  {r.status === 'pending' && `asked as ${r.roleLabel} · waiting on ${first}`}
                  {r.status === 'accepted' && `you're on as ${r.roleLabel} · ${first} said yes`}
                  {r.status === 'declined' &&
                    (r.exhausted
                      ? 'declined · no more requests for this team'
                      : `declined · ${Math.max(0, 3 - r.attempts)} request${
                          3 - r.attempts === 1 ? '' : 's'
                        } left`)}
                </em>
              </span>
              {r.status === 'accepted' && (
                <button className="btn primary small" onClick={goChat}>
                  Chat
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
export function MyCourt({ goFind, goChat }: { goFind: () => void; goChat: () => void }) {
  const store = useStore()
  const {
    state,
    userById,
    setActiveTeam,
    openCourtFlow,
    incomingRequests,
    answerRequest,
    rosterOf,
    myTeams,
    activeSpots,
  } = store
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
        <MyAsks goChat={goChat} />
      </div>
    )
  }

  const roster = rosterOf(activeTeam.id)
  const assignedEvent = activeTeam.eventId
    ? state.events.find((e) => e.id === activeTeam.eventId)
    : undefined
  /**
   * A team with no event and no class only ever appears on its owner's
   * MyCourt — browse lists teams BY event or class. Say so rather than
   * leaving it quietly invisible.
   */
  const unassigned = !activeTeam.eventId && !activeTeam.classCode
  const confirmed = roster.filter((m) => m.status === 'confirmed')
  const requests = incomingRequests(activeTeam.id)
  const isOwner = activeTeam.ownerId === 'me'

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

      {isOwner && unassigned && !dismissed.includes(`${activeTeam.id}:unlisted`) && (
        <div className="notice closable">
          <p>
            Not listed yet. Add a class or event so people can find this team.{' '}
            <button className="gate-link" onClick={() => setEditing(true)}>
              Add one
            </button>
          </p>
          <button
            className="notice-close"
            onClick={() => dismiss(`${activeTeam.id}:unlisted`)}
            aria-label="Dismiss"
          >
            <XIcon size={12} />
          </button>
        </div>
      )}
      {isOwner &&
        !unassigned &&
        activeTeam.visibility === 'invite' &&
        !dismissed.includes(`${activeTeam.id}:invite`) && (
          <div className="notice closable">
            <p>
              Invite only. This team stays off the browse list.{' '}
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

      {/* Inbound asks. Only the owner can answer them, and accepting is what
          puts someone on the roster — nothing else does. */}
      {isOwner && requests.length > 0 && (
        <section className="join-requests" aria-label="Requests to join">
          {requests.map((req) => {
            const u = userById(req.userId)
            if (!u) return null
            return (
              <div key={req.id} className="join-request">
                <Avatar name={u.name} photoUrl={u.photoUrl} size={38} />
                <span className="join-request-text">
                  <strong>{u.name}</strong> asked to join as {req.roleLabel}
                </span>
                <button
                  className="btn primary small"
                  onClick={() => answerRequest(req.id, true)}
                >
                  Accept
                </button>
                <button className="btn ghost small" onClick={() => answerRequest(req.id, false)}>
                  Decline
                </button>
              </div>
            )
          })}
        </section>
      )}

      <CourtManager />

      <MyAsks goChat={goChat} />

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

      {confirmed.length > 0 && (
        <section className="match-list" aria-labelledby="roster-h">
          <h2 id="roster-h" className="section-h">
            On this team
          </h2>
          <ul>
            {confirmed.map((m) => {
              const u = userById(m.userId)
              if (!u) return null
              return (
                <li key={m.userId} className="match-item">
                  <Avatar name={u.name} photoUrl={u.photoUrl} size={40} />
                  <div>
                    <strong>{u.name}</strong>
                    <span className="strength">{m.roleLabel}</span>
                  </div>
                  <button className="btn primary small" onClick={goChat}>
                    Chat
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {editing && <NewProjectModal editProject={activeTeam} onClose={() => setEditing(false)} />}
    </div>
  )
}
