import { BLOCKED_MESSAGE, findBlocked } from '../logic/content-filter'
import { useMemo, useState } from 'react'
import { clusterOf, DOMAINS, domainFor } from '../data/domains'
import { PROJECT_TEMPLATES } from '../data/seed'
import { VISIBILITY_OPTIONS } from '../logic/teams'
import { useStore } from '../state/store'
import type { ProjectType, TeamVisibility } from '../types'
import { CourtRing, type SpotView } from './CourtRing'
import { XIcon } from './Icons'

/**
 * Court creation reusing the REAL MyCourt court — the same CourtRing
 * component, marquee, plates, and scoreboard strip that MyCourt renders,
 * shown empty and filling in live (one source of truth; the bespoke
 * line-art and clip-art courts are deleted). Each choice changes the real
 * court: the typed name runs the LED marquee, the chosen type swaps the
 * position set and scoreboard, team size lands pads with a staggered
 * spring (adding a 5th mounts one new pad, not a re-render), and picked
 * roles stamp onto the position labels. Controls live in their own solid
 * panel and never overlap the court. Reduced motion = instant state
 * changes; keyboard Back/Next and skip/close throughout.
 */

const EVENT_TYPE_MAP: Record<string, ProjectType> = {
  Hackathon: 'hackathon',
  'Case competition': 'case',
  'Research symposium': 'research',
  'Pitch night': 'startup',
  'Art & design show': 'film',
  'Engineering expo': 'hackathon',
  'Health & nursing': 'service',
  'Service project': 'service',
  'Club fair': 'club',
}

export function CourtCreation({ onDone }: { onDone: (fromEventId?: string) => void }) {
  const { state, createTeam, closeCourtFlow, setScope, myTeams } = useStore()
  const fromEvent = state.courtFlow.eventId
    ? state.events.find((e) => e.id === state.courtFlow.eventId)
    : undefined
  const firstCourt = myTeams.length === 0

  const [step, setStep] = useState(0)
  const [name, setName] = useState('')
  const [type, setType] = useState<ProjectType>(
    // Class project, not hackathon: it's the one type every major has
    // (CLAUDE.md, "The app is for every major")
    fromEvent ? EVENT_TYPE_MAP[fromEvent.type] ?? 'club' : 'class',
  )
  const [teamSize, setTeamSize] = useState(4)
  const [roles, setRoles] = useState<string[]>([])
  const [ownerRole, setOwnerRole] = useState('')
  const [deadline, setDeadline] = useState('')
  /**
   * What the team is FOR. Prefilled when you arrive from an event page; asked
   * here otherwise, because a team built from MyCourt used to be permanently
   * unassigned — nothing ever asked, and nothing showed that it hadn't.
   * It is context for the people browsing, not what makes the team findable:
   * a public court is listed in Find either way.
   */
  const [eventId, setEventId] = useState(state.courtFlow.eventId ?? '')
  const [classCode, setClassCode] = useState('')
  const [blurb, setBlurb] = useState('')
  /**
   * Public or private, asked here. Every new team used to be created public
   * and the only way to make one private was to find "Who can join?" in the
   * edit sheet afterwards — by which time it had already been listed.
   */
  // public unless you choose otherwise: at launch the point is for teams to
  // be found, and a private default left new courts invisible in Find
  const [visibility, setVisibility] = useState<TeamVisibility>('open')

  const roleOptions = useMemo(() => {
    const domain = domainFor(type)
    const mine = clusterOf(state.me)?.skills ?? []
    return [...new Set([...domain.suggestedRoles, ...mine])].slice(0, 10)
  }, [type, state.me])

  const roleCap = teamSize - 1 // you can't need more roles than open spots
  const [dropNote, setDropNote] = useState('')
  const toggleRole = (r: string) =>
    setRoles((cur) => {
      if (cur.includes(r)) return cur.filter((x) => x !== r)
      if (cur.length >= roleCap) return cur // at cap: deselect first
      return [...cur, r]
    })

  const changeSize = (next: number) => {
    setTeamSize(next)
    const cap = next - 1
    if (roles.length > cap) {
      const dropped = roles.slice(cap)
      setRoles(roles.slice(0, cap))
      setDropNote(`Team got smaller, so we dropped: ${dropped.join(', ')}`)
    } else {
      setDropNote('')
    }
  }

  // pads land once the size beat is reached; the array is keyed by index so
  // bumping 4→5 mounts exactly one new pad (it springs in alone)
  const stageSpots: SpotView[] = useMemo(
    () =>
      step >= 3
        ? Array.from({ length: teamSize - 1 }, () => ({ user: null, matched: false }))
        : [],
    [step, teamSize],
  )

  const [finale, setFinale] = useState(false)
  // said here, before a fire-and-forget create the server would refuse and
  // the court would silently not exist
  const nameBlocked = !!findBlocked(name, 'public')
  const blurbBlocked = !!findBlocked(blurb, 'public')
  const finish = () => {
    if (finale || nameBlocked || blurbBlocked) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!reduced) {
      // spec'd closing beat: YOU settles to center, brief court glow, then
      // the hand-off to drafting
      setFinale(true)
      window.setTimeout(commitProject, 900)
    } else {
      commitProject()
    }
  }

  const commitProject = () => {
    const domain = domainFor(type)
    createTeam({
      name: name.trim() || (fromEvent ? `${fromEvent.name} team` : `${DOMAINS[type].label} team`),
      type,
      size: teamSize,
      roles: roles.length > 0 ? roles : domain.suggestedRoles.slice(0, 3),
      ownerRole: ownerRole || undefined,
      visibility,
      eventId: eventId || undefined,
      classCode: classCode.trim().toUpperCase() || undefined,
      deadline: deadline.trim() || undefined,
      blurb: blurb.trim() || undefined,
    })
    if (eventId) setScope({ kind: 'event', id: eventId })
    closeCourtFlow()
    onDone(eventId || undefined)
  }

  const kicker = fromEvent
    ? fromEvent.name
    : firstCourt
      ? 'First time on the floor'
      : 'New project'

  const panels = [
    {
      title: firstCourt ? 'Build your court.' : 'Build another court.',
      body: (
        <>
          <p className="panel-sub">
            Name it, size it, call your positions. The court fills in as you go.
          </p>
          <div className="panel-nav">
            <button className="flow-cta" onClick={() => setStep(1)}>
              Let’s go
            </button>
          </div>
        </>
      ),
    },
    {
      title: 'Name the project.',
      body: (
        <>
          <input
            className="flow-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={24}
            placeholder={fromEvent ? `${fromEvent.name} team` : 'e.g. Comeback Season'}
            aria-label="Project name"
          />
          {nameBlocked ? (
            <p className="panel-hint flow-blocked" role="alert">{BLOCKED_MESSAGE}</p>
          ) : (
            <p className="panel-hint">Watch the scoreboard.</p>
          )}
        </>
      ),
    },
    {
      title: fromEvent ? 'Playing at' : 'What kind of team?',
      body: (
        <>
          {fromEvent && (
            <p className="flow-event-chip">
              {fromEvent.name} · {fromEvent.date}
            </p>
          )}
          <div className="flow-pills" role="radiogroup" aria-label="Project type">
            {PROJECT_TEMPLATES.map((t) => (
              <button
                key={t.type}
                role="radio"
                aria-checked={type === t.type}
                className={`flow-pill ${type === t.type ? 'on' : ''}`}
                onClick={() => {
                  setType(t.type)
                  changeSize(DOMAINS[t.type].teamSize)
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
        </>
      ),
    },
    {
      title: 'How many of you?',
      body: (
        <>
          <div className="flow-stepper" role="group" aria-label="Team size">
            <button
              className="flow-step"
              onClick={() => changeSize(Math.max(2, teamSize - 1))}
              aria-label="Fewer people"
            >
              −
            </button>
            <span className="flow-count" aria-live="polite">
              {teamSize}
            </span>
            <button
              className="flow-step"
              onClick={() => changeSize(Math.min(6, teamSize + 1))}
              aria-label="More people"
            >
              +
            </button>
          </div>
          <p className="panel-hint">You plus {teamSize - 1}. The spots are on the floor.</p>
          {dropNote && (
            <p className="panel-note" role="status">
              {dropNote}
            </p>
          )}
        </>
      ),
    },
    {
      title: 'Call your positions.',
      body: (
        <>
          <p className="panel-hint">Your position first:</p>
          <div className="flow-pills" role="radiogroup" aria-label="Your own role">
            {roleOptions.map((r) => (
              <button
                key={`me-${r}`}
                role="radio"
                aria-checked={ownerRole === r}
                className={`flow-pill mine ${ownerRole === r ? 'on' : ''}`}
                onClick={() => setOwnerRole((cur) => (cur === r ? '' : r))}
              >
                {r}
              </button>
            ))}
          </div>
          <p className="panel-hint" aria-live="polite">
            {roles.length >= roleCap
              ? `${roleCap} of ${roleCap} positions called. Tap one to swap.`
              : `${roles.length} of ${roleCap} positions called.`}
          </p>
          <div className="flow-pills" role="group" aria-label="Roles needed">
            {roleOptions.map((r) => {
              const capped = roles.length >= roleCap && !roles.includes(r)
              return (
                <button
                  key={r}
                  className={`flow-pill ${roles.includes(r) ? 'on' : ''} ${capped ? 'capped' : ''}`}
                  aria-pressed={roles.includes(r)}
                  aria-disabled={capped}
                  onClick={() => toggleRole(r)}
                >
                  {r}
                </button>
              )
            })}
          </div>
          <div className="flow-visibility" role="radiogroup" aria-label="Who can join?">
            {VISIBILITY_OPTIONS.map(([value, label, hint]) => (
              <button
                key={value}
                role="radio"
                aria-checked={visibility === value}
                className={visibility === value ? 'on' : ''}
                onClick={() => setVisibility(value)}
              >
                <strong>{label}</strong>
                <span>{hint}</span>
              </button>
            ))}
          </div>
          <div className="flow-extras">
            {/* An event or class is context, not a requirement: a public
                court shows in Find's Courts tab either way. */}
            <select
              className="flow-field"
              value={eventId}
              onChange={(e) => setEventId(e.target.value)}
              aria-label="Which event is this for?"
            >
              <option value="">Not tied to an event</option>
              {state.events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.name}
                </option>
              ))}
            </select>
            <input
              className="flow-field"
              value={classCode}
              onChange={(e) => setClassCode(e.target.value)}
              maxLength={20}
              placeholder="Class code (optional, e.g. ICS 162)"
              aria-label="Class code"
            />
            <input
              className="flow-field"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
              maxLength={30}
              placeholder="Deadline (optional)"
              aria-label="Deadline"
            />
            <input
              className="flow-field"
              value={blurb}
              onChange={(e) => setBlurb(e.target.value)}
              maxLength={80}
              placeholder="One line about it (optional)"
              aria-label="One-line description"
            />
            {blurbBlocked && <p className="panel-hint flow-blocked" role="alert">{BLOCKED_MESSAGE}</p>}
          </div>
        </>
      ),
    },
  ]

  const last = step === panels.length - 1
  const panel = panels[step]

  return (
    <div className="court-flow" role="dialog" aria-modal="true" aria-label="Build your court">
      <button
        className="flow-close"
        onClick={() => {
          closeCourtFlow()
          onDone()
        }}
        aria-label="Close court setup"
      >
        <XIcon size={14} />
      </button>

      <div className="flow-stage">
        <div className="scoreboard flow-score" role="status">
          <span className="scoreboard-cell">
            <span className="scoreboard-num" key={`s${teamSize}`}>
              0/{teamSize - 1}
            </span>
            <span className="scoreboard-label">Spots</span>
          </span>
          <span className="scoreboard-divider" />
          <span className="scoreboard-cell">
            <span className="scoreboard-num gold">0</span>
            <span className="scoreboard-label">Matches</span>
          </span>
          <span className="scoreboard-divider" />
          <span className="scoreboard-cell wide">
            <span className="scoreboard-roles" key={roles.join()}>
              {roles.length > 0
                ? roles.join(' · ')
                : DOMAINS[type].label.replace(/^./, (c) => c.toUpperCase())}
            </span>
            <span className="scoreboard-label">{roles.length > 0 ? 'Needed' : 'Game'}</span>
          </span>
        </div>
        <CourtRing
          spots={stageSpots}
          you={state.me}
          positions={domainFor(type).positions}
          youRole={{
            code: domainFor(type).you.code,
            role: ownerRole || domainFor(type).you.role,
          }}
          setup
          finale={finale}
          dim={step === 0}
          marquee={
            step >= 1
              ? `${(name.trim() || 'YOUR PROJECT').toUpperCase()} ◆ UC IRVINE ◆ DRAFT NIGHT`
              : undefined
          }
          roleOverrides={stageSpots.map((_, i) => roles[i] ?? null)}
        />
      </div>

      <div className="flow-panel">
        <div className="panel-inner" key={step}>
          <p className="panel-kicker">{step === 0 ? kicker : `Step ${step} of 4`}</p>
          <h2 className="panel-title">{panel.title}</h2>
          {panel.body}
          {step > 0 && (
            <div className="panel-nav">
              <button className="flow-ghost" onClick={() => setStep(step - 1)}>
                Back
              </button>
              {last ? (
                <button className="flow-cta gold" onClick={finish} disabled={finale || nameBlocked || blurbBlocked}>
                  {finale ? 'Lights up…' : 'Take the court'}
                </button>
              ) : (
                <button className="flow-cta" onClick={() => setStep(step + 1)} disabled={nameBlocked}>
                  Next
                </button>
              )}
            </div>
          )}
          <div className="panel-dots" aria-hidden="true">
            {panels.map((_, i) => (
              <span key={i} className={i === step ? 'on' : i < step ? 'done' : ''} />
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
