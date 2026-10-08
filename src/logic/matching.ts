import { clusterOf, typeLabel } from '../data/domains'
import type { CampusEvent, Draft, Project, User } from '../types'

/**
 * Tunable weights — the one place to calibrate ranking. Sums to 1.0.
 * Factors a candidate hasn't opted into (style quiz skipped, year matching
 * off) are EXCLUDED and the remaining weights renormalized — missing data is
 * never a penalty. See 04_matching_algorithm.md for the base model.
 */
export const WEIGHTS = {
  roleFit: 0.3, // complementarity: fills a role the team still needs (heaviest)
  level: 0.17, // closeness of calibrated caliber, not superiority
  mutual: 0.18, // they already drafted you — strongest predictor a match forms
  context: 0.12, // same class / event / project type
  avail: 0.07, // commitment match (casual … intense)
  style: 0.09, // working-style compatibility (quiz; complements skills)
  yearProx: 0.03, // soft year-proximity tiebreaker — tiny by design, see below
  fresh: 0.04, // tie-breaker: recently active, not on a full team
}

const MAX_LEVEL_GAP = 2
const MAX_COMMIT_GAP = 3
const FRESH_WINDOW_DAYS = 14
/** self-rated levels without an evidence line are discounted by this much —
 * inflation isn't "verified" away, it's just made costlier (pass 4a) */
const UNEVIDENCED_DISCOUNT = 0.5

export interface ScoreContext {
  viewer: User
  project: Project
  /** users already placed on the viewer's court (open roles are computed against them) */
  teammates: User[]
  /** drafts made BY candidates (to detect "they drafted you") */
  incomingDrafts: Draft[]
  events: CampusEvent[]
  /** optional Find scope override (e.g. browsing a class from Home) */
  classCode?: string
  eventId?: string
}

export interface Scored {
  user: User
  percent: number
  why: string
  wantsYou: boolean
  coldStart: boolean
  subs: Partial<Record<keyof typeof WEIGHTS, number>>
}

const norm = (s: string) => s.trim().toLowerCase()

export const coversRole = (u: User, role: string) =>
  u.skills.some((s) => norm(s.name) === norm(role))

export function openRoles(project: Project, teammates: User[]): string[] {
  return project.neededRoles.filter((r) => !teammates.some((t) => coversRole(t, r)))
}

/** anti-inflation: an unevidenced self-rating counts half a level lower (min 1) */
const calibrated = (s: User['skills'][number]) =>
  s.evidence?.trim() ? s.level : Math.max(1, s.level - UNEVIDENCED_DISCOUNT)

const avgLevel = (u: User, relevantRoles: string[]): number => {
  const relevant = u.skills.filter((s) => relevantRoles.some((r) => norm(r) === norm(s.name)))
  const pool = relevant.length > 0 ? relevant : u.skills
  if (pool.length === 0) return 1
  return pool.reduce((sum, s) => sum + calibrated(s), 0) / pool.length
}

const visibleClasses = (u: User) => u.classes.filter((c) => c.visible).map((c) => c.code)

const yearNum = (year: string): number | null => {
  const m = year.match(/(\d)/)
  if (m) return Number(m[1])
  return /grad/i.test(year) ? 5 : null
}

/**
 * Working-style compatibility. Axes: [planner↔improviser, early↔night,
 * lead↔support, async↔sync, ship-fast↔polish]. Similarity is rewarded on
 * every axis EXCEPT lead↔support, where complementary scores best (two
 * leaders clash; a leader + a supporter mesh).
 */
const styleCompat = (a: number[], b: number[]): number => {
  const n = Math.min(a.length, b.length)
  if (n === 0) return 0
  let sum = 0
  for (let i = 0; i < n; i++) {
    const diff = Math.abs(a[i] - b[i])
    sum += i === 2 ? diff : 1 - diff // axis 2 (lead↔support): opposites attract
  }
  return sum / n
}

export function scoreCandidate(candidate: User, ctx: ScoreContext): Scored {
  const { viewer, project, teammates, incomingDrafts, events } = ctx
  const classCode = ctx.classCode ?? project.classCode
  const eventId = ctx.eventId ?? project.eventId

  // A. Role fit / complementarity — scored against OPEN roles only
  const open = openRoles(project, teammates)
  const coveredOpen = open.filter((r) => coversRole(candidate, r))
  const coveredButFilled = project.neededRoles.filter(
    (r) => !open.includes(r) && coversRole(candidate, r),
  )
  // Assumption: base 0.85 for covering one open role so the breadth bonus is meaningful, cap 1.0
  const roleFit =
    coveredOpen.length > 0
      ? Math.min(1, 0.85 + (coveredOpen.length - 1) * 0.1 + 0.05)
      : coveredButFilled.length > 0
        ? 0.4
        : 0.05
  const coldStart = project.neededRoles.length === 0

  // B. Skill-level match — closeness of CALIBRATED caliber, both directions
  const myLevel = avgLevel(viewer, project.neededRoles)
  const theirLevel = avgLevel(candidate, project.neededRoles)
  const level = 1 - Math.abs(myLevel - theirLevel) / MAX_LEVEL_GAP

  // C. Mutual interest — have they asked to join your court?
  const theirDraft = incomingDrafts.find(
    (d) => d.byUserId === candidate.id && d.targetUserId === viewer.id,
  )
  const mutual = theirDraft ? (theirDraft.target === 'court' ? 1 : 0.7) : 0

  // D. Shared context — class > event > project type
  const candClasses = visibleClasses(candidate)
  const sameClass = classCode
    ? candClasses.includes(classCode)
    : visibleClasses(viewer).some((c) => candClasses.includes(c))
  const sameEvent = eventId ? candidate.interestedEventIds.includes(eventId) : false
  const sameType = candidate.preferredTypes.includes(project.type)
  const vc = clusterOf(viewer)
  const sameField = !!vc && clusterOf(candidate)?.id === vc.id
  const context = Math.max(
    sameClass ? 1 : 0,
    sameEvent ? 0.9 : 0,
    sameField ? 0.6 : 0,
    sameType ? 0.5 : 0,
  )

  // E. Availability / commitment match
  const avail = 1 - Math.abs(viewer.commitment - candidate.commitment) / MAX_COMMIT_GAP

  // F. Working-style compatibility — only when BOTH took the quiz
  const styleAvailable = !!viewer.style?.length && !!candidate.style?.length
  const style = styleAvailable ? styleCompat(viewer.style!, candidate.style!) : 0

  // G. Year proximity — a soft tiebreaker, never a filter. FAIRNESS GUARD:
  // opt-out via matchOnYear=false on either side (or unparseable year)
  // excludes it entirely — skipping never penalizes. The reason line only
  // ever says "Similar year"; no age-like data is surfaced or stored.
  const vy = yearNum(viewer.year)
  const cy = yearNum(candidate.year)
  const yearAvailable =
    viewer.matchOnYear !== false && candidate.matchOnYear !== false && vy !== null && cy !== null
  const yearProx = yearAvailable ? 1 - Math.min(Math.abs(vy! - cy!), 4) / 4 : 0

  // H. Freshness — never dominates, avoids recommending ghosts
  const fresh =
    candidate.lastActiveDaysAgo <= FRESH_WINDOW_DAYS && !candidate.onFullTeam ? 1 : 0.4

  // Combine: drop unavailable factors (cold-start role fit, skipped quiz,
  // year opt-out) and renormalize the remaining weights so nobody is
  // penalized for missing data.
  const active: [keyof typeof WEIGHTS, number][] = []
  if (!coldStart) active.push(['roleFit', roleFit])
  active.push(['level', level], ['mutual', mutual], ['context', context], ['avail', avail])
  if (styleAvailable) active.push(['style', style])
  if (yearAvailable) active.push(['yearProx', yearProx])
  active.push(['fresh', fresh])

  const totalWeight = active.reduce((sum, [k]) => sum + WEIGHTS[k], 0)
  const score01 = active.reduce((sum, [k, v]) => sum + WEIGHTS[k] * v, 0) / totalWeight
  const subs = Object.fromEntries(active) as Scored['subs']

  // The "why" line: top 1–2 reasons by weighted contribution
  const reasons: { contribution: number; text: string }[] = []
  if (!coldStart && coveredOpen.length > 0) {
    reasons.push({ contribution: WEIGHTS.roleFit * roleFit, text: `Fills your ${coveredOpen[0]} gap` })
  } else if (!coldStart && coveredButFilled.length > 0) {
    reasons.push({ contribution: WEIGHTS.roleFit * roleFit, text: `Adds ${coveredButFilled[0]} depth` })
  }
  if (mutual > 0) {
    reasons.push({
      contribution: WEIGHTS.mutual * mutual,
      text: 'Asked to join your court',
    })
  }
  if (context > 0) {
    const eventName = events.find((e) => e.id === eventId)?.name
    const text = sameClass
      ? `In ${classCode ?? 'your class'}`
      : sameEvent && eventName
        ? `Going to ${eventName}`
        : sameField
          ? 'In your corner of campus'
          : `Into ${typeLabel(project.type)}s`
    reasons.push({ contribution: WEIGHTS.context * context, text })
  }
  if (styleAvailable && style >= 0.7) {
    reasons.push({ contribution: WEIGHTS.style * style, text: 'Compatible working styles' })
  }
  if (level >= 0.6) {
    reasons.push({ contribution: WEIGHTS.level * level, text: 'Similar experience level' })
  }
  if (yearAvailable && yearProx >= 0.75) {
    reasons.push({ contribution: WEIGHTS.yearProx * yearProx, text: 'Similar year' })
  }
  reasons.sort((a, b) => b.contribution - a.contribution)
  const why = reasons.slice(0, 2).map((r) => r.text).join(' · ') || 'New here, say hi'

  return {
    user: candidate,
    // Cap at 99 — a "perfect" score would fake precision the data doesn't have
    percent: Math.min(99, Math.round(score01 * 100)),
    why,
    wantsYou: mutual > 0,
    coldStart,
    subs,
  }
}

/**
 * Hard filters remove, they don't rank: already on your court/bench, and — when
 * scoped to a class — anyone who hasn't opted into that class. Then score & sort.
 */
export function rankCandidates(candidates: User[], ctx: ScoreContext): Scored[] {
  const placedIds = new Set(ctx.teammates.map((t) => t.id))
  const eligible = candidates.filter((c) => {
    if (c.id === ctx.viewer.id || placedIds.has(c.id)) return false
    if (ctx.classCode && !visibleClasses(c).includes(ctx.classCode)) return false
    return true
  })
  return eligible
    .map((c) => scoreCandidate(c, ctx))
    .sort(
      (a, b) =>
        b.percent - a.percent ||
        (b.subs.fresh ?? 0) - (a.subs.fresh ?? 0) ||
        a.user.lastActiveDaysAgo - b.user.lastActiveDaysAgo,
    )
}
