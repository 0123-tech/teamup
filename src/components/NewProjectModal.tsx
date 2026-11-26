import { BLOCKED_MESSAGE, findBlocked } from '../logic/content-filter'
import { useState, type ComponentType } from 'react'
import { domainFor } from '../data/domains'
import { CLASS_CHIPS, PROJECT_TEMPLATES } from '../data/seed'
import { useStore } from '../state/store'
import { VISIBILITY_OPTIONS } from '../logic/teams'
import type { Team, TeamVisibility } from '../types'
import {
  BookIcon,
  BriefcaseIcon,
  BrainIcon,
  FilmIcon,
  FlaskIcon,
  HeartIcon,
  MicIcon,
  RocketIcon,
  UsersIcon,
  ZapIcon,
} from './Icons'

const TEMPLATE_ICONS: Record<string, ComponentType<{ size?: number }>> = {
  book: BookIcon,
  zap: ZapIcon,
  briefcase: BriefcaseIcon,
  flask: FlaskIcon,
  rocket: RocketIcon,
  film: FilmIcon,
  mic: MicIcon,
  users: UsersIcon,
  heart: HeartIcon,
  brain: BrainIcon,
}

/** Create a project from a template — or edit an existing one (team size, roles, name). */
export function NewProjectModal({
  onClose,
  editProject,
}: {
  onClose: () => void
  editProject?: Team
}) {
  const { state, createTeam, updateTeam, rosterOf } = useStore()
  const [template, setTemplate] = useState(
    editProject
      ? PROJECT_TEMPLATES.find((t) => t.type === editProject.type) ?? PROJECT_TEMPLATES[0]
      // index 0 is the class project. This used to default to [1], Hackathon,
      // which made "new project" mean "new tech project" for every major.
      : PROJECT_TEMPLATES[0],
  )
  const [name, setName] = useState(editProject?.name ?? PROJECT_TEMPLATES[0].defaultName)
  const [teamSize, setTeamSize] = useState(editProject?.size ?? PROJECT_TEMPLATES[0].teamSize)
  const [roles, setRoles] = useState<string[]>(editProject?.roles ?? PROJECT_TEMPLATES[0].roles)
  const [eventId, setEventId] = useState<string>(editProject?.eventId ?? '')
  const [classCode, setClassCode] = useState<string>(editProject?.classCode ?? '')
  const [deadline, setDeadline] = useState(editProject?.deadline ?? '')
  // Private teams are unlisted and take no requests — the owner invites.
  const [visibility, setVisibility] = useState<TeamVisibility>(editProject?.visibility ?? 'invite')
  const [blurb, setBlurb] = useState(editProject?.blurb ?? '')

  // Any kind of project can be tied to an event — a case comp, a research
  // symposium, a pitch night. A class is the natural anchor for class projects
  // and study groups. These gates decide what the form OWNS, and submit() only
  // sends the keys it owns, so a field the form never showed is never cleared.
  const ownsClass = template.type === 'class' || template.type === 'study'

  // the user's own classes first, then the campus-wide fallbacks, plus
  // whatever this project is already set to so an edit can't lose it
  const classOptions = [
    ...new Set([
      ...state.me.classes.map((c) => c.code),
      ...CLASS_CHIPS,
      ...(editProject?.classCode ? [editProject.classCode] : []),
    ]),
  ]

  const pick = (t: (typeof PROJECT_TEMPLATES)[number]) => {
    setTemplate(t)
    setName(t.defaultName)
    setTeamSize(t.teamSize)
    setRoles(t.roles)
  }

  const toggleRole = (r: string) =>
    setRoles((cur) => {
      if (cur.includes(r)) return cur.filter((x) => x !== r)
      if (cur.length >= teamSize - 1) return cur // can't need more roles than spots
      return [...cur, r]
    })

  // said before submitting: create and edit are fire-and-forget, so a
  // server refusal would just make the change quietly not happen
  const blocked = !!findBlocked(name, 'public') || !!findBlocked(blurb, 'public')
  const submit = () => {
    if (blocked) return
    const common = {
      name: name.trim() || template.defaultName,
      size: teamSize,
      roles,
      visibility,
      eventId: eventId || undefined,
      deadline: deadline.trim() || undefined,
      blurb: blurb.trim() || undefined,
      // omit entirely when the form didn't offer a class picker; sending
      // `undefined` here would wipe a class the project already had
      ...(ownsClass ? { classCode: classCode || undefined } : {}),
    }
    if (editProject) updateTeam(editProject.id, common)
    else createTeam({ ...common, type: template.type })
    onClose()
  }

  const filled = editProject ? rosterOf(editProject.id).length : 0

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={editProject ? 'Edit project' : 'New project'}
        onClick={(e) => e.stopPropagation()}
      >
        <h2>{editProject ? 'Edit project' : 'New project'}</h2>

        {!editProject && (
          <div className="template-row">
            {PROJECT_TEMPLATES.map((t) => (
              <button
                key={t.type}
                className={`template-card ${template.type === t.type ? 'on' : ''}`}
                aria-pressed={template.type === t.type}
                onClick={() => pick(t)}
              >
                {(() => {
                  const Icon = TEMPLATE_ICONS[t.icon] ?? ZapIcon
                  return (
                    <span className="template-icon" aria-hidden="true">
                      <Icon size={22} />
                    </span>
                  )
                })()}
                {t.label}
              </button>
            ))}
          </div>
        )}

        <label className="field">
          Project name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
        </label>

        <label className="field">
          Team size: <strong>{teamSize}</strong> (you + {teamSize - 1})
          <input
            type="range"
            min={2}
            max={6}
            value={teamSize}
            onChange={(e) => setTeamSize(Number(e.target.value))}
          />
          {editProject && teamSize - 1 < filled && (
            <span className="field-note">
              Heads up: shrinking below {filled} starters sends the extras to the bench.
            </span>
          )}
        </label>

        <fieldset className="field">
          <legend>
            Needed roles{' '}
            {roles.length === 0 && <span className="dim">(none yet, so matches will be fuzzier)</span>}
          </legend>
          <div className="chip-row">
            {[...new Set([...domainFor(template.type).suggestedRoles, ...roles])].map((r) => (
              <button
                key={r}
                className={`filter-chip ${roles.includes(r) ? 'on' : ''}`}
                aria-pressed={roles.includes(r)}
                onClick={() => toggleRole(r)}
              >
                {r}
              </button>
            ))}
          </div>
        </fieldset>

        <label className="field">
          Event <span className="dim">(optional)</span>
          <select value={eventId} onChange={(e) => setEventId(e.target.value)}>
            <option value="">No specific event</option>
            {state.events.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </label>

        {ownsClass && (
          <label className="field">
            Class
            <select value={classCode} onChange={(e) => setClassCode(e.target.value)}>
              <option value="">No specific class</option>
              {classOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        )}

        <fieldset className="field">
          <legend>Who can join?</legend>
          <div className="visibility-pick">
            {VISIBILITY_OPTIONS.map(([value, label, hint]) => (
              <button
                key={value}
                className={visibility === value ? 'on' : ''}
                aria-pressed={visibility === value}
                onClick={() => setVisibility(value)}
              >
                <strong>{label}</strong>
                <span>{hint}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <label className="field">
          Deadline <span className="dim">(optional)</span>
          <input
            value={deadline}
            onChange={(e) => setDeadline(e.target.value)}
            maxLength={40}
            placeholder="e.g. Demos due Nov 8"
          />
        </label>

        <label className="field">
          One-liner <span className="dim">(optional)</span>
          <input
            value={blurb}
            onChange={(e) => setBlurb(e.target.value)}
            maxLength={100}
            placeholder="What you're building, in a sentence"
          />
        </label>

        {blocked && (
          <p className="error" role="alert">
            {BLOCKED_MESSAGE}
          </p>
        )}
        <div className="sheet-buttons">
          <button className="btn primary" onClick={submit} disabled={blocked}>
            {editProject ? 'Save changes' : 'Create court'}
          </button>
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}
