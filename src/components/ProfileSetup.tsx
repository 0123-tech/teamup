import { useEffect, useMemo, useRef, useState } from 'react'
import { fetchCourses } from '../api/client'
import { ALL_SKILLS, clusterOf, EVIDENCE_HINTS, MAJORS, POPULAR_SKILLS, ROLE_INFO, SKILL_CLUSTERS, SKILL_INFO, TEAM_ROLES } from '../data/domains'
import { CLUB_LIST, COURSE_CATALOG } from '../data/seed'
import { useStore } from '../state/store'
import type { ClassRef, Skill, SkillLevel } from '../types'
import { Avatar } from './Avatar'
import { XIcon } from './Icons'

const YEARS = ['1st year', '2nd year', '3rd year', '4th year', 'Grad']
/** non-face fallback options: auto tile (hue from name) + a few fixed hues */
const TILE_HUES = [212, 28, 158, 92]
const COMMITMENTS: { level: 1 | 2 | 3 | 4; label: string; hint: string }[] = [
  { level: 1, label: 'Casual', hint: 'a few hours' },
  { level: 2, label: 'Steady', hint: 'weekly' },
  { level: 3, label: 'Serious', hint: 'core priority' },
  { level: 4, label: 'All-in', hint: 'this is the thing' },
]

/** working-style quiz: each question sets one axis (0-side / 1-side) */
const QUIZ: { q: string; a: string; b: string }[] = [
  { q: 'Starting a project, you…', a: 'Plan it all out first', b: 'Figure it out as you go' },
  { q: 'Your best hours are…', a: 'Mornings', b: 'Late nights' },
  { q: 'On a team, you’d rather…', a: 'Take the lead', b: 'Back up the leader' },
  { q: 'You work things out best…', a: 'In writing, on my own time', b: 'Talking it through live' },
  { q: 'With a deadline, you…', a: 'Finish early, even if rough', b: 'Use every minute to polish' },
]

/**
 * Profile setup after verification, and the profile editor (avatar on Home).
 * Everything here feeds the matcher: skills+evidence → calibrated role fit &
 * level, quiz → working-style compatibility, classes → shared context,
 * year toggle → the soft year-proximity factor.
 */
export function ProfileSetup({
  editMode = false,
  startStep = 0,
  onDone,
}: {
  editMode?: boolean
  /** open on a specific step — Home's resume card jumps to the first gap */
  startStep?: number
  onDone: () => void
}) {
  const { state, updateMe } = useStore()
  const me = state.me
  const [step, setStep] = useState(startStep)

  const [name, setName] = useState(me.name)
  const [photoUrl, setPhotoUrl] = useState(me.photoUrl)
  const [year, setYear] = useState(me.year)
  const [majorId, setMajorId] = useState(me.majorId ?? '')
  const [major, setMajor] = useState(me.major)
  const [majorQuery, setMajorQuery] = useState('')
  const [majorOpen, setMajorOpen] = useState(false)
  const [skillQuery, setSkillQuery] = useState('')
  const [bio, setBio] = useState(me.bio)
  const [matchOnYear, setMatchOnYear] = useState(me.matchOnYear !== false)
  const [skills, setSkills] = useState<Skill[]>(me.skills)
  const [commitment, setCommitment] = useState<1 | 2 | 3 | 4>(me.commitment)
  const [lookingFor, setLookingFor] = useState(me.lookingFor ?? '')
  const [quiz, setQuiz] = useState<(number | null)[]>(
    me.style ? me.style.map((v) => (v > 0.5 ? 1 : 0)) : QUIZ.map(() => null),
  )
  const [classes, setClasses] = useState<ClassRef[]>(me.classes)
  const [classQuery, setClassQuery] = useState('')
  const [desiredRoles, setDesiredRoles] = useState<string[]>(me.desiredRoles ?? [])
  const [clubs, setClubs] = useState<string[]>(me.clubs ?? [])
  const [clubQuery, setClubQuery] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  // catered default: the home cluster's skills (from the stable majorId),
  // a short popular row, plus anything they've added from the full catalog.
  // The giant everything-list is gone; the catalog is reachable via search.
  const homeCluster = clusterOf({ majorId, major })
  // No major yet? We do NOT guess a field — the user picks an area to browse,
  // and until they do the step leads with the cross-team skills everyone uses.
  const [browseId, setBrowseId] = useState<string | null>(null)
  const browseCluster = SKILL_CLUSTERS.find((c) => c.id === browseId) ?? null
  const shownCluster = homeCluster ?? browseCluster
  const majorSkills = shownCluster ? shownCluster.skills : []
  const popular = POPULAR_SKILLS.filter((s) => !majorSkills.includes(s))
  const additions = skills
    .map((s) => s.name)
    .filter((n) => !majorSkills.includes(n) && !popular.includes(n))
  const skillMatches = skillQuery.trim()
    ? ALL_SKILLS.filter(
        (s) =>
          s.toLowerCase().includes(skillQuery.trim().toLowerCase()) &&
          !majorSkills.includes(s) &&
          !popular.includes(s) &&
          !additions.includes(s),
      ).slice(0, 6)
    : []
  const majorMatches = majorQuery.trim()
    ? MAJORS.filter((m) => m.name.toLowerCase().includes(majorQuery.trim().toLowerCase())).slice(0, 6)
    : MAJORS.slice(0, 0)

  const levelOf = (name: string) => skills.find((s) => s.name === name)?.level ?? 0
  const cycleSkill = (name: string) => {
    setSkills((cur) => {
      const existing = cur.find((s) => s.name === name)
      const next = (((existing?.level ?? 0) + 1) % 4) as SkillLevel | 0
      const rest = cur.filter((s) => s.name !== name)
      return next === 0
        ? rest
        : [...rest, { name, level: next as SkillLevel, evidence: existing?.evidence }]
    })
  }
  const setEvidence = (name: string, evidence: string) =>
    setSkills((cur) => cur.map((s) => (s.name === name ? { ...s, evidence } : s)))

  /**
   * Course search over the real UCI catalog (9,306 courses, every department),
   * served by /api/courses. Too large to bundle, so this queries as you type.
   *
   * When there's no backend — which is EVERY plain `npm run dev`, since Vite
   * doesn't serve /api — it falls back to the 20-course offline sample. That
   * fallback used to be silent, which made the whole catalog look missing:
   * you'd search for your dance class, get nothing, and reasonably conclude
   * the app only knows about CS. It now says which list it is searching.
   */
  const [courseHits, setCourseHits] = useState<{ code: string; title: string }[]>([])
  const [searching, setSearching] = useState(false)
  const offlineCatalog = state.backend !== 'live'

  useEffect(() => {
    const q = classQuery.trim()
    if (q.length < 2) {
      setCourseHits([])
      setSearching(false)
      return
    }
    setSearching(true)
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      const hits = await fetchCourses(q, controller.signal)
      if (controller.signal.aborted) return
      // no backend (or nothing found) → the bundled sample still works offline
      setCourseHits(
        hits.length > 0
          ? hits
          : COURSE_CATALOG.filter(
              (c) =>
                c.code.toLowerCase().includes(q.toLowerCase()) ||
                c.title.toLowerCase().includes(q.toLowerCase()),
            ).slice(0, 6),
      )
      setSearching(false)
    }, 180)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [classQuery])

  const catalogMatches = useMemo(() => {
    const picked = new Set(classes.map((c) => c.code))
    return courseHits.filter((c) => !picked.has(c.code)).slice(0, 6)
  }, [courseHits, classes])

  const addClass = (code: string) => {
    // capped so a runaway multi-select can't flood profiles
    if (classes.length >= 12) return
    setClasses((cur) => [...cur, { code, visible: true }])
    setClassQuery('')
  }
  const toggleClass = (code: string) =>
    setClasses((cur) => cur.map((c) => (c.code === code ? { ...c, visible: !c.visible } : c)))
  const removeClass = (code: string) =>
    setClasses((cur) => cur.filter((c) => c.code !== code))

  const onUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) setPhotoUrl(URL.createObjectURL(file))
  }

  const clubMatches = clubQuery.trim()
    ? CLUB_LIST.filter(
        (c) => c.toLowerCase().includes(clubQuery.trim().toLowerCase()) && !clubs.includes(c),
      ).slice(0, 5)
    : []
  const addClub = (club: string) => {
    if (clubs.length >= 8 || clubs.includes(club)) return
    setClubs((cur) => [...cur, club])
    setClubQuery('')
  }

  const save = (opts?: { skipQuiz?: boolean }) => {
    const answered = quiz.every((v) => v !== null)
    updateMe({
      name: name.trim() || me.name,
      clubs,
      desiredRoles,
      photoUrl,
      year,
      major: major.trim() || me.major,
      majorId: majorId || me.majorId,
      bio: bio.trim(),
      matchOnYear,
      skills,
      commitment,
      lookingFor: lookingFor.trim() || undefined,
      // quiz answers → axis values; skipped/incomplete quiz stores nothing,
      // so style compatibility is simply excluded from this user's scoring
      style:
        !opts?.skipQuiz && answered ? quiz.map((v) => (v === 1 ? 0.8 : 0.2)) : me.style,
      classes,
    })
    onDone()
  }

  const steps = ['About you', 'Your skills', 'How you work', 'Classes & clubs']
  const last = step === steps.length - 1

  return (
    <div className="sheet-backdrop setup-backdrop">
      <div className="setup" role="dialog" aria-modal="true" aria-label="Set up your profile">
        <header className="setup-head">
          <div>
            <p className="setup-step-label">
              {editMode ? 'Your profile' : `Step ${step + 1} of ${steps.length}`}
            </p>
            <h2>{steps[step]}</h2>
          </div>
          {editMode ? (
            <button className="sheet-close static" onClick={onDone} aria-label="Close">
              <XIcon size={14} />
            </button>
          ) : (
            <button className="setup-skip" onClick={() => save({ skipQuiz: true })}>
              Finish later
            </button>
          )}
        </header>

        {!editMode && (
          <p className="setup-reassure">
            Nothing here is required. Whatever you skip, you can add later from Home — and until
            you do, TeamUp shows you all of campus rather than guessing your field.
          </p>
        )}

        <div className="setup-dots" aria-hidden="true">
          {steps.map((_, i) => (
            <span key={i} className={i === step ? 'on' : i < step ? 'done' : ''} />
          ))}
        </div>

        {step === 0 && (
          <div className="setup-body">
            <div className="photo-picker">
              <Avatar name={me.name} photoUrl={photoUrl} size={84} className="photo-current" />
              <div className="photo-options">
                <button className="btn ghost small" onClick={() => fileRef.current?.click()}>
                  Upload photo
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={onUpload}
                  aria-label="Upload a profile photo"
                />
                <p className="photo-note">
                  No photo? You get an initials tile like this one. Pick a color if you want.
                </p>
                <div className="photo-presets">
                  <button
                    className={`photo-preset ${photoUrl === '' ? 'on' : ''}`}
                    onClick={() => setPhotoUrl('')}
                    aria-label="Use the automatic color"
                  >
                    <Avatar name={me.name} photoUrl="" size={30} />
                  </button>
                  {TILE_HUES.map((hue) => (
                    <button
                      key={hue}
                      className={`photo-preset ${photoUrl === `gen:${hue}` ? 'on' : ''}`}
                      onClick={() => setPhotoUrl(`gen:${hue}`)}
                      aria-label="Use this color"
                    >
                      <Avatar name={me.name} photoUrl={`gen:${hue}`} size={30} />
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <label className="field">
              Name
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
            </label>
            <label className="field">
              Year
              <select value={year} onChange={(e) => setYear(e.target.value)}>
                {/* blank stays selectable: year is optional and, when unset,
                    the year-proximity factor is simply excluded from scoring */}
                <option value="">Prefer not to say</option>
                {YEARS.map((y) => (
                  <option key={y}>{y}</option>
                ))}
              </select>
            </label>
            <div className="field combo">
              Major
              <input
                value={majorOpen ? majorQuery : major}
                onFocus={() => {
                  setMajorOpen(true)
                  setMajorQuery('')
                }}
                onChange={(e) => setMajorQuery(e.target.value)}
                placeholder="Start typing, e.g. const…"
                maxLength={40}
                role="combobox"
                aria-expanded={majorOpen}
                aria-label="Major"
              />
              {majorOpen && (
                <ul className="combo-list">
                  {(majorQuery.trim() ? majorMatches : MAJORS.slice(0, 6)).map((m) => (
                    <li key={m.id}>
                      <button
                        type="button"
                        className="combo-option"
                        onClick={() => {
                          setMajorId(m.id)
                          setMajor(m.name)
                          setMajorOpen(false)
                        }}
                      >
                        {m.name}
                      </button>
                    </li>
                  ))}
                  {majorQuery.trim() && majorMatches.length === 0 && (
                    <li>
                      <button
                        type="button"
                        className="combo-option other"
                        onClick={() => {
                          setMajorId('other')
                          setMajor(majorQuery.trim().slice(0, 40))
                          setMajorOpen(false)
                        }}
                      >
                        Use “{majorQuery.trim().slice(0, 30)}” (not in our list)
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </div>
            <label className="field">
              Bio
              <textarea
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                maxLength={160}
                rows={3}
                placeholder="A couple of sentences about what you build and what you’re like on a team."
              />
            </label>
            <label className="settings-row plain">
              <span>
                Use my year in matching
                <span className="settings-note">
                  Optional. Nudges you toward people close to your year. Never blocks anyone.
                </span>
              </span>
              <span className={`switch ${matchOnYear ? 'on' : ''}`}>
                <input
                  type="checkbox"
                  checked={matchOnYear}
                  onChange={() => setMatchOnYear((v) => !v)}
                />
              </span>
            </label>
          </div>
        )}

        {step === 1 && (
          <div className="setup-body">
            <p className="setup-hint">
              Tap a skill to set your level. One dot: used it in a class. Two: built something
              real with it. Three: you’re the person others ask.
            </p>
            {!homeCluster && (
              <div className="cluster-browse">
                <h4 className="skill-cluster-h">
                  Browse by area <em>optional</em>
                </h4>
                <div className="chip-row">
                  {SKILL_CLUSTERS.map((c) => (
                    <button
                      key={c.id}
                      className={`skill-chip pick ${browseId === c.id ? 'needed' : ''}`}
                      aria-pressed={browseId === c.id}
                      onClick={() => setBrowseId((cur) => (cur === c.id ? null : c.id))}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {shownCluster && (
              <SkillGroup
                title={homeCluster ? `For ${major.trim() || 'your major'}` : shownCluster.label}
                names={majorSkills}
                levelOf={levelOf}
                cycle={cycleSkill}
              />
            )}
            <SkillGroup title="Useful on any team" names={popular} levelOf={levelOf} cycle={cycleSkill} />
            {additions.length > 0 && (
              <SkillGroup title="Your additions" names={additions} levelOf={levelOf} cycle={cycleSkill} />
            )}

            <label className="field" style={{ marginTop: 18 }}>
              Add any skill
              <input
                value={skillQuery}
                onChange={(e) => setSkillQuery(e.target.value)}
                placeholder="Search the full list, e.g. Backend, Illustration…"
              />
            </label>
            {skillMatches.length > 0 && (
              <div className="chip-row">
                {skillMatches.map((name) => (
                  <button
                    key={name}
                    className="skill-chip pick"
                    title={SKILL_INFO[name]}
                    onClick={() => {
                      cycleSkill(name)
                      setSkillQuery('')
                    }}
                  >
                    + {name}
                  </button>
                ))}
              </div>
            )}
            {skillQuery.trim() && skillMatches.length === 0 && (
              <p className="empty-sub">Nothing matches. Try another word.</p>
            )}

            {skills.filter((s) => s.level >= 2).length > 0 && (
              <div className="evidence-block">
                <p className="setup-hint">
                  If you want, add a line about how you’ve used each one.
                </p>
                {skills
                  .filter((s) => s.level >= 2)
                  .map((s) => (
                    <label key={s.name} className="field evidence-field">
                      {s.name}: how have you used it?
                      <input
                        value={s.evidence ?? ''}
                        onChange={(e) => setEvidence(s.name, e.target.value)}
                        maxLength={90}
                        placeholder={EVIDENCE_HINTS[s.name] ?? 'e.g. a project where you used it'}
                      />
                    </label>
                  ))}
              </div>
            )}
          </div>
        )}

        {step === 2 && (
          <div className="setup-body">
            <section className="setup-section">
              <h3 className="setup-section-h">
                What do you want to do on a team? <em>pick any</em>
              </h3>
              <p className="setup-hint">
                What you want to be, not what you can do — your skills already cover that.
                Someone with design skills might still want to be the presenter. This is how
                people filter a 300-person lecture down to the handful worth reading.
              </p>
              <div className="chip-row">
                {TEAM_ROLES.map((role) => (
                  <button
                    key={role}
                    className={`skill-chip pick ${desiredRoles.includes(role) ? 'needed' : ''}`}
                    aria-pressed={desiredRoles.includes(role)}
                    title={ROLE_INFO[role]}
                    onClick={() =>
                      setDesiredRoles((cur) =>
                        cur.includes(role) ? cur.filter((r) => r !== role) : [...cur, role],
                      )
                    }
                  >
                    {role}
                  </button>
                ))}
              </div>
            </section>

            <section className="setup-section">
              <h3 className="setup-section-h">How much time can you give?</h3>
              <div className="commit-grid">
                {COMMITMENTS.map((c) => (
                  <button
                    key={c.level}
                    className={`commit-card ${commitment === c.level ? 'on' : ''}`}
                    aria-pressed={commitment === c.level}
                    onClick={() => setCommitment(c.level)}
                  >
                    <strong>{c.label}</strong>
                    <span>{c.hint}</span>
                  </button>
                ))}
              </div>
            </section>

            <section className="setup-section">
              <h3 className="setup-section-h">Five quick either/ors</h3>
              <p className="setup-hint">
                These match you with compatible teammates. Skip and we just leave working style
                out of your matches.
              </p>
            {QUIZ.map((item, i) => (
              <fieldset key={i} className="quiz-q">
                <legend>{item.q}</legend>
                <div className="quiz-options">
                  {[item.a, item.b].map((label, side) => (
                    <button
                      key={side}
                      className={`quiz-option ${quiz[i] === side ? 'on' : ''}`}
                      aria-pressed={quiz[i] === side}
                      onClick={() =>
                        setQuiz((cur) => cur.map((v, j) => (j === i ? side : v)))
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </fieldset>
            ))}
            </section>

            <section className="setup-section">
              <h3 className="setup-section-h">
                Looking for <em>optional</em>
              </h3>
              <input
                className="setup-input"
                value={lookingFor}
                onChange={(e) => setLookingFor(e.target.value)}
                maxLength={80}
                placeholder="e.g. a designer who prototypes fast"
                aria-label="What you're looking for in a teammate"
              />
            </section>
          </div>
        )}

        {step === 3 && (
          <div className="setup-body">
            <section className="setup-section">
              <h3 className="setup-section-h">Your classes</h3>
              <p className="setup-hint">
                Classmates only see a class while its switch is on. We never show attendance or
                location.
              </p>
              <input
                className="setup-input"
                value={classQuery}
                onChange={(e) => setClassQuery(e.target.value)}
                placeholder="Search all UCI courses — ics 162, bio 94, databases"
                aria-label="Search courses"
              />
              {searching && (
              <p className="setup-status">
                {offlineCatalog ? 'Searching the offline sample…' : 'Searching all 9,306 UCI courses…'}
              </p>
            )}
            {offlineCatalog && !searching && (
              <p className="setup-status warn">
                Offline: searching a 20-course sample, not the full catalog. Run{' '}
                <code>npm run dev:api</code> to search all 9,306 UCI courses. You can still type
                any course code and add it.
              </p>
            )}
              {catalogMatches.length > 0 && (
                <ul className="course-results">
                  {catalogMatches.map((c) => (
                    <li key={c.code}>
                      <button className="course-result" onClick={() => addClass(c.code)}>
                        <strong>{c.code}</strong>
                        <span>{c.title}</span>
                        <em>Add</em>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {classQuery.trim().length >= 2 && !searching && catalogMatches.length === 0 && (
                <div className="course-fallback">
                  <p className="setup-status">
                    {offlineCatalog
                      ? 'Not in the offline sample — add it as typed and it will be kept.'
                      : 'No UCI course matches that. You can still add it as typed.'}
                  </p>
                  <button
                    className="btn ghost small"
                    onClick={() => addClass(classQuery.trim().toUpperCase().slice(0, 20))}
                  >
                    Add “{classQuery.trim().toUpperCase().slice(0, 20)}”
                  </button>
                </div>
              )}

              {/* the list of what you've added sits directly under the search
                  that adds to it — it used to render below the clubs block, so
                  a newly added class appeared far off screen */}
              {classes.length > 0 ? (
                <div className="class-optin">
                  {classes.map((c) => (
                    <div key={c.code} className="class-optin-row">
                      <button
                        className="course-remove"
                        onClick={() => removeClass(c.code)}
                        aria-label={`Remove ${c.code}`}
                      >
                        <XIcon size={10} />
                      </button>
                      <span className="course-code">{c.code}</span>
                      <span className="class-optin-vis">{c.visible ? 'Visible' : 'Hidden'}</span>
                      <span className={`switch ${c.visible ? 'on' : ''}`}>
                        <input
                          type="checkbox"
                          checked={c.visible}
                          onChange={() => toggleClass(c.code)}
                          aria-label={`Show ${c.code} to classmates`}
                        />
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="setup-status">Nothing added yet. You can do this any time.</p>
              )}
            </section>

            <section className="setup-section">
              <h3 className="setup-section-h">
                Clubs &amp; orgs <em>optional</em>
              </h3>
              <p className="setup-hint">
                Shown so people can find teammates in their orgs. We don’t verify membership.
              </p>
              <input
                className="setup-input"
                value={clubQuery}
                onChange={(e) => setClubQuery(e.target.value)}
                placeholder="e.g. Hack at UCI, Circle K…"
                aria-label="Add a club"
              />
              {clubMatches.length > 0 && (
                <div className="chip-row">
                  {clubMatches.map((c) => (
                    <button key={c} className="skill-chip pick" onClick={() => addClub(c)}>
                      + {c}
                    </button>
                  ))}
                </div>
              )}
              {clubQuery.trim() && clubMatches.length === 0 && (
                <button
                  className="btn ghost small"
                  onClick={() => addClub(clubQuery.trim().slice(0, 40))}
                >
                  Add “{clubQuery.trim().slice(0, 30)}”
                </button>
              )}
              {clubs.length > 0 && (
                <div className="chip-row" style={{ marginTop: 10 }}>
                  {clubs.map((c) => (
                    <button
                      key={c}
                      className="skill-chip pick needed"
                      onClick={() => setClubs((cur) => cur.filter((x) => x !== c))}
                      aria-label={`Remove ${c}`}
                    >
                      {c} ×
                    </button>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
        <footer className="setup-foot">
          {step > 0 ? (
            <button className="btn ghost" onClick={() => setStep(step - 1)}>
              Back
            </button>
          ) : (
            <span />
          )}
          <button className="btn primary" onClick={() => (last ? save() : setStep(step + 1))}>
            {last ? (editMode ? 'Save' : 'Start scouting') : 'Continue'}
          </button>
        </footer>
      </div>
    </div>
  )
}

function SkillGroup({
  title,
  names,
  levelOf,
  cycle,
}: {
  title: string
  names: string[]
  levelOf: (n: string) => number
  cycle: (n: string) => void
}) {
  if (names.length === 0) return null
  return (
    <section className="skill-cluster">
      <h4 className="skill-cluster-h">{title}</h4>
      <div className="chip-row">
        {names.map((name) => {
          const level = levelOf(name)
          return (
            <button
              key={name}
              className={`skill-chip pick ${level > 0 ? 'needed' : ''}`}
              aria-pressed={level > 0}
              title={SKILL_INFO[name]}
              onClick={() => cycle(name)}
            >
              {name}
              {level > 0 && (
                <span className="skill-dots">
                  {'●'.repeat(level)}
                  {'○'.repeat(3 - level)}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </section>
  )
}
