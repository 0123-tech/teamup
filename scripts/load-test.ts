/**
 * Launch day, simulated. `npm run load`
 *
 *   LOAD_URL=https://<preview>.vercel.app PEOPLE=300 MINUTES=8 npm run load
 *
 * Every other check asks "is it right?". This asks "does it stay up when the
 * poster goes up and a few hundred students open it in the same minute?", and
 * it has to ask a REAL deployment: vercel dev is one process on a laptop and
 * says nothing about cold starts, Fluid instances or Neon's pooler.
 *
 * Run it against a PREVIEW deployed with the dev branch's database, never
 * production's (Preview and Production share a database on Vercel):
 *
 *   vercel deploy -e DATABASE_URL=<dev> -e DATABASE_URL_UNPOOLED=<dev>
 *
 * and give it DATABASE_URL for the same dev branch, plus VERCEL_BYPASS (the
 * project's automation bypass secret) since previews sit behind protection.
 * It refuses to run if /api/health names any other database host.
 *
 * Each virtual student does what the app does:
 *   - opens it inside the first RAMP seconds: state, people, events, news
 *   - polls GET /api/state every 30s, or every 4s while "in a chat" (store.tsx)
 *   - re-fetches people once a minute
 *   - now and then swipes, bookmarks, or sends a message to their match
 *
 * Accounts are made in the database in the sealed 'test' cohort (like
 * check:crowd) and deleted at the end, which cascades to everything they did.
 */
import { createHash, randomBytes } from 'node:crypto'
import { neon } from '@neondatabase/serverless'

const BASE = (process.env.LOAD_URL ?? '').replace(/\/$/, '')
const PEOPLE = Number(process.env.PEOPLE ?? 300)
const MINUTES = Number(process.env.MINUTES ?? 8)
const RAMP = Number(process.env.RAMP ?? 60)
const CHATTING = Number(process.env.CHATTING ?? 0.2) // share of people in a chat at any moment
const BYPASS = process.env.VERCEL_BYPASS
const dbUrl = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL
if (!BASE || !dbUrl) {
  console.error('Set LOAD_URL (a preview deployment) and DATABASE_URL (the dev branch it uses).')
  process.exit(1)
}
const db = neon(dbUrl)
const dbHost = new URL(dbUrl).hostname.split('.')[0].replace(/-pooler$/, '')

// ------------------------------------------------------------- measuring

type Sample = { ms: number; status: number; bytes: number; at: number }
const samples = new Map<string, Sample[]>()
const reasons = new Map<string, number>()
const t0 = Date.now()

async function hit(label: string, path: string, init: RequestInit & { token?: string } = {}) {
  const started = performance.now()
  let status = 0
  let bytes = 0
  let body: unknown = null
  try {
    const res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: {
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(BYPASS ? { 'x-vercel-protection-bypass': BYPASS } : {}),
      },
      signal: AbortSignal.timeout(30_000),
    })
    status = res.status
    const text = await res.text()
    bytes = text.length
    try {
      body = JSON.parse(text)
    } catch {
      body = null
    }
  } catch (err) {
    status = 0 // timeout or network: say which, or a failure can't be told from the laptop's wifi
    const e = err as Error & { cause?: { code?: string } }
    const why = `${label}: ${e.name}${e.cause?.code ? ` ${e.cause.code}` : ''}`
    reasons.set(why, (reasons.get(why) ?? 0) + 1)
  }
  const list = samples.get(label) ?? []
  list.push({ ms: performance.now() - started, status, bytes, at: Date.now() - t0 })
  samples.set(label, list)
  return { status, body: body as Record<string, unknown> | null }
}

const pct = (xs: number[], p: number) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]
}

// ------------------------------------------------------------- the crowd

const tag = Math.random().toString(36).slice(2, 7)
interface Person {
  n: number
  id: string
  token: string
  partner?: Person
}
const people: Person[] = []

const MAJORS = ['Biological Sciences', 'Psychology', 'Computer Science', 'Business Administration', 'Dance', 'Mechanical Engineering', 'Economics', 'Drama', 'Nursing Science', 'Criminology']
const SKILLS = ['Research', 'Writing', 'Figma', 'Python', 'Public speaking', 'Video editing', 'Statistics', 'CAD', 'Marketing', 'Choreography', 'Lab work', 'React']
const YEARS = ['1st year', '2nd year', '3rd year', '4th year']

async function makePeople() {
  // in batches: the people are the setup, not the test
  for (let start = 0; start < PEOPLE; start += 50) {
    const batch = await Promise.all(
      Array.from({ length: Math.min(50, PEOPLE - start) }, async (_, k) => {
        const n = start + k
        const [row] = (await db`
          insert into users (email, name, email_verified_at, cohort, major, year, bio, commitment, style)
          values (${`teamup-load-${tag}-${n}@uci.edu`}, ${`Load ${n} ${tag}`}, now(), 'test',
                  ${MAJORS[n % MAJORS.length]}, ${YEARS[n % 4]},
                  ${'Looking for a team for a class project this quarter, happy to take on research or writing.'},
                  ${1 + (n % 4)}, ${[0.2, 0.5, 0.8, 0.4, 0.6]})
          returning id::text as id`) as { id: string }[]
        const skills = [0, 3, 7].map((o) => SKILLS[(n + o) % SKILLS.length])
        await db`insert into user_skills (user_id, name, level) select ${row.id}, unnest(${skills}::text[]), 2`
        const token = randomBytes(32).toString('base64url')
        await db`
          insert into sessions (token_hash, user_id, expires_at, user_agent)
          values (${createHash('sha256').update(token).digest('hex')}, ${row.id},
                  ${new Date(Date.now() + 86_400_000).toISOString()}, 'load-test')`
        return { n, id: row.id, token } as Person
      }),
    )
    people.push(...batch)
  }
  for (let i = 0; i + 1 < people.length; i += 2) {
    people[i].partner = people[i + 1]
    people[i + 1].partner = people[i]
  }
}

async function cleanup() {
  const ids = people.map((p) => p.id)
  if (!ids.length) return
  await db`delete from notice_log where recipients && ${ids}::uuid[] or actor_id = any(${ids})`.catch(() => {})
  for (let i = 0; i < ids.length; i += 100) {
    await db`delete from users where id = any(${ids.slice(i, i + 100)})`.catch(() => {})
  }
  console.log(`cleaned up ${ids.length} accounts`)
}
let cleaning = false
process.on('SIGINT', async () => {
  if (cleaning) return
  cleaning = true
  console.log('\ninterrupted, cleaning up…')
  await cleanup()
  process.exit(130)
})

// ---------------------------------------------------------- one student

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const jitter = (ms: number) => ms * (0.8 + Math.random() * 0.4)
const endAt = () => t0 + RAMP * 1000 + MINUTES * 60_000

async function student(p: Person) {
  await sleep(Math.random() * RAMP * 1000)
  // opening the app: what the store and Home fire at boot, together
  await Promise.all([
    hit('GET state', '/api/state', { token: p.token }),
    hit('GET users', '/api/users', { token: p.token }),
    hit('GET events', '/api/events', { token: p.token }),
    hit('GET news', '/api/news'),
  ])
  // everyone swipes yes on their partner early, so every pair has a chat
  await hit('PUT interest', '/api/activity?kind=interest', {
    token: p.token,
    method: 'PUT',
    body: JSON.stringify({ userId: p.partner?.id ?? people[0].id, choice: 'yes' }),
  })

  let lastPeople = Date.now()
  let threadId: string | undefined
  while (Date.now() < endAt()) {
    const chatting = Math.random() < CHATTING
    await sleep(jitter(chatting ? 4000 : 30_000))
    if (Date.now() >= endAt()) break
    const s = await hit('GET state', '/api/state', { token: p.token })
    if (!threadId && s.body && Array.isArray(s.body.threads)) {
      const t = (s.body.threads as { id: string; kind: string }[]).find((x) => x.kind === 'match')
      threadId = t?.id
    }
    if (Date.now() - lastPeople > 60_000) {
      lastPeople = Date.now()
      await hit('GET users', '/api/users', { token: p.token })
    }
    const r = Math.random()
    if (chatting && threadId) {
      const id = `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
      await hit('POST message', '/api/activity?kind=message', {
        token: p.token,
        method: 'POST',
        body: JSON.stringify({ threadId, text: 'are you free to meet after lecture?', id }),
      })
      await hit('PUT read', '/api/activity?kind=read', { token: p.token, method: 'PUT', body: JSON.stringify({ threadId }) })
    } else if (r < 0.15) {
      const other = people[Math.floor(Math.random() * people.length)]
      if (other !== p)
        await hit('PUT interest', '/api/activity?kind=interest', {
          token: p.token,
          method: 'PUT',
          body: JSON.stringify({ userId: other.id, choice: Math.random() < 0.6 ? 'yes' : 'later' }),
        })
    } else if (r < 0.2) {
      const other = people[Math.floor(Math.random() * people.length)]
      if (other !== p)
        await hit('PUT saved', '/api/activity?kind=saved', {
          token: p.token,
          method: 'PUT',
          body: JSON.stringify({ userId: other.id, saved: true }),
        })
    }
  }
}

// ------------------------------------------------------------------ run

const health = await hit('GET health', '/api/health')
const host = String(health.body?.host ?? '')
if (health.status !== 200 || !host.startsWith(dbHost)) {
  console.error(`refusing: ${BASE} answers ${health.status} on database "${host}", expected ${dbHost}`)
  process.exit(1)
}
samples.clear()
console.log(`${BASE}\n  database ${host}\n  ${PEOPLE} people, all arriving within ${RAMP}s, then ${MINUTES} min of use\n`)

const setupStarted = Date.now()
await makePeople()
console.log(`made ${people.length} accounts in ${((Date.now() - setupStarted) / 1000).toFixed(0)}s`)
const runStart = Date.now()
const ticker = setInterval(() => {
  const all = [...samples.values()].flat()
  const recent = all.filter((s) => s.at > Date.now() - t0 - 30_000)
  const bad = recent.filter((s) => s.status === 0 || s.status >= 500).length
  console.log(
    `  ${((Date.now() - runStart) / 1000).toFixed(0).padStart(4)}s  ${(recent.length / 30).toFixed(1).padStart(5)} req/s` +
      `  p95 ${pct(recent.map((s) => s.ms), 95).toFixed(0).padStart(5)}ms  errors ${bad}`,
  )
}, 30_000)

try {
  await Promise.all(people.map(student))
} finally {
  clearInterval(ticker)
}

// --------------------------------------------------------------- report

const runSecs = (Date.now() - runStart) / 1000
let total = 0
let failed = 0
console.log(`\n${'endpoint'.padEnd(14)} ${'n'.padStart(6)} ${'p50'.padStart(6)} ${'p95'.padStart(6)} ${'p99'.padStart(6)} ${'max'.padStart(6)}  ${'size'.padStart(7)}  errors`)
for (const [label, list] of [...samples.entries()].sort()) {
  const ms = list.map((s) => s.ms)
  const errs = list.filter((s) => s.status === 0 || s.status >= 500)
  const codes = [...new Set(list.filter((s) => s.status >= 400 || s.status === 0).map((s) => s.status))].join(',')
  total += list.length
  failed += errs.length
  const kb = pct(list.map((s) => s.bytes), 50) / 1024
  console.log(
    `${label.padEnd(14)} ${String(list.length).padStart(6)} ${pct(ms, 50).toFixed(0).padStart(6)} ${pct(ms, 95).toFixed(0).padStart(6)} ` +
      `${pct(ms, 99).toFixed(0).padStart(6)} ${Math.max(...ms).toFixed(0).padStart(6)}  ${kb.toFixed(1).padStart(5)}kB  ${errs.length}${codes ? ` (${codes})` : ''}`,
  )
}
const ramp = [...samples.values()].flat().filter((s) => s.at < (Date.now() - t0) && s.at - (runStart - t0) < RAMP * 1000)
console.log(
  `\n${total} requests in ${runSecs.toFixed(0)}s (${(total / runSecs).toFixed(1)}/s average), ${failed} failed` +
    `\nlaunch minute: ${ramp.length} requests, p95 ${pct(ramp.map((s) => s.ms), 95).toFixed(0)}ms, max ${Math.max(0, ...ramp.map((s) => s.ms)).toFixed(0)}ms` +
    `\nper student per hour at this pace: ~${((total / PEOPLE) * (3600 / runSecs)).toFixed(0)} function invocations`,
)

for (const [why, n] of reasons) console.log(`  no response: ${why} ×${n}`)
await cleanup()
process.exit(failed / Math.max(1, total) > 0.01 ? 1 : 0)
