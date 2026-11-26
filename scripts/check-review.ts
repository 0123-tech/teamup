/**
 * App Review's sign-in and its sandbox. `npm run check:review`
 *
 * The review account is the one sign-in that doesn't need an emailed code,
 * so this checks the two things that make that acceptable:
 *
 *   1. it's exactly one configured address, off when unconfigured, with
 *      the rate limits and a wrong-code refusal still in place
 *   2. the account lives in a sealed cohort: it sees only the seeded demo
 *      students, and no real student can see or reach it, or be reached
 *
 * Runs the real handlers in-process with the review env set (vercel dev
 * would fetch the project's env instead). Dev branch only: it rebuilds the
 * sandbox with review:seed, makes one campus account, and deletes both.
 */
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { neon } from '@neondatabase/serverless'

const url = process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL is not set (.env.local).')
const db = neon(url)

const checks: { label: string; ok: boolean; detail: string }[] = []
const chk = (label: string, ok: boolean, detail = '') => checks.push({ label, ok, detail })

const tag = Math.random().toString(36).slice(2, 7)
const EMAIL = `appreview-${tag}@teamup.invalid`
const CODE = String(100000 + Math.floor(Math.random() * 899999))

// ------------------------------------------------------------- harness

type Handler = (q: unknown, r: unknown) => Promise<void>
async function call(handler: Handler, method: string, query: Record<string, string>, body: object, token?: string) {
  let status = 200
  let out: Record<string, unknown> = {}
  const res = {
    writableEnded: false,
    setHeader: () => res,
    status: (n: number) => ((status = n), res),
    json: (b: Record<string, unknown>) => ((out = b), (res.writableEnded = true), res),
    end: () => ((res.writableEnded = true), res),
    send: () => ((res.writableEnded = true), res),
  }
  const headers: Record<string, string> = { 'x-forwarded-for': `10.9.${tag.length}.1`, 'user-agent': 'check:review' }
  if (token) headers.authorization = `Bearer ${token}`
  await handler({ method, query, headers, body }, res)
  return { status, out }
}

const auth = (await import('../api/auth.ts')).default as unknown as Handler
const users = (await import('../api/users.ts')).default as unknown as Handler
const activity = (await import('../api/activity.ts')).default as unknown as Handler
const requests = (await import('../api/requests.ts')).default as unknown as Handler
const teams = (await import('../api/teams.ts')).default as unknown as Handler
const profile = (await import('../api/profile.ts')).default as unknown as Handler
const { loadTeamState } = await import('../api/_lib/teams.ts')

const signIn = (code: string, email = EMAIL) => call(auth, 'POST', {}, { name: 'App Reviewer', email, code })

let campus: { id: string; token: string } | undefined
try {
  // ---------------------------------------------- off until it's configured
  delete process.env.APP_REVIEW_EMAIL
  delete process.env.APP_REVIEW_CODE
  chk('unconfigured, the review address is refused like any non-UCI one', (await signIn(CODE)).status === 400)

  process.env.APP_REVIEW_EMAIL = EMAIL
  process.env.APP_REVIEW_CODE = CODE
  execFileSync('npx', ['tsx', 'scripts/review-seed.ts'], { env: process.env, stdio: 'pipe' })

  const asked = await call(auth, 'POST', { step: 'request-code' }, { name: 'App Reviewer', email: EMAIL })
  const codes = (await db`select 1 from email_codes where email = ${EMAIL}`) as unknown[]
  chk('asking for a code answers as usual and emails nothing', asked.status === 200 && codes.length === 0)
  chk('a wrong code is refused', (await signIn(CODE === '123456' ? '654321' : '123456')).status === 400)
  chk(
    'only the one configured address: another @teamup.invalid is refused',
    (await signIn(CODE, `someone-${tag}@teamup.invalid`)).status === 400,
  )
  const ok = await signIn(CODE)
  chk('the configured code signs the review account in', ok.status === 200, String(ok.status))
  const token = ok.out.token as string
  const reviewer = (ok.out.user as { id: string }).id
  const [{ cohort }] = (await db`select cohort from users where id = ${reviewer}`) as { cohort: string }[]
  chk('and it is in the review cohort', cohort === 'review')
  chk(
    'it can’t add an authenticator, which would lock out the next reviewer',
    (await call(profile, 'POST', { step: 'totp-begin' }, {}, token)).status === 400,
  )

  // ------------------------------------------------------ the sandbox is full
  const s = await loadTeamState(reviewer)
  chk(
    'the reviewer lands in a lived-in app: matches with a chat, an invite, a request, a group',
    s.threads.filter((t) => t.kind === 'match').length >= 2 &&
      s.messages.length >= 3 &&
      s.requests.some((r) => r.userId === reviewer && r.status === 'pending') &&
      s.requests.some((r) => r.userId !== reviewer && r.status === 'pending') &&
      s.threads.some((t) => t.kind === 'group') &&
      s.interests.some((i) => i.toId === reviewer && i.choice === 'yes'),
    `${s.threads.length} threads, ${s.messages.length} messages, ${s.requests.length} requests`,
  )

  // ------------------------------------------------------- and it is sealed
  const [row] = (await db`
    insert into users (email, name, email_verified_at) values (${`teamup-review-check-${tag}@uci.edu`}, 'Real Student', now())
    returning id::text as id
  `) as { id: string }[]
  const ctoken = randomBytes(32).toString('base64url')
  await db`
    insert into sessions (token_hash, user_id, expires_at, user_agent)
    values (${createHash('sha256').update(ctoken).digest('hex')}, ${row.id}, ${new Date(Date.now() + 600_000).toISOString()}, 'check:review')
  `
  campus = { id: row.id, token: ctoken }
  const campusTeam = (
    await call(teams, 'POST', {}, { name: `Real Team ${tag}`, type: 'sideproject', size: 3, roles: ['Code', 'Art'], visibility: 'open' }, ctoken)
  ).out as { id: string }

  const cohortsOf = async (ids: string[]) =>
    new Set(((await db`select cohort from users where id = any(${ids}::uuid[])`) as { cohort: string }[]).map((r) => r.cohort))
  const reviewSees = ((await call(users, 'GET', {}, {}, token)).out.users as { id: string }[]).map((u) => u.id)
  const campusSees = ((await call(users, 'GET', {}, {}, ctoken)).out.users as { id: string }[]).map((u) => u.id)
  const rc = await cohortsOf(reviewSees)
  chk('the reviewer sees the demo students and nobody real', reviewSees.length >= 6 && rc.size === 1 && rc.has('review'), [...rc].join())
  chk('no real student sees the reviewer or the demo students', !(await cohortsOf(campusSees)).has('review'))
  const rs = await loadTeamState(reviewer)
  const cs = await loadTeamState(campus.id)
  chk('the reviewer can’t browse real teams', !rs.teams.some((t) => t.id === campusTeam.id))
  const demoTeams = new Set(s.teams.map((t) => t.id))
  chk('real students can’t browse the demo teams', !cs.teams.some((t) => demoTeams.has(t.id)))

  const demo = reviewSees[0]
  const refused = await Promise.all([
    call(activity, 'PUT', { kind: 'interest' }, { userId: campus.id, choice: 'yes' }, token),
    call(activity, 'PUT', { kind: 'interest' }, { userId: demo, choice: 'yes' }, ctoken),
    call(requests, 'POST', {}, { teamId: campusTeam.id, roleLabel: 'Code' }, token),
    call(requests, 'POST', {}, { teamId: campusTeam.id, userId: reviewer, roleLabel: 'Code' }, ctoken),
  ])
  chk(
    'swipes, requests and invites across the line are all refused',
    refused.every((r) => r.status === 403),
    refused.map((r) => r.status).join(' '),
  )
} finally {
  if (campus) await db`delete from users where id = ${campus.id}`
  const ids = ((await db`select id::text as id from users where cohort = 'review'`) as { id: string }[]).map((r) => r.id)
  if (ids.length) {
    await db`delete from notice_log where recipients && ${ids}::uuid[] or actor_id = any(${ids}::uuid[])`
    await db`delete from users where cohort = 'review'`
  }
  await db`delete from auth_attempts where key like ${`%${tag}%`} or key like 'ip:10.9.%'`
}

let failed = 0
for (const { label, ok, detail } of checks) {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  [${detail}]` : ''}`)
}
console.log(`\n${checks.length - failed}/${checks.length} passed · sandbox and accounts deleted`)
process.exit(failed ? 1 : 0)
