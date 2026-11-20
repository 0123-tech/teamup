/**
 * Behaviour checks for the Find ranking. `npm run check`
 *
 * A plain tsx script rather than a test framework — one fewer dependency, and
 * it runs anywhere node does. Assertions are about BEHAVIOUR, not exact
 * numbers, so tuning `WEIGHTS` shouldn't break them. If a change here fails,
 * read docs/team-model.md before "fixing" the test: most of these encode a
 * decision, not an implementation detail.
 */
import { rankCandidates, scoreCandidate, WEIGHTS } from '../src/logic/matching'
import { MAJORS, SKILL_CLUSTERS } from '../src/data/domains'
import type { Skill, User } from '../src/types'

const sk = (name: string, level: 1 | 2 | 3): Skill => ({ name, level })
const person = (id: string, p: Partial<User> = {}): User => ({
  id,
  name: id,
  photoUrl: '',
  year: '3rd year',
  major: 'Dance',
  majorId: 'dance',
  bio: '',
  skills: [],
  classes: [],
  commitment: 3,
  lastActiveDaysAgo: 0,
  onFullTeam: false,
  interestedEventIds: [],
  preferredTypes: [],
  ...p,
})

/**
 * A synthetic cohort, built here rather than imported.
 *
 * The app used to ship 14 sample students and these checks borrowed them. The
 * app has no sample people any more — it shows real accounts only — but the
 * de-bias guard below still needs a campus to rank, so the campus is a test
 * fixture now, which is what it always was.
 *
 * ONE PERSON PER SKILL CLUSTER, derived from MAJORS so the breadth can't rot:
 * adding a cluster to the app adds them to this cohort automatically. Each
 * one gets their own cluster's skills, so no field is quietly better
 * equipped than another.
 */
const COHORT: User[] = SKILL_CLUSTERS.map((cluster, i) => {
  const major = MAJORS.find((m) => m.cluster === cluster.id)
  return person(`c_${cluster.id}`, {
    major: major?.name ?? cluster.label,
    majorId: major?.id,
    skills: cluster.skills.slice(0, 3).map((name) => sk(name, 3)),
    // spread so the ordering is deterministic without being cluster-ordered
    commitment: ([2, 3, 4, 3] as const)[i % 4],
    lastActiveDaysAgo: i % 5,
  })
})

const checks: { label: string; ok: boolean; detail: string }[] = []
const chk = (label: string, ok: boolean, detail = '') => checks.push({ label, ok, detail })

// A frontend dev who wants to put in serious hours.
const me = person('me', { skills: [sk('Frontend dev', 3)], commitment: 3 })
const score = (c: User, ctx: Record<string, unknown> = {}) =>
  scoreCandidate(c, { viewer: me, ...ctx })

const clone = person('clone', { skills: [sk('Frontend dev', 3)], commitment: 3 })
const complement = person('complement', { skills: [sk('UX Design', 3)], commitment: 3 })
const lazy = person('lazy', { skills: [sk('UX Design', 3)], commitment: 1 })
const dormant = person('dormant', { skills: [sk('UX Design', 3)], lastActiveDaysAgo: 90 })

chk('weights sum to 1', Math.abs(Object.values(WEIGHTS).reduce((a, b) => a + b, 0) - 1) < 1e-9)

// THE load-bearing one. Skills are scored as complement, never similarity:
// a closeness score ranks the person most like you first, and a team of five
// of you is not a team.
const cloneScore = score(clone).percent
const complementScore = score(complement).percent
chk(
  'a complementary candidate beats your own clone',
  complementScore > cloneScore,
  `clone ${cloneScore}% vs complement ${complementScore}%`,
)

chk(
  'a commitment mismatch scores lower',
  score(lazy).percent < complementScore,
  `${score(lazy).percent}% vs ${complementScore}%`,
)
chk(
  'a dormant profile scores lower',
  score(dormant).percent < complementScore,
  `${score(dormant).percent}% vs ${complementScore}%`,
)

// Missing data drops the factor instead of scoring zero — not answering a
// question is not a flaw.
chk('style factor absent when the viewer skipped the quiz', score(complement).parts.style === undefined)
chk(
  'skills factor absent for a blank viewer profile',
  scoreCandidate(complement, { viewer: person('blank') }).parts.skills === undefined,
)

const quizMe = person('me', { skills: [sk('Frontend dev', 3)], style: [0.2, 0.2, 0.2, 0.2, 0.2] })
const quizThem = person('them', { skills: [sk('UX Design', 3)], style: [0.2, 0.2, 0.8, 0.2, 0.2] })
const styled = scoreCandidate(quizThem, { viewer: quizMe })
chk('style factor present when both answered', styled.parts.style !== undefined)
chk(
  'the lead/support axis rewards opposites',
  (styled.parts.style ?? 0) > 0.9,
  `style=${(styled.parts.style ?? 0).toFixed(2)} — 4 axes identical, lead/support inverted`,
)

// Confidence damping: the claim shrinks with the evidence, the order doesn't.
const thinViewer = person('thin', { commitment: 2 })
const thin = rankCandidates(COHORT, { viewer: thinViewer })
chk(
  'a profile with almost no data cannot show a 99% match',
  thin[0].percent < 90,
  `top score ${thin[0].percent}% with no skills and no quiz`,
)
chk('confidence is reported', thin[0].confidence < 1 && styled.confidence === 1)

// Ordering
const ranked = rankCandidates([clone, complement, lazy, dormant], {
  viewer: me,
  interestedInYou: ['lazy'],
  deprioritized: ['complement'],
})
chk(
  'someone who expressed interest floats to the top despite a lower score',
  ranked[0].user.id === 'lazy',
  `order: ${ranked.map((r) => r.user.id).join(' > ')}`,
)
chk(
  'a set-aside person sinks to the bottom despite the top score',
  ranked[ranked.length - 1].user.id === 'complement',
)
chk(
  'set-aside outranks the interest boost — explicit user intent wins',
  ranked.findIndex((r) => r.user.id === 'complement') >
    ranked.findIndex((r) => r.user.id === 'lazy'),
)
chk(
  'the viewer never appears in their own results',
  rankCandidates([me, clone], { viewer: me }).every((r) => r.user.id !== 'me'),
)

// Class scope is a consent boundary, not a convenience filter.
const optedIn = person('in', { classes: [{ code: 'ICS 162', visible: true }] })
const optedOut = person('out', { classes: [{ code: 'ICS 162', visible: false }] })
const scoped = rankCandidates([optedIn, optedOut], { viewer: me, classCode: 'ICS 162' })
chk(
  'class scope excludes people who switched that class off',
  scoped.length === 1 && scoped[0].user.id === 'in',
  `returned: ${scoped.map((r) => r.user.id).join(',') || 'nobody'}`,
)

// Reason lines have to read as English — if a factor can't be said in a short
// clause, it probably shouldn't be in the score.
const lines = [score(complement).why, score(lazy).why, score(clone).why]
chk('every reason line is short', lines.every((l) => l.length < 70), lines.join(' | '))
chk(
  'a complementary candidate gets a reason, and it names a skill',
  /^Does .+, you don't/.test(score(complement).why),
  score(complement).why,
)
// Commitment scores but is never SAID: "serious to your all-in" read as a
// verdict on someone's effort.
chk(
  'no reason line compares commitment',
  lines.every((l) => !/casual|steady|serious|all-in/i.test(l)),
  lines.join(' | '),
)

// The de-bias guard: a blank profile must not be funnelled toward one field.
// This is the regression that started the whole effort — the signed-in user
// was seeded with an Informatics major, so skipping setup produced a
// CS-flavoured feed. The cohort covers every cluster, so a model that
// favours any one of them fails here.
const blank = rankCandidates(COHORT, { viewer: person('blank', { major: '', majorId: undefined }) })
const topMajors = blank.slice(0, 5).map((r) => r.user.major)
chk(
  "a blank profile's top 5 is not dominated by one field",
  new Set(topMajors).size >= 4,
  topMajors.join(', '),
)
chk(
  "a blank profile's top result is not a CS-cluster major",
  !/Computer Science|Informatics|Software Engineering|Data Science/.test(topMajors[0]),
  `top: ${topMajors[0]}`,
)

let failed = 0
for (const { label, ok, detail } of checks) {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  [${detail}]` : ''}`)
}
console.log(`\n${checks.length - failed}/${checks.length} passed`)
process.exit(failed ? 1 : 0)
