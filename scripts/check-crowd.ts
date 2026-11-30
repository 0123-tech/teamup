/**
 * A small campus acting at once. `npm run check:crowd`
 *
 *   PEOPLE=8 ROUNDS=60 OWN_SERVER=1 npm run check:crowd
 *   PEOPLE=30 STAMPEDE=5 …               a big campus; a rush on one seat every
 *                                        5th round (default 10, 0 = off)
 *   SEED=1234 npm run check:crowd        replay a run's choices (the moves run
 *                                        concurrently, so outcomes can differ)
 *
 * check:api walks one scripted story with four people. This lets a crowd loose:
 * every round, every person looks at their own state and does something a
 * student could do — swipe, bookmark, message, make a team, invite, ask to
 * join, accept, decline, withdraw, leave, kick, hand over, disband, start a
 * group chat, add to it, leave it. All at the same moment, so the races two
 * people tapping together would hit are hit here.
 *
 * A few of each round's actions are deliberately ILLEGAL: answering someone
 * else's request, posting into a thread you're not in, inviting to a team you
 * don't own. Those must be refused. Success there is the bug.
 *
 * After every round it checks for WRONG BEHAVIOUR, the kind nothing crashes on:
 *
 *   - every person's GET /api/state matches the database: the teams they may
 *     see and no others, the right roster, their messages and no one else's,
 *     their swipes plus the yeses aimed at them and never a 'later'
 *   - each action that succeeded actually happened (an accept seats you, a
 *     leave unseats you, a disband removes the team)
 *   - the invariants in scripts/invariants.ts
 *
 * Fails on any 5xx, any illegal action that succeeded, and any mismatch. Every
 * account it made is deleted at the end, which cascades to everything they did.
 */
import { createHash, randomBytes } from 'node:crypto'
import { neon } from '@neondatabase/serverless'
import { checkInvariants, printInvariants } from './invariants.ts'
import {
  BASE,
  MAX_WORKERS,
  OWN_SERVER,
  bootServer,
  devWorkers,
  onInterrupt,
  restartServer,
  stopServer,
} from './lib/server.ts'

const PEOPLE = Number(process.env.PEOPLE ?? 6)
const ROUNDS = Number(process.env.ROUNDS ?? 40)
const SEED = Number(process.env.SEED ?? Math.floor(Math.random() * 2 ** 31))
const VERBOSE = !!process.env.VERBOSE
/** every Nth round a dozen people rush one team's single seat at once (0 = never) */
const STAMPEDE = Number(process.env.STAMPEDE ?? 10)

const host = new URL(BASE).hostname
if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
  console.error(`refusing to run against ${BASE}: the crowd messages and invites real accounts`)
  process.exit(1)
}
const dbUrl = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL
if (!dbUrl) {
  console.error('DATABASE_URL is not set. This needs it to seed sign-in codes and clean up.')
  process.exit(1)
}
const db = neon(dbUrl)

// ----------------------------------------------------------------- plumbing

function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const rand = rng(SEED)
const chance = (p: number) => rand() < p
const pick = <T,>(xs: T[]): T | undefined => (xs.length ? xs[Math.floor(rand() * xs.length)] : undefined)

interface Person {
  n: number
  name: string
  email: string
  id: string
  token: string
}

interface Team {
  id: string
  ownerId: string
  name: string
  size: number
  roles: string[]
  visibility: 'open' | 'invite'
  eventId?: string
}
interface State {
  teams: Team[]
  members: { teamId: string; userId: string; roleLabel: string; status: string }[]
  requests: { id: string; teamId: string; userId: string; status: string; direction: string }[]
  interests: { fromId: string; toId: string; choice: string }[]
  saved: string[]
  threads: { id: string; kind: string; name?: string; memberIds: string[] }[]
  messages: { id: string; matchId: string; fromId: string; text: string }[]
  logged?: { id: string; kind: string }[]
}

type Res = { status: number; body: Record<string, unknown> }

async function call(p: Person, path: string, method = 'GET', body?: unknown): Promise<Res> {
  try {
    const res = await fetch(`${BASE}/api${path}`, {
      method,
      headers: {
        authorization: `Bearer ${p.token}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60_000),
    })
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> }
  } catch (err) {
    return { status: 0, body: { error: (err as Error).message } }
  }
}

const stateOf = async (p: Person): Promise<State> => {
  let r = await call(p, '/state')
  if (r.status !== 200) {
    // a failed read is a bug to report, not a reason to abandon the run
    problems.push(`GET /api/state for ${p.name}: ${r.status} ${r.body.error ?? ''}`)
    console.log(`FAIL  GET /api/state for ${p.name}: ${r.status} ${r.body.error ?? ''} (retrying)`)
    r = await call(p, '/state')
    if (r.status !== 200) throw new Error(`GET /api/state for ${p.name}: ${r.status} twice`)
  }
  return r.body as unknown as State
}

// ---------------------------------------------------------------- the crowd

const tag = Math.random().toString(36).slice(2, 7)
const people: Person[] = []

/**
 * Accounts are made straight in the database, the way `npm run phone -- --as`
 * makes a session: the API's sign-in throttle allows a handful per address per
 * window, which a crowd of thirty blows through before round one. The sign-in
 * path itself is check:api's job; this one is about what people do after it.
 */
async function signUp(n: number): Promise<Person> {
  const email = `teamup-crowd-${tag}-${n}@uci.edu`
  const name = `Crowd ${n} ${tag}`
  const [row] = (await db`
    insert into users (email, name, email_verified_at, cohort) values (${email}, ${name}, now(), 'test')
    returning id::text as id`) as { id: string }[]
  const token = randomBytes(32).toString('base64url')
  await db`
    insert into sessions (token_hash, user_id, expires_at, user_agent)
    values (${createHash('sha256').update(token).digest('hex')}, ${row.id},
            ${new Date(Date.now() + 86_400_000).toISOString()}, 'check:crowd')`
  return { n, name, email, id: row.id, token }
}

/**
 * A real-campus bystander with an open team, made before the crowd starts.
 * The crowd lives in the sealed 'test' cohort, so nothing it does may ever
 * reach this account: checked at the end. It used to: a real student asked
 * to join a crowd team mid-run, a crowd owner accepted and later handed the
 * team over, and it outlived the run as theirs.
 */
let bystander: (Person & { teamId: string }) | undefined
async function makeBystander() {
  const email = `teamup-crowd-${tag}-bystander@uci.edu`
  const [row] = (await db`
    insert into users (email, name, email_verified_at) values (${email}, ${`Bystander ${tag}`}, now())
    returning id::text as id`) as { id: string }[]
  const teamId = `t_bystander_${tag}`
  await db`insert into teams (id, owner_id, name, type, size, visibility) values (${teamId}, ${row.id}, ${`Real Team ${tag}`}, 'sideproject', 4, 'open')`
  await db`insert into team_roles (team_id, idx, role_label) values (${teamId}, 0, 'Builder'), (${teamId}, 1, 'Designer')`
  const token = randomBytes(32).toString('base64url')
  await db`
    insert into sessions (token_hash, user_id, expires_at, user_agent)
    values (${createHash('sha256').update(token).digest('hex')}, ${row.id},
            ${new Date(Date.now() + 86_400_000).toISOString()}, 'check:crowd')`
  bystander = { n: -1, name: `Bystander ${tag}`, email, id: row.id, token, teamId }
}

/**
 * The bystander does what the real student did: browses, then reaches for
 * a crowd team and a crowd member. Across the seal none of it may land.
 */
async function bystanderReaches(round: number) {
  const b = bystander
  if (!b) return
  const crowd = new Set(people.map((p) => p.id))
  const [users, state] = await Promise.all([call(b, '/users'), call(b, '/state')])
  const seen = ((users.body.users ?? []) as { id: string }[]).filter((u) => crowd.has(u.id)).length
  const teams = ((state.body.teams ?? []) as { id: string; ownerId: string; visibility: string }[]).filter(
    (t) => crowd.has(t.ownerId),
  )
  if (seen) fail(round, `a real student can see ${seen} crowd accounts in Find`)
  if (teams.length) fail(round, `a real student can browse ${teams.length} crowd teams`)
  // and reaching anyway, with ids it shouldn't have: refused, not just hidden
  const [target] = (await db`
    select t.id, (select role_label from team_roles where team_id = t.id order by idx limit 1) as role
      from teams t where t.owner_id = any(${[...crowd]}) and t.visibility = 'open' limit 1`) as { id: string; role: string }[]
  if (target) {
    const r = await call(b, '/requests', 'POST', { teamId: target.id, roleLabel: target.role ?? 'Builder' })
    if (r.status < 400) fail(round, `a real student could ask to join a crowd team (${r.status})`)
  }
  const swipe = await call(b, '/activity?kind=interest', 'PUT', { userId: people[0].id, choice: 'yes' })
  if (swipe.status < 400) fail(round, `a real student could swipe on a crowd member (${swipe.status})`)
}

async function bystanderUntouched(): Promise<string | null> {
  if (!bystander) return null
  const b = bystander
  const [row] = (await db`
    select
      (select count(*) from interests where from_id = ${b.id} or to_id = ${b.id})::int as swipes,
      (select count(*) from join_requests where team_id = ${b.teamId} or user_id = ${b.id})::int as requests,
      (select count(*) from team_members where team_id = ${b.teamId} or user_id = ${b.id})::int as seats,
      (select count(*) from thread_members where user_id = ${b.id})::int as threads,
      (select count(*) from saved_people where saved_user_id = ${b.id})::int as saves,
      (select count(*) from teams where owner_id = ${b.id})::int as owned`) as Record<string, number>[]
  const bad = Object.entries(row).filter(([k, n]) => (k === 'owned' ? n !== 1 : n !== 0))
  return bad.length ? `the crowd reached a real account: ${JSON.stringify(row)}` : null
}

async function cleanup() {
  if (bystander) await db`delete from users where id = ${bystander.id}`.catch(() => {})
  const ids = people.map((p) => p.id)
  if (!ids.length) return
  // notice_log's recipients are an array, which no foreign key can cascade
  await db`delete from notice_log where recipients && ${ids}::uuid[] or actor_id = any(${ids})`.catch(() => {})
  await db`delete from users where id = any(${ids})`.catch(() => {})
  await db`delete from email_codes where email = any(${people.map((p) => p.email)})`.catch(() => {})
}
onInterrupt(cleanup)

// --------------------------------------------------------------- the checks

const problems: string[] = []
const fail = (round: number, msg: string) => {
  problems.push(`round ${round}: ${msg}`)
  console.log(`FAIL  round ${round}  ${msg}`)
}
const tally = new Map<string, number>()
const count = (k: string) => tally.set(k, (tally.get(k) ?? 0) + 1)

const sameSet = (a: string[], b: string[]) => {
  const x = [...new Set(a)].sort()
  const y = [...new Set(b)].sort()
  return x.length === y.length && x.every((v, i) => v === y[i])
}
const diff = (a: string[], b: string[]) => {
  const sa = new Set(a)
  const sb = new Set(b)
  const extra = [...sa].filter((v) => !sb.has(v))
  const missing = [...sb].filter((v) => !sa.has(v))
  return `extra [${extra.slice(0, 3).join(', ')}] missing [${missing.slice(0, 3).join(', ')}]`
}

/**
 * Does each person's state say exactly what the database says they may see?
 * Scoped to things the crowd made: the dev branch holds other people's rows.
 */
async function checkViews(round: number, states: Map<string, State>) {
  const ids = people.map((p) => p.id)
  const teams = (await db`
    select id, owner_id::text as owner, visibility from teams where owner_id = any(${ids})`) as {
    id: string
    owner: string
    visibility: string
  }[]
  const teamIds = teams.map((t) => t.id)
  const roster = (await db`
    select team_id, user_id::text as user_id from team_members where team_id = any(${teamIds})`) as {
    team_id: string
    user_id: string
  }[]
  const requests = (await db`
    select id, team_id, user_id::text as user_id, direction, status from join_requests
     where team_id = any(${teamIds})`) as {
    id: string
    team_id: string
    user_id: string
    direction: string
    status: string
  }[]
  const interests = (await db`
    select from_id::text as from_id, to_id::text as to_id, choice from interests
     where from_id = any(${ids}) or to_id = any(${ids})`) as { from_id: string; to_id: string; choice: string }[]
  const saved = (await db`
    select user_id::text as user_id, saved_user_id::text as saved from saved_people where user_id = any(${ids})`) as {
    user_id: string
    saved: string
  }[]
  const memberships = (await db`
    select thread_id, user_id::text as user_id from thread_members
     where thread_id in (select thread_id from thread_members where user_id = any(${ids}))`) as {
    thread_id: string
    user_id: string
  }[]
  const threadIds = [...new Set(memberships.map((m) => m.thread_id))]
  const notices = (await db`
    select id::text as id, recipients::text[] as recipients from notice_log
     where recipients && ${ids}::uuid[] and created_at > now() - interval '60 days'`) as {
    id: string
    recipients: string[]
  }[]
  const messages = (await db`
    select id, thread_id from messages where thread_id = any(${threadIds})`) as { id: string; thread_id: string }[]

  for (const p of people) {
    const s = states.get(p.id)!
    const who = p.name

    // teams: owner, member, pending invitee, or public. Nothing private beyond that.
    const mineOrVisible = teams.filter(
      (t) =>
        t.owner === p.id ||
        t.visibility === 'open' ||
        roster.some((m) => m.team_id === t.id && m.user_id === p.id) ||
        requests.some(
          (r) => r.team_id === t.id && r.user_id === p.id && r.direction === 'invite' && r.status === 'pending',
        ),
    )
    const seen = s.teams.filter((t) => teamIds.includes(t.id)).map((t) => t.id)
    if (!sameSet(seen, mineOrVisible.map((t) => t.id)))
      fail(round, `${who} sees the wrong teams: ${diff(seen, mineOrVisible.map((t) => t.id))}`)

    // the roster of every team they see is the real one
    for (const t of s.teams.filter((t) => teamIds.includes(t.id))) {
      const shown = s.members.filter((m) => m.teamId === t.id).map((m) => m.userId)
      const real = roster.filter((m) => m.team_id === t.id).map((m) => m.user_id)
      if (!sameSet(shown, real)) fail(round, `${who} sees a stale roster on ${t.name}: ${diff(shown, real)}`)
    }

    // requests: their own, plus every request on a team they own
    const ownTeams = teams.filter((t) => t.owner === p.id).map((t) => t.id)
    const reqShould = requests.filter((r) => r.user_id === p.id || ownTeams.includes(r.team_id)).map((r) => r.id)
    const reqSeen = s.requests.filter((r) => teamIds.includes(r.teamId)).map((r) => r.id)
    if (!sameSet(reqSeen, reqShould)) {
      // say what the request IS, and whether a second read agrees: a view
      // that's right a moment later is a different bug from one that's wrong
      const odd = [...reqShould.filter((x) => !reqSeen.includes(x)), ...reqSeen.filter((x) => !reqShould.includes(x))]
      const rows = odd.map((id) => {
        const r = requests.find((x) => x.id === id)
        const t = r && teams.find((x) => x.id === r.team_id)
        return r ? `${id} ${r.direction}/${r.status} ${r.user_id === p.id ? 'theirs' : 'on a team they own=' + (t?.owner === p.id)}` : id
      })
      const again = (await stateOf(p)).requests.filter((r) => teamIds.includes(r.teamId)).map((r) => r.id)
      fail(
        round,
        `${who} sees the wrong requests: ${diff(reqSeen, reqShould)} [${rows.join('; ')}] re-read ${sameSet(again, reqShould) ? 'agrees' : 'still wrong'}`,
      )
    }
    for (const r of s.requests) {
      const real = requests.find((x) => x.id === r.id)
      if (real && real.status !== r.status) fail(round, `${who} sees request ${r.id} as ${r.status}, it is ${real.status}`)
    }

    // swipes: all of their own, and only the YESES aimed at them
    const intShould = interests
      .filter((i) => i.from_id === p.id || (i.to_id === p.id && i.choice === 'yes'))
      .map((i) => `${i.from_id}>${i.to_id}:${i.choice}`)
    const intSeen = s.interests
      .filter((i) => ids.includes(i.fromId) && ids.includes(i.toId))
      .map((i) => `${i.fromId}>${i.toId}:${i.choice}`)
    if (!sameSet(intSeen, intShould.filter((k) => ids.some((id) => k.startsWith(id)))))
      fail(round, `${who} sees the wrong swipes: ${diff(intSeen, intShould)}`)
    if (s.interests.some((i) => i.toId === p.id && i.choice === 'later'))
      fail(round, `${who} can see someone's private 'later' about them`)

    const savedShould = saved.filter((x) => x.user_id === p.id).map((x) => x.saved)
    if (!sameSet(s.saved.filter((x) => ids.includes(x)), savedShould.filter((x) => ids.includes(x))))
      fail(round, `${who}'s saved list doesn't match the database`)

    // threads and messages: exactly the ones they're a member of
    const myThreads = memberships.filter((m) => m.user_id === p.id).map((m) => m.thread_id)
    const threadsSeen = s.threads.filter((t) => threadIds.includes(t.id)).map((t) => t.id)
    if (!sameSet(threadsSeen, myThreads)) fail(round, `${who} sees the wrong threads: ${diff(threadsSeen, myThreads)}`)
    const msgShould = messages.filter((m) => myThreads.includes(m.thread_id)).map((m) => m.id)
    const msgSeen = s.messages.filter((m) => threadIds.includes(m.matchId)).map((m) => m.id)
    if (!sameSet(msgSeen, msgShould)) fail(round, `${who} sees the wrong messages: ${diff(msgSeen, msgShould)}`)
    for (const m of s.messages)
      if (!myThreads.includes(m.matchId) && threadIds.includes(m.matchId))
        fail(round, `${who} can read a message in thread ${m.matchId} they're not in`)

    // the bell's stored notices: exactly the ones addressed to them
    const noticeShould = notices.filter((n) => n.recipients.includes(p.id)).map((n) => n.id)
    const noticeSeen = (s.logged ?? []).map((n) => n.id)
    if (!sameSet(noticeSeen, noticeShould)) fail(round, `${who} sees the wrong notices: ${diff(noticeSeen, noticeShould)}`)
  }
}

// --------------------------------------------------------------- the moves

type Expect = 'ok' | 'refused'
interface Move {
  who: Person
  label: string
  expect: Expect
  run: () => Promise<Res>
  /** a postcondition for a SUCCESSFUL move, checked once the round settles */
  after?: () => Promise<string | null>
  /** teams this move touches, so overlapping moves skip each other's postconditions */
  teams?: string[]
}

let eventIds: string[] = []

const freeRole = (s: State, t: Team) => {
  const taken = s.members.filter((m) => m.teamId === t.id).map((m) => m.roleLabel)
  const left = [...t.roles]
  for (const r of taken) {
    const i = left.indexOf(r)
    if (i >= 0) left.splice(i, 1)
  }
  return left[0]
}
/** did the server leave a notice of this kind, on this team, for each of these people? */
const notified = async (kind: string, teamId: string, recipients: string[]) => {
  for (const r of recipients) {
    const rows = (await db`
      select 1 from notice_log where kind = ${kind} and team_id = ${teamId} and ${r} = any(recipients)`) as unknown[]
    if (!rows.length) return `no '${kind}' notice for ${r.slice(0, 8)} on ${teamId}`
  }
  return null
}
const onRoster = async (teamId: string, userId: string) =>
  ((await db`select 1 from team_members where team_id = ${teamId} and user_id = ${userId}`) as unknown[]).length > 0

/** what this person decides to do, given only what THEY can see */
function choose(p: Person, s: State, all: Map<string, State>): Move {
  const others = people.filter((o) => o.id !== p.id)
  const owned = s.teams.filter((t) => t.ownerId === p.id)
  const onTeams = s.teams.filter((t) => s.members.some((m) => m.teamId === t.id && m.userId === p.id))
  const mutual = (o: Person) =>
    s.interests.some((i) => i.fromId === p.id && i.toId === o.id && i.choice === 'yes') &&
    s.interests.some((i) => i.fromId === o.id && i.toId === p.id && i.choice === 'yes')
  const connections = others.filter(
    (o) =>
      mutual(o) ||
      s.teams.some(
        (t) =>
          [t.ownerId, ...s.members.filter((m) => m.teamId === t.id).map((m) => m.userId)].includes(p.id) &&
          [t.ownerId, ...s.members.filter((m) => m.teamId === t.id).map((m) => m.userId)].includes(o.id),
      ),
  )

  // ~1 in 8 moves is something the server must refuse
  if (chance(0.12)) {
    const options: (() => Move | undefined)[] = [
      () => {
        // post into a thread you're not in
        const theirs = [...all.entries()]
          .filter(([id]) => id !== p.id)
          .flatMap(([, st]) => st.threads.map((t) => t.id))
          .filter((id) => !s.threads.some((t) => t.id === id))
        const thread = pick(theirs)
        return thread
          ? { who: p, label: `posts into someone else's thread`, expect: 'refused', run: () => call(p, '/activity?kind=message', 'POST', { threadId: thread, text: 'not mine' }) }
          : undefined
      },
      () => {
        // answer a request that's between other people
        const foreign = [...all.values()]
          .flatMap((st) => st.requests)
          .filter((r) => r.status === 'pending' && r.userId !== p.id)
          .filter((r) => !owned.some((t) => t.id === r.teamId))
        const r = pick(foreign)
        return r
          ? { who: p, label: `answers someone else's ${r.direction}`, expect: 'refused', run: () => call(p, `/requests?id=${r.id}`, 'PATCH', { accept: true }) }
          : undefined
      },
      () => {
        const t = pick(s.teams.filter((t) => t.ownerId !== p.id))
        const o = pick(others)
        return t && o
          ? { who: p, label: `invites to a team they don't own`, expect: 'refused', run: () => call(p, '/requests', 'POST', { teamId: t.id, userId: o.id, roleLabel: t.roles[0] ?? 'Teammate' }) }
          : undefined
      },
      () => {
        const t = pick(s.teams.filter((t) => t.ownerId !== p.id))
        return t
          ? { who: p, label: `disbands a team they don't own`, expect: 'refused', run: () => call(p, `/teams?id=${t.id}`, 'DELETE') }
          : undefined
      },
      () => {
        const t = pick(s.teams.filter((t) => t.ownerId !== p.id && s.members.some((m) => m.teamId === t.id && m.userId !== p.id)))
        const victim = t && s.members.find((m) => m.teamId === t.id && m.userId !== p.id)
        return t && victim
          ? { who: p, label: `kicks someone off a team they don't own`, expect: 'refused', run: () => call(p, '/members', 'DELETE', { teamId: t.id, userId: victim.userId }) }
          : undefined
      },
      () => {
        // a seat the team never had: a stale tab or a hand-written request
        const t = pick(s.teams.filter((t) => t.visibility === 'open' && t.ownerId !== p.id && !onTeams.includes(t) && freeRole(s, t)))
        return t
          ? { who: p, label: `asks to join ${t.name} as CEO`, expect: 'refused', run: () => call(p, '/requests', 'POST', { teamId: t.id, roleLabel: 'CEO' }) }
          : undefined
      },
      () => {
        const t = pick(owned.filter((t) => s.members.some((m) => m.teamId === t.id)))
        const m = t && pick(s.members.filter((m) => m.teamId === t.id))
        return t && m
          ? { who: p, label: `makes a teammate CEO of ${t.name}`, expect: 'refused', run: () => call(p, '/members', 'PATCH', { teamId: t.id, userId: m.userId, roleLabel: 'CEO' }) }
          : undefined
      },
      () => ({ who: p, label: 'swipes on themselves', expect: 'refused', run: () => call(p, '/activity?kind=interest', 'PUT', { userId: p.id, choice: 'yes' }) }),
    ]
    for (let i = 0; i < 4; i++) {
      const m = pick(options)?.()
      if (m) return m
    }
  }

  const moves: [number, () => Move | undefined][] = [
    // swipe
    [5, () => {
      const o = pick(others)!
      const choice = pick(['yes', 'yes', 'later', null] as const)
      return { who: p, label: `swipes ${choice ?? 'clear'} on ${o.name}`, expect: 'ok', run: () => call(p, '/activity?kind=interest', 'PUT', { userId: o.id, choice }) }
    }],
    [1, () => {
      const o = pick(others)!
      const on = !s.saved.includes(o.id)
      return { who: p, label: `${on ? 'saves' : 'unsaves'} ${o.name}`, expect: 'ok', run: () => call(p, '/activity?kind=saved', 'PUT', { userId: o.id, saved: on }) }
    }],
    // message a thread they're in
    [5, () => {
      const t = pick(s.threads)
      return t ? { who: p, label: `messages ${t.kind} ${t.id.slice(0, 12)}`, expect: 'ok', run: () => call(p, '/activity?kind=message', 'POST', { threadId: t.id, text: `r${round} from ${p.n} ${chance(0.1) ? '🏀 <b>x</b>' : ''}` }) } : undefined
    }],
    // make a team; about half tied to an event so one-per-event is in play
    [2, () => {
      const size = 2 + Math.floor(rand() * 3)
      const eventId = chance(0.5) ? pick(eventIds) : undefined
      const visibility = chance(0.5) ? 'open' : 'invite'
      const name = `T${round}-${p.n}`
      return {
        who: p, label: `creates ${visibility} team ${name}${eventId ? ` at ${eventId}` : ''}`, expect: 'ok',
        run: () => call(p, '/teams', 'POST', {
          name, type: eventId ? 'hackathon' : 'class', size, visibility,
          roles: ['Builder', 'Designer', 'Writer', 'Analyst'].slice(0, size - 1),
          ...(eventId ? { eventId } : { classCode: `CRWD ${tag.slice(0, 3)}` }),
        }),
      }
    }],
    // invite someone to a team you own with a free seat
    [4, () => {
      const t = pick(owned.filter((t) => freeRole(s, t)))
      const o = t && pick(others.filter((o) => !s.members.some((m) => m.teamId === t.id && m.userId === o.id)))
      if (!t || !o) return undefined
      return { who: p, label: `invites ${o.name} to ${t.name}`, expect: 'ok', teams: [t.id], run: () => call(p, '/requests', 'POST', { teamId: t.id, userId: o.id, roleLabel: freeRole(s, t) }) }
    }],
    // ask to join a public team
    [3, () => {
      const t = pick(s.teams.filter((t) => t.visibility === 'open' && t.ownerId !== p.id && people.some((x) => x.id === t.ownerId) && freeRole(s, t) && !onTeams.includes(t)))
      return t ? { who: p, label: `asks to join ${t.name}`, expect: 'ok', teams: [t.id], run: () => call(p, '/requests', 'POST', { teamId: t.id, roleLabel: freeRole(s, t) }) } : undefined
    }],
    // answer a request on your team, or an invite to you
    [6, () => {
      const r = pick(s.requests.filter((r) => r.status === 'pending' && ((r.direction === 'invite' && r.userId === p.id) || (r.direction === 'request' && owned.some((t) => t.id === r.teamId)))))
      if (!r) return undefined
      const accept = chance(0.7)
      const joiner = r.userId
      return {
        who: p, label: `${accept ? 'accepts' : 'declines'} ${r.direction} ${r.id.slice(-6)}`, expect: 'ok', teams: [r.teamId],
        run: async () => {
          const res = await call(p, `/requests?id=${r.id}`, 'PATCH', { accept })
          // accepting an invite at an event you're already on asks you to confirm the move
          const from = res.body.details && (res.body.details as Record<string, string>).switchFrom
          if (res.status === 400 && from && chance(0.7)) return call(p, `/requests?id=${r.id}`, 'PATCH', { accept, leaveTeamId: from })
          return res
        },
        after: async () => (accept && !(await onRoster(r.teamId, joiner)) ? `accepted ${r.direction} ${r.id} but ${joiner.slice(0, 8)} isn't on the roster` : null),
      }
    }],
    // withdraw an invite you sent
    [1, () => {
      const r = pick(s.requests.filter((r) => r.status === 'pending' && r.direction === 'invite' && owned.some((t) => t.id === r.teamId)))
      return r ? { who: p, label: `withdraws invite ${r.id.slice(-6)}`, expect: 'ok', teams: [r.teamId], run: () => call(p, `/requests?id=${r.id}`, 'DELETE') } : undefined
    }],
    // leave a team you're on
    [2, () => {
      const t = pick(onTeams)
      return t ? {
        who: p, label: `leaves ${t.name}`, expect: 'ok', teams: [t.id],
        run: () => call(p, '/members', 'DELETE', { teamId: t.id }),
        after: async () =>
          (await onRoster(t.id, p.id)) ? `left ${t.name} but is still on its roster` : notified('left', t.id, [t.ownerId]),
      } : undefined
    }],
    // kick someone off your team
    [1, () => {
      const t = pick(owned.filter((t) => s.members.some((m) => m.teamId === t.id)))
      const m = t && pick(s.members.filter((m) => m.teamId === t.id))
      return t && m ? {
        who: p, label: `removes ${m.userId.slice(0, 8)} from ${t.name}`, expect: 'ok', teams: [t.id],
        run: () => call(p, '/members', 'DELETE', { teamId: t.id, userId: m.userId }),
        after: async () =>
          (await onRoster(t.id, m.userId)) ? `removed from ${t.name} but still on its roster` : notified('removed', t.id, [m.userId]),
      } : undefined
    }],
    // reassign a teammate's role (what a drag on the court does)
    [3, () => {
      const t = pick(owned.filter((t) => s.members.some((m) => m.teamId === t.id)))
      const m = t && pick(s.members.filter((m) => m.teamId === t.id))
      const role = t && m ? pick(t.roles.filter((r) => r !== m.roleLabel)) : undefined
      return t && m && role ? {
        who: p, label: `makes ${m.userId.slice(0, 8)} ${role} on ${t.name}`, expect: 'ok', teams: [t.id],
        run: () => call(p, '/members', 'PATCH', { teamId: t.id, userId: m.userId, roleLabel: role }),
        after: async () => {
          const [row] = (await db`select role_label from team_members where team_id = ${t.id} and user_id = ${m.userId}`) as { role_label: string }[]
          if (row && row.role_label !== role) return `role on ${t.name} is ${row.role_label}, not ${role}`
          return notified('role-changed', t.id, [m.userId])
        },
      } : undefined
    }],
    // hand a team over
    [1, () => {
      const t = pick(owned.filter((t) => s.members.some((m) => m.teamId === t.id)))
      const m = t && pick(s.members.filter((m) => m.teamId === t.id))
      return t && m ? {
        who: p, label: `hands ${t.name} to ${m.userId.slice(0, 8)}`, expect: 'ok', teams: [t.id],
        run: () => call(p, '/members', 'POST', { teamId: t.id, userId: m.userId }),
        after: async () => {
          const [row] = (await db`select owner_id::text as owner from teams where id = ${t.id}`) as { owner: string }[]
          if (row && row.owner !== m.userId) return `handed ${t.name} over but the owner is still ${row.owner.slice(0, 8)}`
          return notified('transferred', t.id, [m.userId])
        },
      } : undefined
    }],
    // disband
    [1, () => {
      const t = pick(owned)
      const crew = t ? s.members.filter((m) => m.teamId === t.id).map((m) => m.userId) : []
      return t ? {
        who: p, label: `disbands ${t.name}`, expect: 'ok', teams: [t.id],
        run: () => call(p, `/teams?id=${t.id}`, 'DELETE'),
        after: async () =>
          ((await db`select 1 from teams where id = ${t.id}`) as unknown[]).length
            ? `disbanded ${t.name} but it still exists`
            : notified('disbanded', t.id, crew),
      } : undefined
    }],
    // group chats, among connections only
    [1, () => {
      const pickd = connections.filter(() => chance(0.6)).slice(0, 3)
      return pickd.length >= 1 ? { who: p, label: `starts a group with ${pickd.length}`, expect: 'ok', run: () => call(p, '/activity?kind=group', 'POST', { name: `G${round}-${p.n}`, imageHue: 200, memberIds: pickd.map((o) => o.id) }) } : undefined
    }],
    [1, () => {
      const g = pick(s.threads.filter((t) => t.kind === 'group'))
      const o = g && pick(connections.filter((c) => !g.memberIds.includes(c.id)))
      return g && o ? { who: p, label: `adds ${o.name} to group`, expect: 'ok', run: () => call(p, '/activity?kind=group', 'PUT', { threadId: g.id, memberIds: [o.id] }) } : undefined
    }],
    [1, () => {
      const g = pick(s.threads.filter((t) => t.kind === 'group'))
      return g ? { who: p, label: `leaves group ${g.id.slice(0, 10)}`, expect: 'ok', run: () => call(p, '/activity?kind=group', 'DELETE', { threadId: g.id }) } : undefined
    }],
    [1, () => {
      const t = pick(s.threads)
      return t ? { who: p, label: `reads ${t.id.slice(0, 10)}`, expect: 'ok', run: () => call(p, '/activity?kind=read', 'PUT', { threadId: t.id }) } : undefined
    }],
  ]
  const total = moves.reduce((n, [w]) => n + w, 0)
  for (let tries = 0; tries < 10; tries++) {
    let r = rand() * total
    for (const [w, make] of moves) {
      r -= w
      if (r <= 0) {
        const m = make()
        if (m) return m
        break
      }
    }
  }
  const o = pick(others)!
  return { who: p, label: `swipes yes on ${o.name}`, expect: 'ok', run: () => call(p, '/activity?kind=interest', 'PUT', { userId: o.id, choice: 'yes' }) }
}

// ------------------------------------------------------------ the stampede

/**
 * The race a random crowd rarely lines up: one new team, three seats, and a
 * dozen people going for the SAME seat at the same moment. Alternates between
 * everyone asking (the owner then accepts them all at once) and the owner
 * inviting everyone (who then all accept at once).
 *
 * Whatever order the accepts land in: never more people than seats, never two
 * people in one seat, nobody seated under a role the team doesn't have, every
 * accept that said yes really seated someone, and every one that didn't says
 * the team is full rather than 500ing.
 */
async function stampede(n: number) {
  const owner = people[n % people.length]
  const rush = people.filter((p) => p !== owner).sort(() => rand() - 0.5).slice(0, 12)
  const roles = ['Builder', 'Designer', 'Writer']
  const asks = n % 2 === 0
  const made = await call(owner, '/teams', 'POST', {
    name: `Rush${n}-${owner.n}`, type: 'class', size: roles.length + 1, visibility: 'open', roles,
    classCode: `CRWD ${tag.slice(0, 3)}`,
  })
  const teamId = made.body.id as string | undefined
  if (made.status !== 200 || !teamId) return fail(round, `stampede: couldn't create the team (${made.status})`)

  // everyone goes for the first seat
  const opened = await Promise.all(
    rush.map((p) =>
      asks
        ? call(p, '/requests', 'POST', { teamId, roleLabel: roles[0] })
        : call(owner, '/requests', 'POST', { teamId, userId: p.id, roleLabel: roles[0] }),
    ),
  )
  for (const [i, r] of opened.entries())
    if (r.status !== 200) fail(round, `stampede: ${asks ? 'ask' : 'invite'} for ${rush[i].name} got ${r.status} ${r.body.error ?? ''}`)

  const pending = (await db`
    select id, user_id::text as user_id from join_requests where team_id = ${teamId} and status = 'pending'`) as {
    id: string
    user_id: string
  }[]
  const answers = await Promise.all(
    pending.map((r) => {
      const who = asks ? owner : people.find((p) => p.id === r.user_id)!
      return call(who, `/requests?id=${r.id}`, 'PATCH', { accept: true }).then((res) => ({ ...res, userId: r.user_id }))
    }),
  )
  const seated = (await db`
    select user_id::text as user_id, role_label from team_members where team_id = ${teamId}`) as {
    user_id: string
    role_label: string
  }[]
  const said = answers.filter((a) => a.status === 200)
  const what = `${asks ? 'asks' : 'invites'} ×${pending.length}`
  for (const a of answers) {
    if (a.status === 0 || a.status >= 500) fail(round, `stampede ${what}: an accept got ${a.status} ${a.body.error ?? ''}`)
    else if (a.status >= 400 && !/full|filled|seat/i.test(String(a.body.error))) fail(round, `stampede ${what}: odd refusal ${a.status} ${a.body.error}`)
  }
  if (seated.length > roles.length) fail(round, `stampede ${what}: ${seated.length} seated in ${roles.length} seats`)
  if (said.length !== seated.length) fail(round, `stampede ${what}: ${said.length} accepts said yes, ${seated.length} seated`)
  for (const a of said) if (!seated.some((m) => m.user_id === a.userId)) fail(round, `stampede ${what}: accept said yes, ${a.userId.slice(0, 8)} not seated`)
  const labels = seated.map((m) => m.role_label)
  if (new Set(labels).size !== labels.length) fail(round, `stampede ${what}: two people in one seat [${labels.sort().join(', ')}]`)
  for (const l of labels) if (!roles.includes(l)) fail(round, `stampede ${what}: seated as ${l}, which the team doesn't have`)
  count(`stampede ${what}: ${seated.length} seated · [${labels.sort().join(', ')}]`)
}

// ----------------------------------------------------------------- the run

let round = 0
await bootServer(dbUrl, 'crowd')
console.log(`seed ${SEED} · ${PEOPLE} people · ${ROUNDS} rounds\n`)

try {
  await makeBystander()
  for (let i = 0; i < PEOPLE; i++) people.push(await signUp(i))
  // give everyone a profile so they're a real, visible person to each other
  await Promise.all(
    people.map((p) =>
      call(p, '/profile', 'PATCH', {
        year: pick(['1st year', '2nd year', '3rd year', '4th year']),
        major: pick(['Dance', 'Biology', 'Computer Science', 'Mechanical Engineering', 'Film and Media Studies']),
        bio: `Crowd member ${p.n}.`,
        commitment: 1 + Math.floor(rand() * 4),
      }),
    ),
  )
  const ev = (await (await fetch(`${BASE}/api/events`)).json().catch(() => ({}))) as { events?: { id: string }[] }
  eventIds = (ev.events ?? []).slice(0, 2).map((e) => e.id)
  if (eventIds.length === 0) console.log('no upcoming events: one-team-per-event goes untested this run')

  const started = Date.now()
  for (round = 1; round <= ROUNDS; round++) {
    const states = new Map<string, State>()
    await Promise.all(people.map(async (p) => states.set(p.id, await stateOf(p))))
    const moves = people.map((p) => choose(p, states.get(p.id)!, states))

    // everyone at once: the races two people tapping together would hit
    const results = await Promise.all(moves.map((m) => m.run()))

    const touched = new Map<string, number>()
    for (const m of moves) for (const t of m.teams ?? []) touched.set(t, (touched.get(t) ?? 0) + 1)

    for (const [i, m] of moves.entries()) {
      const r = results[i]
      const err = String(r.body.error ?? '')
      if (VERBOSE) console.log(`  r${round} ${m.who.name}: ${m.label} -> ${r.status} ${err}`)
      if (r.status === 0 || r.status >= 500) {
        fail(round, `${m.who.name} ${m.label}: ${r.status} ${err}`)
      } else if (m.expect === 'refused') {
        if (r.status < 400) fail(round, `${m.who.name} ${m.label} and the server ALLOWED it (${r.status})`)
        else count(`refused correctly: ${m.label}`)
      } else if (r.status >= 400) {
        // a legal-looking move the server turned down: usually the crowd's
        // view was a round stale (someone filled the seat first), so it's
        // counted, not failed. A message that shows up a lot is worth reading.
        count(`declined ${r.status}: ${err.slice(0, 70)}`)
      } else {
        count(`ok: ${m.label.split(' ')[0]}`)
        // only judge a postcondition when nothing else this round touched the team
        if (m.after && (m.teams ?? []).every((t) => touched.get(t) === 1)) {
          const bad = await m.after()
          if (bad) fail(round, `${m.who.name}: ${bad}`)
        }
      }
    }

    if (STAMPEDE && round % STAMPEDE === 0 && people.length >= 5) await stampede(round / STAMPEDE)

    const after = new Map<string, State>()
    await Promise.all(people.map(async (p) => after.set(p.id, await stateOf(p))))
    await checkViews(round, after)
    if (round === 1 || round === ROUNDS) await bystanderReaches(round)
    const broken = await checkInvariants(db)
    for (const b of broken) fail(round, `invariant broken: ${b.rule} ${JSON.stringify(b.rows[0])}`)

    if (round % 5 === 0) console.log(`round ${round}/${ROUNDS} · ${problems.length} problems`)
    if (OWN_SERVER && devWorkers() > MAX_WORKERS && round < ROUNDS) {
      console.log(`restarting vercel dev (${devWorkers()} workers)…`)
      await restartServer()
    }
  }

  const leak = await bystanderUntouched()
  if (leak) fail(round, leak)
  else console.log('sealed: nothing the crowd did reached the real-campus bystander')

  console.log(`\n${ROUNDS} rounds in ${((Date.now() - started) / 60_000).toFixed(1)} min. What the crowd did:`)
  for (const [k, n] of [...tally.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)}  ${k}`)
} catch (err) {
  problems.push(`harness: ${(err as Error).message}`)
  console.log(`\nHARNESS ERROR at round ${round}: ${(err as Error).message}`)
} finally {
  printInvariants(await checkInvariants(db))
  await cleanup()
  await stopServer()
}

console.log(`\n${problems.length === 0 ? 'clean' : `${problems.length} problems`} · seed ${SEED} · ${people.length} accounts deleted`)
if (problems.length) console.log(`replay with:  SEED=${SEED} PEOPLE=${PEOPLE} ROUNDS=${ROUNDS} npm run check:crowd`)
process.exit(problems.length ? 1 : 0)
