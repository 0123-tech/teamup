import type { Skill, User } from '../types'

/**
 * Ranking for the Find grid.
 *
 * This ORDERS the grid. It never decides, filters, or hides. Most matching is
 * done by the user reading bios — the score only chooses who they read first,
 * which is exactly why it can afford to be this small. See docs/team-model.md.
 *
 * Four signals, and the direction of each is the whole design:
 *
 *   commitment  SIMILAR    — you want someone putting in the same hours
 *   style       SIMILAR    — compatible habits, skipped if either skipped the quiz
 *   skills      DIFFERENT  — reward what they bring that you don't have
 *   activity    tiebreaker — don't recommend people who've gone quiet
 *
 * Scoring skills as similarity would be backwards: a closeness score ranks the
 * person most like you first, and a team of five of you is not a team. Habits
 * should match; capabilities should complement.
 *
 * There is deliberately NO shared-context factor. Find is always scoped to a
 * class, an event, or all-campus, so everyone in view already shares that
 * context — scoping absorbed the factor that used to carry it.
 */

/** The one place to tune. Weights are relative; absent factors drop out. */
export const WEIGHTS = {
  /** what they bring that you lack — the most actionable signal */
  skills: 0.35,
  /** hours per week, the best single predictor that a team survives */
  commitment: 0.3,
  /** working-style compatibility from the 5-question quiz */
  style: 0.25,
  /** recently active and not already on a full team */
  activity: 0.1,
}

const MAX_COMMIT_GAP = 3
const FRESH_WINDOW_DAYS = 14
/** novel-skill strength (levels summed) that counts as full marks */
const COMPLEMENT_TARGET = 5
/**
 * How much of the score survives when NO factor has data. Keeps a thin profile
 * from showing 99% on the strength of one shared dropdown answer, without
 * crushing the ordering — relative rank is unaffected, only the claim is.
 */
const CONFIDENCE_FLOOR = 0.62

export interface ScoreContext {
  viewer: User
  /** ids of people who have already expressed interest in the viewer */
  interestedInYou?: string[]
  /** ids the viewer sent to the back of the grid ("not right now") */
  deprioritized?: string[]
}

export interface Scored {
  user: User
  percent: number
  /** one plain-English clause per reason, at most two, joined with · */
  why: string
  /** they expressed interest first — floats to the top of the grid */
  wantsYou: boolean
  /** the viewer pushed them back; still reachable, just not up front */
  deprioritized: boolean
  /** per-factor values, for tuning. Absent keys didn't apply. */
  parts: Partial<Record<keyof typeof WEIGHTS, number>>
  /**
   * 0..1 — how much of the model actually had data to work with. A viewer who
   * skipped the skills step and the quiz leaves only commitment and activity,
   * which is barely a signal; the percent is damped to say so.
   */
  confidence: number
}

const norm = (s: string) => s.trim().toLowerCase()

/**
 * Skills they have that the viewer doesn't, weighted by claimed level so a
 * strong novel skill counts more than a dabbled one.
 */
function novelSkills(viewer: User, candidate: User): Skill[] {
  const mine = new Set(viewer.skills.map((s) => norm(s.name)))
  return candidate.skills.filter((s) => !mine.has(norm(s.name)))
}

/**
 * Working-style closeness. Axes:
 * [planner↔improviser, early↔night, lead↔support, async↔sync, ship↔polish]
 *
 * Similarity wins on every axis EXCEPT lead↔support (index 2), where
 * complements score best — two people who both want to lead will collide.
 */
function styleCloseness(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length)
  if (n === 0) return 0
  let sum = 0
  for (let i = 0; i < n; i++) {
    const gap = Math.abs(a[i] - b[i])
    sum += i === 2 ? gap : 1 - gap
  }
  return sum / n
}

export function scoreCandidate(candidate: User, ctx: ScoreContext): Scored {
  const { viewer } = ctx
  const parts: Scored['parts'] = {}

  // A. Skills — COMPLEMENT. Needs skills on both sides to mean anything: with
  // a blank profile everything looks novel, which is noise, not a signal.
  const novel = novelSkills(viewer, candidate)
  if (viewer.skills.length > 0 && candidate.skills.length > 0) {
    const strength = novel.reduce((sum, s) => sum + s.level, 0)
    parts.skills = Math.min(1, strength / COMPLEMENT_TARGET)
  }

  // B. Commitment — SIMILAR
  parts.commitment = 1 - Math.abs(viewer.commitment - candidate.commitment) / MAX_COMMIT_GAP

  // C. Working style — SIMILAR, only when both took the quiz. A skipped quiz
  // drops the factor rather than scoring zero: not answering is not a flaw.
  if (viewer.style?.length && candidate.style?.length) {
    parts.style = styleCloseness(viewer.style, candidate.style)
  }

  // D. Activity — a tiebreaker that keeps dormant profiles off the front page
  parts.activity =
    candidate.lastActiveDaysAgo <= FRESH_WINDOW_DAYS && !candidate.onFullTeam ? 1 : 0.4

  // Average the factors that applied. No renormalization machinery — just
  // divide by the weight actually in play.
  const present = Object.entries(parts) as [keyof typeof WEIGHTS, number][]
  const totalWeight = present.reduce((sum, [k]) => sum + WEIGHTS[k], 0)
  const allWeight = Object.values(WEIGHTS).reduce((sum, w) => sum + w, 0)
  const score01 = totalWeight > 0
    ? present.reduce((sum, [k, v]) => sum + WEIGHTS[k] * v, 0) / totalWeight
    : 0

  // Damp the number by how much we actually knew. Without this, a viewer who
  // skipped setup sees a wall of identical 99% matches computed from nothing
  // but "you both picked Steady" — which is both useless to scan and a
  // confidence the data can't support.
  const confidence = totalWeight / allWeight
  const damped = score01 * (CONFIDENCE_FLOOR + (1 - CONFIDENCE_FLOOR) * confidence)

  return {
    user: candidate,
    // capped at 99: a round 100 would claim a precision this data doesn't have
    percent: Math.min(99, Math.round(damped * 100)),
    confidence,
    why: explain(viewer, candidate, novel, parts, !!ctx.interestedInYou?.includes(candidate.id)),
    wantsYou: !!ctx.interestedInYou?.includes(candidate.id),
    deprioritized: !!ctx.deprioritized?.includes(candidate.id),
    parts,
  }
}

/**
 * The line under each card. Every reason has to survive being said out loud in
 * a short clause — if a factor can't be phrased that way it probably shouldn't
 * be in the score at all.
 */
function explain(
  viewer: User,
  candidate: User,
  novel: Skill[],
  parts: Scored['parts'],
  wantsYou: boolean,
): string {
  const clauses: { weight: number; text: string }[] = []

  if (wantsYou) {
    // not a scoring factor, but it's the most useful thing to say
    clauses.push({ weight: 99, text: 'Wants to team up with you' })
  }

  if (parts.skills !== undefined && novel.length > 0) {
    const best = [...novel].sort((a, b) => b.level - a.level)[0]
    clauses.push({
      weight: WEIGHTS.skills * parts.skills,
      // skill names keep their own casing — lowercasing mangles the acronyms
      // in the catalog (UX Design, CAD & 3D modeling, BIM & Blueprints)
      text: `Does ${best.name}, you don't`,
    })
  }

  // Commitment still SCORES, but it isn't said. "Serious to your all-in" and
  // "Both steady" read as a verdict on someone's effort, and the profile shows
  // their pace anyway. The line is for what they bring.

  if (parts.style !== undefined && parts.style >= 0.66) {
    clauses.push({ weight: WEIGHTS.style * parts.style, text: 'Compatible working styles' })
  }

  // A class in common is worth saying even though it isn't scored (Find is
  // already scoped by class, so it can't reorder anyone)
  const shared = candidate.classes.find(
    (c) => c.visible && viewer.classes.some((v) => v.code === c.code),
  )
  if (shared) clauses.push({ weight: 0.01, text: `Also in ${shared.code}` })

  clauses.sort((a, b) => b.weight - a.weight)
  // Nothing worth saying is said as nothing. It used to fall back to "New
  // here, say hi" for people who'd been here for months.
  return clauses.slice(0, 2).map((c) => c.text).join(' · ')
}

export interface RankOptions extends ScoreContext {
  /** ids to leave out entirely (already on your court, etc.) */
  exclude?: string[]
  /** scope: only people who opted this class into visibility */
  classCode?: string
}

/**
 * Hard filters REMOVE; the score only orders what survives.
 *
 * Order: anyone the viewer pushed back goes last no matter what (it was an
 * explicit "not right now"), then people who expressed interest first, then
 * by score.
 */
export function rankCandidates(candidates: User[], opts: RankOptions): Scored[] {
  const excluded = new Set(opts.exclude ?? [])
  const eligible = candidates.filter((c) => {
    if (c.id === opts.viewer.id || excluded.has(c.id)) return false
    // class scope honours each person's per-class visibility switch
    if (opts.classCode) {
      const visible = c.classes.filter((k) => k.visible).map((k) => k.code)
      if (!visible.includes(opts.classCode)) return false
    }
    return true
  })

  return eligible
    .map((c) => scoreCandidate(c, opts))
    .sort(
      (a, b) =>
        Number(a.deprioritized) - Number(b.deprioritized) ||
        Number(b.wantsYou) - Number(a.wantsYou) ||
        b.percent - a.percent ||
        a.user.lastActiveDaysAgo - b.user.lastActiveDaysAgo,
    )
}
