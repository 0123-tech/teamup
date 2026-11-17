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

export function Find({ onInterested }: { onInterested: (scored: Scored) => void }) {
  const {
    state,
    activeTeam,
    setScope,
    interestedInYou,
    deprioritized,
    setInterest,
    toggleSaved,
    activeSpots,
  } = useStore()
  const [roleFilter, setRoleFilter] = useState<string | null>(null)
  const [commitFilter, setCommitFilter] = useState<number | null>(null)
  const [skillFilter, setSkillFilter] = useState<string | null>(null)
  const [clubFilter, setClubFilter] = useState<string | null>(null)
  const [wantsYouOnly, setWantsYouOnly] = useState(false)
  /**
   * Which list you're looking at. `saved` had no surface at all before this —
   * you could bookmark someone and then never find them again — and set-aside
   * people were only reachable by scrolling past everyone else.
   */
  const [view, setView] = useState<'all' | 'saved' | 'aside'>('all')
  const [open, setOpen] = useState<Scored | null>(null)

  const scope = state.findScope
  const scopeEvent = scope.kind === 'event' ? state.events.find((e) => e.id === scope.id) : undefined

  /**
   * People already on your team drop out of the grid — "find someone" doesn't
   * mean the person sitting next to you. Saving someone does NOT remove them:
   * a save is a private bookmark, not a placement.
   */
  const teammateIds = useMemo(
    () => activeSpots.map((sp) => sp.member?.userId).filter((id): id is string => !!id),
    [activeSpots],
  )

  const ranked = useMemo(() => {
    let pool = state.users
    if (scope.kind === 'event' && scope.id)
      pool = pool.filter((u) => u.interestedEventIds.includes(scope.id!))
    return rankCandidates(pool, {
      viewer: state.me,
      exclude: teammateIds,
      interestedInYou,
      deprioritized,
      classCode: scope.kind === 'class' ? scope.id : undefined,
    })
  }, [state, teammateIds, scope, interestedInYou, deprioritized])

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
      (view === 'all'
        ? true
        : view === 'saved'
          ? state.saved.includes(r.user.id)
          : r.deprioritized) &&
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
  const needed = new Set((activeTeam?.roles ?? []).map((r) => r.toLowerCase()))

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
        <button
          className={`filter-chip ${view === 'all' ? 'on' : ''}`}
          aria-pressed={view === 'all'}
          onClick={() => setView('all')}
        >
          Everyone
        </button>
        <button
          className={`filter-chip ${view === 'saved' ? 'on' : ''}`}
          aria-pressed={view === 'saved'}
          onClick={() => setView('saved')}
          title="People you saved with the heart. Private — nobody is told."
        >
          ♥ Saved ({state.saved.length})
        </button>
        {deprioritized.length > 0 && (
          <button
            className={`filter-chip ${view === 'aside' ? 'on' : ''}`}
            aria-pressed={view === 'aside'}
            onClick={() => setView('aside')}
            title="People you set aside. They're still here, just not up front."
          >
            Set aside ({deprioritized.length})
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

      {view === 'aside' && deprioritized.length > 0 && (
        <p className="notice">
          Set aside isn&apos;t a block — these profiles stay here and keep ranking normally once
          you bring them back.{' '}
          <button
            className="gate-link"
            onClick={() => {
              deprioritized.forEach((id) => setInterest(id, null))
              setView('all')
            }}
          >
            Bring everyone back
          </button>
        </p>
      )}
      {view === 'saved' && state.saved.length === 0 ? (
        <div className="empty">
          <p>Nothing saved yet</p>
          <p className="empty-sub">
            Tap the heart on anyone&apos;s card to keep them here. It&apos;s private — saving
            someone tells them nothing and doesn&apos;t invite them anywhere.
          </p>
          <button className="btn primary" onClick={() => setView('all')}>
            Browse everyone
          </button>
        </div>
      ) : state.users.length === 0 ? (
        /* Nobody else has an account yet. This is its own state, not "no
           results": there used to be a 14-person sample cohort standing in
           here, which answered the question with people who weren't real. */
        <div className="empty">
          <p>Nobody else is here yet</p>
          <p className="empty-sub">
            TeamUp is new. You&apos;ll see classmates as they join — finish your profile so
            you&apos;re the one they find first, and send it to the people you&apos;d actually
            want on a team.
          </p>
        </div>
      ) : visible.length === 0 ? (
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
                      <span className="fit-star" title="Interested in teaming up with you">
                        <StarIcon size={10} />
                      </span>
                    )}
                  </span>
                  {/* A private bookmark. Needs no team, tells nobody, and
                      doesn't remove them from the grid. It used to add to the
                      court's bench, which meant saving someone forced you
                      through court creation first. */}
                  <span
                    role="button"
                    tabIndex={0}
                    className={`save-heart ${state.saved.includes(r.user.id) ? 'on' : ''}`}
                    aria-label={
                      state.saved.includes(r.user.id)
                        ? `Remove ${r.user.name} from your saved list`
                        : `Save ${r.user.name} for later`
                    }
                    onClick={(e) => {
                      e.stopPropagation()
                      toggleSaved(r.user.id)
                    }}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter' && e.key !== ' ') return
                      e.preventDefault()
                      e.stopPropagation()
                      toggleSaved(r.user.id)
                    }}
                  >
                    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        d="M12 20.5 5 13.6a4.6 4.6 0 0 1 6.5-6.5l.5.5.5-.5A4.6 4.6 0 0 1 19 13.6Z"
                        fill={state.saved.includes(r.user.id) ? '#f3b61f' : 'rgba(0,0,0,0.42)'}
                        stroke="#fff"
                        strokeWidth="1.6"
                      />
                    </svg>
                  </span>
                </div>
                <div className="card-body">
                  <h3>{r.user.name}</h3>
                  {/* skipped-setup profiles have neither; don't print a lone "·" */}
                  {(r.user.year || r.user.major) && (
                    <p className="card-meta">
                      {[r.user.year, r.user.major].filter(Boolean).join(' · ')}
                    </p>
                  )}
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
                  onClick={() => setInterest(r.user.id, null)}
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
          onInterested={() => onInterested(open)}
        />
      )}
    </div>
  )
}
