import { useState } from 'react'
import { Avatar } from '../components/Avatar'
import { CourtManager } from '../components/CourtManager'
import { NewProjectModal } from '../components/NewProjectModal'
import { useStore } from '../state/store'

/** Outbound side of the handshake: teams I asked to join, and where each
 * ask stands. Lives on MyCourt so the whole team picture is one screen. */
function MyAsks({ goChat }: { goChat: () => void }) {
  const { state, userById, dismissJoin } = useStore()
  if (state.joinRequests.length === 0) return null
  return (
    <section aria-label="Teams you asked to join">
      <h2 className="section-h">Teams you asked to join</h2>
      <div className="my-asks">
        {state.joinRequests.map((r) => {
          const team = state.openTeams.find((t) => t.id === r.teamId)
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
                  {r.status === 'declined' && 'they went with someone else this time'}
                </em>
              </span>
              {r.status === 'accepted' && (
                <button className="btn primary small" onClick={goChat}>
                  Chat
                </button>
              )}
              {r.status === 'declined' && (
                <button className="btn ghost small" onClick={() => dismissJoin(team.id)}>
                  Dismiss
                </button>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function MyCourt({ goFind, goChat }: { goFind: () => void; goChat: () => void }) {
  const store = useStore()
  const { state, matches, userById, setActiveProject, openCourtFlow, pendingRequests, resolveRequest } = store
  const [editing, setEditing] = useState(false)

  // first-timers have no court: the creation experience is the screen
  if (!store.activeProject || !store.activeCourt) {
    return (
      <div className="screen mycourt">
        <header className="screen-head">
          <h1>MyCourt</h1>
          <p className="subtitle">You don’t have a court yet.</p>
        </header>
        <div className="build-cta">
          <p className="build-cta-line">Every team starts with a court.</p>
          <button className="btn primary" onClick={() => openCourtFlow()}>
            Build your court
          </button>
        </div>
        <MyAsks goChat={goChat} />
      </div>
    )
  }
  const activeProject = store.activeProject
  const activeCourt = store.activeCourt

  const projectMatches = matches.filter((m) => m.projectId === activeProject.id)
  const filled = activeCourt.spots.filter((s) => s.occupantId).length

  return (
    <div className="screen mycourt">
      <header className="screen-head row">
        <div>
          <h1>MyCourt</h1>
          <p className="subtitle">{activeProject.name}</p>
        </div>
        <div className="court-head-actions">
          {state.projects.length > 1 && (
            <select
              className="project-select"
              value={activeProject.id}
              aria-label="Switch project"
              onChange={(e) => setActiveProject(e.target.value)}
            >
              {state.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <button className="btn ghost small" onClick={() => setEditing(true)}>
            Edit
          </button>
          <button className="btn ghost small" onClick={() => openCourtFlow()}>
            + New project
          </button>
        </div>
      </header>

      <div className="scoreboard" role="status">
        <span className="scoreboard-cell">
          <span className="scoreboard-num">
            {filled}/{activeProject.teamSize - 1}
          </span>
          <span className="scoreboard-label">Spots</span>
        </span>
        <span className="scoreboard-divider" />
        <span className="scoreboard-cell">
          <span className="scoreboard-num gold">{projectMatches.length}</span>
          <span className="scoreboard-label">
            {projectMatches.length === 1 ? 'Match' : 'Matches'}
          </span>
        </span>
        {activeProject.neededRoles.length > 0 && (
          <>
            <span className="scoreboard-divider" />
            <span className="scoreboard-cell wide">
              <span className="scoreboard-roles">{activeProject.neededRoles.join(' · ')}</span>
              <span className="scoreboard-label">Needed</span>
            </span>
          </>
        )}
      </div>

      {pendingRequests().length > 0 && (
        <section className="join-requests" aria-label="Requests to join">
          {pendingRequests().map((req) => {
            const u = userById(req.userId)
            if (!u) return null
            return (
              <div key={req.id} className="join-request">
                <Avatar name={u.name} photoUrl={u.photoUrl} size={38} />
                <span className="join-request-text">
                  <strong>{u.name}</strong> asked to join
                </span>
                <button className="btn primary small" onClick={() => resolveRequest(u.id, true)}>
                  Accept
                </button>
                <button className="btn ghost small" onClick={() => resolveRequest(u.id, false)}>
                  Decline
                </button>
              </div>
            )
          })}
        </section>
      )}

      <CourtManager />

      <MyAsks goChat={goChat} />

      {filled === 0 && activeCourt.bench.length === 0 && (
        <div className="empty on-court">
          <p>Your court is empty</p>
          <button className="btn primary" onClick={goFind}>
            Find teammates
          </button>
        </div>
      )}

      {projectMatches.length > 0 && (
        <section className="match-list" aria-labelledby="matches-h">
          <h2 id="matches-h" className="section-h">
            Matches
          </h2>
          <ul>
            {projectMatches.map((m) => {
              const u = userById(m.userId)!
              return (
                <li key={m.id} className="match-item">
                  <Avatar name={u.name} photoUrl={u.photoUrl} size={40} />
                  <div>
                    <strong>{u.name}</strong>
                    <span className={`strength ${m.strength}`}>
                      {m.strength === 'starter'
                        ? 'starter × starter'
                        : m.strength === 'bench'
                          ? 'bench × bench'
                          : 'starter × bench'}
                    </span>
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

      {editing && <NewProjectModal editProject={activeProject} onClose={() => setEditing(false)} />}
    </div>
  )
}
