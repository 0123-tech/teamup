/**
 * Build (or rebuild) App Review's sandbox campus. `npm run review:seed`
 *
 *   APP_REVIEW_EMAIL=appreview-xxxx@teamup.invalid npm run review:seed
 *   APP_REVIEW_EMAIL=appreview-xxxx@teamup.invalid npm run review:seed -- --prod
 *
 * Apple's reviewer signs in as one account in the 'review' cohort, which sees
 * only the people made here and is invisible to every real student (see
 * api/_lib/review.ts). An empty app gets rejected as incomplete, so this
 * gives the reviewer something to look at in every tab: matches with a
 * conversation, someone who wants to team up, an invite waiting in chat, a
 * team of their own with a request to answer, an open team to browse, and a
 * group chat.
 *
 * It all goes through the REAL API handlers, called in-process, so the
 * sandbox is built by the same rules, triggers and filter as everything
 * else and can't drift from the schema the way hand-written inserts would.
 *
 * Rerun it before every submission: it deletes the whole review cohort first
 * (only that cohort; it refuses to touch anything else) and starts clean,
 * which also covers a reviewer who tried "delete account".
 */
import { createHash, randomBytes } from 'node:crypto'
import { neon } from '@neondatabase/serverless'
import { mainConnectionString } from './prod-db.ts'

const prod = process.argv.includes('--prod')
const url = prod ? mainConnectionString() : process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL is not set (.env.local), or pass --prod.')
const reviewEmail = process.env.APP_REVIEW_EMAIL?.trim().toLowerCase()
if (!reviewEmail?.endsWith('@teamup.invalid')) {
  throw new Error('Set APP_REVIEW_EMAIL to the review address (it must end in @teamup.invalid), same as on Vercel.')
}
// the handlers read these when they're first called
process.env.DATABASE_URL = url
const db = neon(url)
const host = new URL(url).hostname
console.log(`${prod ? 'PRODUCTION' : 'dev branch'}: ${host}\n`)

// ------------------------------------------------------------ start clean

const before = (await db`select count(*)::int as n from users where cohort = 'review'`) as { n: number }[]
const ids = ((await db`select id::text as id from users where cohort = 'review'`) as { id: string }[]).map((r) => r.id)
if (ids.length) {
  await db`delete from notice_log where recipients && ${ids}::uuid[] or actor_id = any(${ids}::uuid[])`
  await db`delete from reports where reporter_id = any(${ids}::uuid[]) or reported_id = any(${ids}::uuid[])`
  await db`delete from users where cohort = 'review'`
}
console.log(`removed the previous sandbox: ${before[0].n} accounts`)

// ------------------------------------------------------------- the people

interface Person {
  key: string
  id: string
  token: string
}
const people: Record<string, Person> = {}
async function account(key: string, email: string, name: string) {
  const [row] = (await db`
    insert into users (email, name, email_verified_at, cohort) values (${email}, ${name}, now(), 'review')
    returning id::text as id
  `) as { id: string }[]
  const token = randomBytes(32).toString('base64url')
  await db`
    insert into sessions (token_hash, user_id, expires_at, user_agent)
    values (${createHash('sha256').update(token).digest('hex')}, ${row.id}, ${new Date(Date.now() + 600_000).toISOString()}, 'review:seed')
  `
  people[key] = { key, id: row.id, token }
}

const DEMO = [
  // key, name, year, major, skill, class, bio
  ['maya', 'Maya Okafor', '3rd year', 'Dance', 'Choreography', 'DANCE 120', 'Choreographer looking for lighting and sound people for the spring showcase.'],
  ['jordan', 'Jordan Reyes', '4th year', 'Mechanical Engineering', 'CAD', 'MAE 151', 'Building a sumo robot for MAE 151. We have the chassis; we need firmware.'],
  ['priya', 'Priya Nair', '2nd year', 'Computer Science', 'Backend dev', 'ICS 33', 'Backend and databases. Want to do IrvineHacks with people outside CS.'],
  ['sam', 'Sam Whitfield', '3rd year', 'Film and Media Studies', 'Sound editing', 'DANCE 120', 'Sound design and editing. Happy to score a short piece.'],
  ['alex', 'Alex Kim', '1st year', 'Psychology', 'User research', 'PSYCH 9A', 'First year, into research methods. Looking for a study group.'],
  ['dana', 'Dana Brooks', '2nd year', 'Business Administration', 'Pitching', 'MGMT 1', 'Pitch decks and market research for anyone building something.'],
] as const

await account('reviewer', reviewEmail, 'App Reviewer')
for (const [key, name] of DEMO) await account(key, `review-demo-${key}@teamup.invalid`, name)

// ------------------------------------------------- the real API, in-process

const handlers = {
  profile: (await import('../api/profile.ts')).default,
  activity: (await import('../api/activity.ts')).default,
  requests: (await import('../api/requests.ts')).default,
  teams: (await import('../api/teams.ts')).default,
}
async function call(h: keyof typeof handlers, who: string, method: string, query: Record<string, string>, body: object = {}) {
  let status = 200
  let out: unknown
  const res = {
    writableEnded: false,
    setHeader: () => res,
    status: (n: number) => ((status = n), res),
    json: (b: unknown) => ((out = b), (res.writableEnded = true), res),
    end: () => ((res.writableEnded = true), res),
    send: () => ((res.writableEnded = true), res),
  }
  const req = { method, query, headers: { authorization: `Bearer ${people[who].token}` }, body }
  await (handlers[h] as unknown as (q: unknown, r: unknown) => Promise<void>)(req, res)
  if (status !== 200) throw new Error(`${h} ${method} as ${who} → ${status} ${JSON.stringify(out)}`)
  return out as Record<string, unknown>
}

for (const [i, [key, name, year, major, skill, cls, bio]] of DEMO.entries()) {
  await call('profile', key, 'PATCH', {}, {
    name,
    year,
    major,
    bio,
    commitment: 2 + (i % 3),
    style: [0.3, 0.6, 0.5, 0.7, 0.4].map((v) => (v + i * 0.13) % 1),
    skills: [
      { name: skill, level: 3, evidence: 'Two years of it' },
      { name: 'Teamwork', level: 2 },
    ],
    classes: [{ code: cls, visible: true }],
    desiredRoles: [skill],
  })
}
await call('profile', 'reviewer', 'PATCH', {}, {
  year: '3rd year',
  major: 'Informatics',
  bio: 'Reviewing TeamUp.',
  commitment: 3,
  skills: [{ name: 'Product design', level: 2 }],
  classes: [
    { code: 'DANCE 120', visible: true },
    { code: 'PSYCH 9A', visible: true },
  ],
})

const yes = (from: string, to: string) =>
  call('activity', from, 'PUT', { kind: 'interest' }, { userId: people[to].id, choice: 'yes' })
const stateOf = async (who: string) => (await import('../api/_lib/teams.ts')).loadTeamState(people[who].id)
const threadWith = async (a: string, b: string) =>
  (await stateOf(a)).threads.find((t) => t.kind === 'match' && t.memberIds.includes(people[b].id))!.id
const say = (who: string, threadId: string, text: string) =>
  call('activity', who, 'POST', { kind: 'message' }, { threadId, text })

// two matches, one with a conversation
await yes('maya', 'reviewer')
await yes('reviewer', 'maya')
await yes('jordan', 'reviewer')
await yes('reviewer', 'jordan')
const withMaya = await threadWith('reviewer', 'maya')
await say('maya', withMaya, 'Hi! Saw you’re in DANCE 120 too. Are you looking for a showcase team?')
await say('reviewer', withMaya, 'Yes, still figuring out who to work with.')
await say('maya', withMaya, 'We need someone on lighting. Want to join the crew?')

// someone who wants to team up, waiting on the reviewer
await yes('priya', 'reviewer')

// Maya's open team, with Sam on it, to browse and ask to join
const crew = (await call('teams', 'maya', 'POST', {}, {
  name: 'Spring Showcase Crew',
  type: 'class',
  classCode: 'DANCE 120',
  size: 4,
  visibility: 'open',
  roles: ['Lighting', 'Sound', 'Stage manager'],
  blurb: 'A 12-minute piece for the spring showcase.',
})) as { id: string }
await call('requests', 'maya', 'POST', {}, { teamId: crew.id, userId: people.sam.id, roleLabel: 'Sound' })
const samInvite = (await stateOf('sam')).requests.find((r) => r.teamId === crew.id)!
await call('requests', 'sam', 'PATCH', { id: samInvite.id }, { accept: true })

// Jordan invites the reviewer: a card in their chat, and a bell notice
const sumo = (await call('teams', 'jordan', 'POST', {}, {
  name: 'Sumo Bot',
  type: 'class',
  classCode: 'MAE 151',
  size: 3,
  visibility: 'open',
  roles: ['Firmware', 'Pitch'],
  blurb: 'Robot sumo for the MAE 151 final.',
})) as { id: string }
await call('requests', 'jordan', 'POST', {}, { teamId: sumo.id, userId: people.reviewer.id, roleLabel: 'Pitch' })

// the reviewer's own team, with a request to answer
const study = (await call('teams', 'reviewer', 'POST', {}, {
  name: 'PSYCH 9A Study Group',
  type: 'class',
  classCode: 'PSYCH 9A',
  size: 3,
  visibility: 'open',
  roles: ['Note taker', 'Quiz writer'],
})) as { id: string }
await call('requests', 'alex', 'POST', {}, { teamId: study.id, roleLabel: 'Quiz writer' })

// a group chat Maya started
const group = (await call('activity', 'maya', 'POST', { kind: 'group' }, {
  name: 'Showcase leads',
  imageHue: 32,
  memberIds: [people.reviewer.id, people.sam.id],
})) as { id: string }
await say('sam', group.id, 'I can have a rough sound mix by Friday.')

// ---------------------------------------------------------------- tidy up

// the seed's own sessions; the reviewer signs in with the configured code
await db`delete from sessions where user_agent = 'review:seed'`
const [count] = (await db`select count(*)::int as n from users where cohort = 'review'`) as { n: number }[]
console.log(`sandbox ready: ${count.n} accounts (the reviewer + ${count.n - 1} demo students)`)
console.log(`sign in as ${reviewEmail} with APP_REVIEW_CODE from Vercel`)
