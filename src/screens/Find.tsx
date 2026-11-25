import { useEffect, useMemo, useState } from 'react'
import { Avatar } from '../components/Avatar'
import { StarIcon } from '../components/Icons'
import { ProfileSheet } from '../components/ProfileSheet'
import { TeamCard } from '../components/TeamCard'
import { clusterOf, TEAM_ROLES } from '../data/domains'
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
    availableTeams,
    openCourtFlow,
    teammateIds,
    matches,
  } = useStore()
  /**
   * People or courts. Public courts with a seat free were only ever listed
   * inside an event's sheet, so with no events on the calendar there was no
   * way to find one at all — and a court for a class or a side project never
   * appeared anywhere but its owner's MyCourt.
   */
  // "Find a team for this" on an event arrives as an event scope. It's about
  // TEAMS, so it opens that event's courts. It used to open People filtered
  // by an "interested in this event" field nothing in the app lets anyone
  // set: always empty, while the event's own sheet showed a recruiting court.
  const arrivedForEvent = state.findScope.kind === 'event' ? state.findScope.id : undefined
  const [mode, setMode] = useState<'people' | 'courts'>(arrivedForEvent ? 'courts' : 'people')
  /**
   * Which courts. Its own scope rather than Find's people scope: the chips
   * are YOUR classes and the events for your major, so "show me teams in
   * MAE 151" is one tap and doesn't silently re-scope the people grid too.
   */
  const [courtScope, setCourtScope] = useState<{ kind: 'all' | 'class' | 'event'; id?: string }>(
    arrivedForEvent ? { kind: 'event', id: arrivedForEvent } : { kind: 'all' },
  )
  // ...and the people grid goes back to everyone: an event scope can't filter
  // people on anything real
  useEffect(() => {
    if (arrivedForEvent) setScope({ kind: 'all' })
  }, [arrivedForEvent, setScope])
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

  const ranked = useMemo(() => {
    // connections are loaded even when they're not open to join; Find is discovery
    const pool = state.users.filter((u) => u.openToJoin !== false)
    return rankCandidates(pool, {
      viewer: state.me,
      // Find is for meeting people. Anyone you've matched with or share a
      // team with is already in Chat and MyCourt; they used to come back here
      // the moment you switched to a court they weren't on.
      exclude: [...teammateIds, ...matches.map((m) => m.userId)],
      interestedInYou,
      deprioritized,
      classCode: scope.kind === 'class' ? scope.id : undefined,
    })
  }, [state, teammateIds, matches, scope, interestedInYou, deprioritized])

  const skills = useMemo(
    () => [...new Set(ranked.flatMap((r) => r.user.skills.map((s) => s.name)))].sort(),
    [ranked],
  )

  const clubOptions = useMemo(
    () => [...new Set(ranked.flatMap((r) => r.user.clubs ?? []))].sort(),
    [ranked],
  )
  /**
   * Saved is everyone you bookmarked, full stop. It used to be the discovery
   * grid filtered to bookmarks, and discovery drops matches and teammates, so
   * saving someone and then matching left "Saved (1)" over an empty list
   * that blamed your filters (QA audit).
   */
  const savedRanked = useMemo(
    () =>
      rankCandidates(
        state.users.filter((u) => state.saved.includes(u.id)),
        { viewer: state.me, exclude: [], interestedInYou, deprioritized },
      ),
    [state.users, state.saved, state.me, interestedInYou, deprioritized],
  )
  const visible = (view === 'saved' ? savedRanked : ranked).filter(
    (r) =>
      (view === 'aside' ? r.deprioritized : true) &&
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

  const myClasses = state.me.classes.map((c) => c.code)
  const homeCluster = clusterOf(state.me)
  // no major means no notion of "relevant", so every event counts — the same
  // field-neutral rule Home uses
  const myEvents = state.events.filter(
    (e) => !homeCluster || e.domains?.includes(homeCluster.id),
  )
  /**
   * Why this court is worth a look, strongest first. It only ORDERS the list
   * and labels the card; nothing is hidden for scoring low. Same contract as
   * the people ranking.
   */
  const courtReason = (t: { classCode?: string; eventId?: string; roles: string[] }) => {
    if (t.classCode && myClasses.includes(t.classCode)) return { score: 3, text: 'In your class' }
    if (homeCluster && t.eventId && myEvents.some((e) => e.id === t.eventId))
      return { score: 2, text: 'For your major' }
    const liked = (state.me.desiredRoles ?? []).find((r) => t.roles.includes(r))
    if (liked) return { score: 1, text: `Needs a ${liked}, a role you like` }
    return { score: 0, text: undefined }
  }
  const courts = availableTeams({
    eventId: courtScope.kind === 'event' ? courtScope.id : undefined,
    classCode: courtScope.kind === 'class' ? courtScope.id : undefined,
  })
    .map((team) => ({ team, why: courtReason(team) }))
    .sort((a, b) => b.why.score - a.why.score)
  /** courts that invited you, private ones included; answered from the card */
  const invitedTo = state.requests
    .filter((r) => r.userId === 'me' && r.direction === 'invite' && r.status === 'pending')
    .map((r) => state.teams.find((t) => t.id === r.teamId))
    .filter((t): t is NonNullable<typeof t> => !!t)
  const listed = courts.filter(({ team }) => !invitedTo.some((t) => t.id === team.id))
  // the event you arrived for gets a chip even when it isn't in your field,
  // or the scope would be on with nothing naming it
  const arrivedEvent =
    courtScope.kind === 'event' && !myEvents.some((e) => e.id === courtScope.id)
      ? state.events.find((e) => e.id === courtScope.id)
      : undefined
  const courtChips = [
    ...myClasses.map((code) => ({ kind: 'class' as const, id: code, label: code })),
    ...(arrivedEvent ? [arrivedEvent] : []).concat(myEvents).map((e) => ({ kind: 'event' as const, id: e.id, label: e.name })),
  ]

  return (
    <div className="screen find">
      <header className="screen-head">
        <h1>Find</h1>
        {/* Find is a scoped people browser, not a drafting surface for one
            project. Say what the pool IS — the scope is the thing that makes
            manual browsing work at all. */}
        <p className="subtitle">
          {mode === 'courts' ? (
            <>
              <strong>{listed.length + invitedTo.length}</strong>{' '}
              {listed.length + invitedTo.length === 1 ? 'court' : 'courts'} looking
              for people
              {courtScope.kind !== 'all' && (
                <>
                  {' '}
                  {courtScope.kind === 'class' ? 'in' : 'at'}{' '}
                  <strong>{courtChips.find((c) => c.id === courtScope.id)?.label}</strong>
                </>
              )}
            </>
          ) : scope.kind === 'class' ? (
            <>
              Everyone open to teaming up in <strong>{scope.id}</strong>
            </>
          ) : (
            <>
              <strong>{visible.length}</strong> people across UC Irvine
            </>
          )}
        </p>
      </header>

      <div className="find-mode" role="tablist" aria-label="What to browse">
        {(['people', 'courts'] as const).map((m) => (
          <button
            key={m}
            role="tab"
            aria-selected={mode === m}
            className={mode === m ? 'on' : ''}
            onClick={() => setMode(m)}
          >
            {m === 'people' ? 'People' : 'Courts'}
            {m === 'courts' && listed.length + invitedTo.length > 0 && (
              <span>{listed.length + invitedTo.length}</span>
            )}
          </button>
        ))}
      </div>

      {mode === 'courts' ? (
        <>
          {courtChips.length > 0 && (
            <div className="filter-bar court-scope" role="toolbar" aria-label="Which courts">
              <button
                className={`filter-chip ${courtScope.kind === 'all' ? 'on' : ''}`}
                aria-pressed={courtScope.kind === 'all'}
                onClick={() => setCourtScope({ kind: 'all' })}
              >
                For you
              </button>
              {courtChips.map((c) => {
                const on = courtScope.kind === c.kind && courtScope.id === c.id
                return (
                  <button
                    key={`${c.kind}-${c.id}`}
                    className={`filter-chip ${on ? 'on' : ''}`}
                    aria-pressed={on}
                    onClick={() => setCourtScope(on ? { kind: 'all' } : { kind: c.kind, id: c.id })}
                  >
                    {c.label}
                  </button>
                )
              })}
            </div>
          )}
          {invitedTo.length > 0 && (
            <section className="court-invites" aria-label="Courts that invited you">
              <h2 className="section-h">Invited to</h2>
              <div className="court-browse">
                {invitedTo.map((team) => (
                  <TeamCard key={team.id} team={team} />
                ))}
              </div>
            </section>
          )}
          {listed.length === 0 && invitedTo.length > 0 ? null : listed.length === 0 ? (
            <div className="empty">
              <p>
                {courtScope.kind === 'all'
                  ? 'No open courts yet'
                  : `No open courts in ${courtChips.find((c) => c.id === courtScope.id)?.label}`}
              </p>
              <p className="empty-sub">
                Public courts with a free seat show up here. Start one and people can ask to
                join.
              </p>
              <button className="btn primary" onClick={() => openCourtFlow()}>
                Build a court
              </button>
            </div>
          ) : (
            <div className="court-browse">
              {listed.map(({ team, why }) => (
                <TeamCard key={team.id} team={team} reason={why.text} />
              ))}
            </div>
          )}
        </>
      ) : (
        <>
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
          title="People you saved with the heart. Private. Nobody is told."
        >
          ♥ Saved ({savedRanked.length})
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
          Set aside isn&apos;t a block. These profiles stay here and keep ranking normally once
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
            Tap the heart on anyone&apos;s card to keep them here. It&apos;s private. Saving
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
            TeamUp is new. You&apos;ll see classmates as they join. Finish your profile so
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
                  {/* their three strongest, so every card shows the same amount and
                      the grid lines up; the full list is in the profile */}
                  <div className="chip-row tight card-skills">
                    {[...r.user.skills].sort((a, b) => b.level - a.level).slice(0, 3).map((s) => (
                      <span
                        key={s.name}
                        className={`skill-chip small ${needed.has(s.name.toLowerCase()) ? 'needed' : ''}`}
                      >
                        {s.name}
                      </span>
                    ))}
                  </div>
                  {r.why && <p className="why-line">{r.why}</p>}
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
                  Set aside · Move back up
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

        </>
      )}

      {open && (
        <ProfileSheet
          // `open` is the card as it was when tapped. Read the person's CURRENT
          // score instead, so a yes that syncs in while the sheet is up turns
          // "Send match request" into "Match with …" (check:trio caught it
          // frozen). The snapshot stays as the fallback: matching removes them
          // from `ranked`, and the sheet must not vanish under the tap.
          scored={
            ranked.find((r) => r.user.id === open.user.id) ??
            savedRanked.find((r) => r.user.id === open.user.id) ??
            open
          }
          onClose={() => setOpen(null)}
          onInterested={() => onInterested(open)}
        />
      )}
    </div>
  )
}
