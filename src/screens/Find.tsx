import { useMemo, useState } from 'react'
import { Avatar } from '../components/Avatar'
import { StarIcon } from '../components/Icons'
import { ProfileSheet } from '../components/ProfileSheet'
import { TEAM_ROLES } from '../data/domains'
import { rankCandidates, type Scored } from '../logic/matching'

/** commitment labels mirror ProfileSetup so the filter reads the same */
const COMMITMENTS = [
  { level: 1, label: 'Casual' },
  { level: 2, label: 'Steady' },
  { level: 3, label: 'Serious' },
  { level: 4, label: 'All-in' },
]
import { useStore } from '../state/store'
import type { DraftTarget } from '../types'

export function Find({
  onDrafted,
}: {
  onDrafted: (scored: Scored, target: DraftTarget) => void
}) {
  const {
    state,
    activeProject,
    activeCourt,
    userById,
    setScope,
    draft,
    remove,
    openCourtFlow,
    interestedInYou,
    setDeprioritized,
  } = useStore()
  const [roleFilter, setRoleFilter] = useState<string | null>(null)
  const [commitFilter, setCommitFilter] = useState<number | null>(null)
  const [skillFilter, setSkillFilter] = useState<string | null>(null)
  const [clubFilter, setClubFilter] = useState<string | null>(null)
  const [wantsYouOnly, setWantsYouOnly] = useState(false)
  const [open, setOpen] = useState<Scored | null>(null)

  const scope = state.findScope
  const scopeEvent = scope.kind === 'event' ? state.events.find((e) => e.id === scope.id) : undefined

  // Only starters leave the grid; benched people stay visible with a filled
  // save-heart (they're backups, not placed) and roles score against starters.
  const teammates = useMemo(
    () =>
      (activeCourt?.spots ?? [])
        .map((s) => s.occupantId)
        .filter((id): id is string => !!id)
        .map((id) => userById(id)!)
        .filter(Boolean),
    [activeCourt, userById],
  )

  const ranked = useMemo(() => {
    let pool = state.users
    if (scope.kind === 'event' && scope.id)
      pool = pool.filter((u) => u.interestedEventIds.includes(scope.id!))
    return rankCandidates(pool, {
      viewer: state.me,
      exclude: teammates.map((t) => t.id),
      interestedInYou,
      deprioritized: state.deprioritized,
      classCode: scope.kind === 'class' ? scope.id : undefined,
    })
  }, [state, teammates, scope, interestedInYou])

  const skills = useMemo(
    () => [...new Set(ranked.flatMap((r) => r.user.skills.map((s) => s.name)))].sort(),
    [ranked],
  )

  const clubOptions = useMemo(
    () => [...new Set(ranked.flatMap((r) => r.user.clubs ?? []))].sort(),
    [ranked],
  )
  const visible = ranked.filter(
    (r) =>
      (!wantsYouOnly || r.wantsYou) &&
      // role + commitment are the two filters that actually describe what
      // someone wants, which is what makes a 300-person lecture browsable.
      // Filtering on skills alone says what they can do, not what they'd take on.
      (!roleFilter || (r.user.desiredRoles ?? []).includes(roleFilter)) &&
      (!commitFilter || r.user.commitment === commitFilter) &&
      (!skillFilter || r.user.skills.some((s) => s.name === skillFilter)) &&
      (!clubFilter || (r.user.clubs ?? []).includes(clubFilter)),
  )
  const wantsYouCount = ranked.filter((r) => r.wantsYou).length
  // Still highlights skills your own court is short of — a display cue only.
  // It no longer influences the ORDER; ranking dropped role fit entirely.
  const needed = new Set((activeProject?.neededRoles ?? []).map((r) => r.toLowerCase()))

  return (
    <div className="screen find">
      <header className="screen-head">
        <h1>Find</h1>
        {/* Find is a scoped people browser, not a drafting surface for one
            project. Say what the pool IS — the scope is the thing that makes
            manual browsing work at all. */}
        <p className="subtitle">
          {scope.kind === 'class' ? (
            <>
              Everyone open to teaming up in <strong>{scope.id}</strong>
            </>
          ) : scope.kind === 'event' ? (
            <>
              Everyone interested in <strong>{scopeEvent?.name ?? 'this event'}</strong>
            </>
          ) : (
            <>
              <strong>{visible.length}</strong> people across UC Irvine
            </>
          )}
        </p>
      </header>

      {/* Ranking no longer uses the project's needed roles, so the old
          "add needed roles to sharpen matches" advice was pointing at the
          wrong lever. What actually sharpens the order is the viewer's own
          skills and quiz — those are the factors that drop out when absent. */}
      {state.me.skills.length === 0 && (
        <p className="notice">
          Add a few skills to your profile and these get ordered properly. Right now we only
          know how much time you want to put in, so most people score about the same.
        </p>
      )}

      <div className="filter-bar" role="toolbar" aria-label="Filters">
        {scope.kind !== 'all' && (
          <button className="filter-chip scope" onClick={() => setScope({ kind: 'all' })}>
            {scope.kind === 'event' ? scopeEvent?.name ?? 'Event' : scope.id} ×
          </button>
        )}
        {state.deprioritized.length > 0 && (
          <button
            className="filter-chip"
            onClick={() => state.deprioritized.forEach((id) => setDeprioritized(id, false))}
            title="Bring everyone you've set aside back into the normal order"
          >
            {state.deprioritized.length} set aside · reset
          </button>
        )}
        <button
          className={`filter-chip star ${wantsYouOnly ? 'on' : ''}`}
          aria-pressed={wantsYouOnly}
          onClick={() => setWantsYouOnly((v) => !v)}
        >
          <StarIcon /> Wants you ({wantsYouCount})
        </button>
        {TEAM_ROLES.filter((role) => ranked.some((r) => (r.user.desiredRoles ?? []).includes(role))).map(
          (role) => (
            <button
              key={`role-${role}`}
              className={`filter-chip ${roleFilter === role ? 'on' : ''}`}
              aria-pressed={roleFilter === role}
              onClick={() => setRoleFilter((cur) => (cur === role ? null : role))}
            >
              {role}
            </button>
          ),
        )}
        {COMMITMENTS.map((c) => (
          <button
            key={`commit-${c.level}`}
            className={`filter-chip ${commitFilter === c.level ? 'on' : ''}`}
            aria-pressed={commitFilter === c.level}
            onClick={() => setCommitFilter((cur) => (cur === c.level ? null : c.level))}
          >
            {c.label}
          </button>
        ))}
        {skills.map((s) => (
          <button
            key={s}
            className={`filter-chip ${skillFilter === s ? 'on' : ''}`}
            aria-pressed={skillFilter === s}
            onClick={() => setSkillFilter((cur) => (cur === s ? null : s))}
          >
            {s}
          </button>
        ))}
        {clubOptions.map((c) => (
          <button
            key={`club-${c}`}
            className={`filter-chip club ${clubFilter === c ? 'on' : ''}`}
            aria-pressed={clubFilter === c}
            onClick={() => setClubFilter((cur) => (cur === c ? null : c))}
          >
            ⚑ {c}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <div className="empty">
          <p>Nobody matches these filters right now.</p>
          <p className="empty-sub">Try clearing a filter, or check back later.</p>
        </div>
      ) : (
        <ul className="grid">
          {visible.map((r, i) => (
            <li
              key={r.user.id}
              className={`enter ${r.deprioritized ? 'set-aside' : ''}`}
              style={{ ['--i' as string]: Math.min(i, 8) }}
            >
              <button className="card" onClick={() => setOpen(r)} aria-label={`Open ${r.user.name}'s profile, ${r.percent} percent fit`}>
                <div className="card-photo">
                  <Avatar name={r.user.name} photoUrl={r.user.photoUrl} size={200} className="card-img" />
                  <span className="fit-badge">
                    {r.percent}% fit
                    {r.wantsYou && (
                      <span className="fit-star" title="Has you on their court">
                        <StarIcon size={10} />
                      </span>
                    )}
                  </span>
                  <span
                    role="button"
                    tabIndex={0}
                    className={`save-heart ${activeCourt?.bench.includes(r.user.id) ? 'on' : ''}`}
                    aria-label={
                      activeCourt?.bench.includes(r.user.id)
                        ? `Remove ${r.user.name} from your bench`
                        : `Save ${r.user.name} to your bench`
                    }
                    onClick={(e) => {
                      e.stopPropagation()
                      if (!activeCourt) openCourtFlow()
                      else if (activeCourt.bench.includes(r.user.id)) remove(r.user.id)
                      else draft(r.user.id, 'bench')
                    }}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter' && e.key !== ' ') return
                      e.preventDefault()
                      e.stopPropagation()
                      if (!activeCourt) openCourtFlow()
                      else if (activeCourt.bench.includes(r.user.id)) remove(r.user.id)
                      else draft(r.user.id, 'bench')
                    }}
                  >
                    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        d="M12 20.5 5 13.6a4.6 4.6 0 0 1 6.5-6.5l.5.5.5-.5A4.6 4.6 0 0 1 19 13.6Z"
                        fill={activeCourt?.bench.includes(r.user.id) ? '#f3b61f' : 'rgba(0,0,0,0.42)'}
                        stroke="#fff"
                        strokeWidth="1.6"
                      />
                    </svg>
                  </span>
                </div>
                <div className="card-body">
                  <h3>{r.user.name}</h3>
                  <p className="card-meta">
                    {r.user.year} · {r.user.major}
                  </p>
                  <div className="chip-row tight">
                    {r.user.skills.slice(0, 3).map((s) => (
                      <span
                        key={s.name}
                        className={`skill-chip small ${needed.has(s.name.toLowerCase()) ? 'needed' : ''}`}
                      >
                        {s.name}
                      </span>
                    ))}
                  </div>
                  <p className="why-line">{r.why}</p>
                </div>
                <span className="card-cta" aria-hidden="true">
                  View profile →
                </span>
              </button>
              {r.deprioritized && (
                <button
                  className="set-aside-undo"
                  onClick={() => setDeprioritized(r.user.id, false)}
                >
                  Set aside — move back up
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {open && (
        <ProfileSheet
          scored={open}
          onClose={() => setOpen(null)}
          onDrafted={(target) => {
            setOpen(null)
            onDrafted(open, target)
          }}
        />
      )}
    </div>
  )
}
