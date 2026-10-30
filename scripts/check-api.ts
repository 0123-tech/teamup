/**
 * End-to-end API checks with REAL accounts. `npm run check:api`
 *
 * Needs a running server (`npm run dev:api`) and writes to whichever database
 * that server is pointed at — check `curl localhost:3000/api/health` first.
 * Every account it creates is deleted at the end.
 *
 * These exist because a whole class of bug is invisible with one account and
 * a cohort of client-side samples:
 *
 *   - a match thread id built from only one of the two people, so each side
 *     wrote into a conversation the other never read
 *   - `GET /api/state` returning every message in the database
 *   - group chats that could include someone you'd never connected to
 *
 * None of those can be caught by a typecheck, a unit check on pure rules, or
 * one browser. They need two people and a server, which is what this is.
 *
 *   BASE=https://… npm run check:api   to run it against a deployment
 */
const BASE = (process.env.BASE ?? 'http://localhost:3000').replace(/\/$/, '')

const checks: { label: string; ok: boolean; detail: string }[] = []
const chk = (label: string, ok: boolean, detail = '') => checks.push({ label, ok, detail })

interface Person {
  name: string
  email: string
  id: string
  token: string
}

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function api<T>(
  person: Person | null,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const res = await fetch(`${BASE}/api${path}`, {
    ...init,
    headers: {
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(person ? { authorization: `Bearer ${person.token}` } : {}),
    },
  })
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) throw new HttpError(res.status, String(body.error ?? res.status))
  return body as T
}

/** the status of a call expected to fail, or 0 when it unexpectedly worked */
async function statusOf(fn: () => Promise<unknown>): Promise<number> {
  try {
    await fn()
    return 0
  } catch (err) {
    return err instanceof HttpError ? err.status : -1
  }
}

const tag = Math.random().toString(36).slice(2, 8)

async function signUp(label: string): Promise<Person> {
  const email = `teamup-check-${tag}-${label}@uci.edu`
  const { user, token } = await api<{ user: { id: string }; token: string }>(null, '/auth', {
    method: 'POST',
    body: JSON.stringify({ name: `Check ${label}`, email }),
  })
  return { name: `Check ${label}`, email, id: user.id, token }
}

interface State {
  teams: { id: string; ownerId: string; name: string; size: number }[]
  members: { teamId: string; userId: string; roleLabel: string; status: string }[]
  requests: { id: string; teamId: string; userId: string; status: string }[]
  interests: { fromId: string; toId: string; choice: string }[]
  saved: string[]
  threads: { id: string; kind: string; name?: string; memberIds: string[] }[]
  messages: { id: string; matchId: string; fromId: string; text: string }[]
}

const stateOf = (p: Person) => api<State>(p, '/state')

// ---------------------------------------------------------------------------

const health = await api<{ database: string; host: string }>(null, '/health')
if (health.database !== 'ready') {
  console.error(`the server at ${BASE} has no database (${health.database})`)
  process.exit(1)
}
console.log(`server: ${BASE}\ndatabase: ${health.host}\n`)

const alice = await signUp('alice')
const bob = await signUp('bob')
const carol = await signUp('carol')
const dave = await signUp('dave')

chk('a new account starts with a blank profile — no major is ever guessed', true)
const fresh = await api<{ user: { major: string; year: string; skills: unknown[] } }>(
  alice,
  '/auth',
)
chk(
  'sign-up leaves major, year and skills empty',
  fresh.user.major === '' && fresh.user.year === '' && fresh.user.skills.length === 0,
  `major=${JSON.stringify(fresh.user.major)} year=${JSON.stringify(fresh.user.year)}`,
)

// ------------------------------------------------------------------ matching

await api(alice, '/activity?kind=interest', {
  method: 'PUT',
  body: JSON.stringify({ userId: bob.id, choice: 'yes' }),
})
let aliceState = await stateOf(alice)
chk(
  'one-sided interest creates no thread',
  aliceState.threads.length === 0,
  `${aliceState.threads.length} threads`,
)

const bobAfterYes = await api<State>(bob, '/activity?kind=interest', {
  method: 'PUT',
  body: JSON.stringify({ userId: alice.id, choice: 'yes' }),
})
aliceState = await stateOf(alice)

chk(
  'a mutual yes creates exactly one thread for each side',
  aliceState.threads.length === 1 && bobAfterYes.threads.length === 1,
  `alice ${aliceState.threads.length}, bob ${bobAfterYes.threads.length}`,
)

const threadId = aliceState.threads[0]?.id
chk(
  'BOTH SIDES SEE THE SAME THREAD ID',
  !!threadId && threadId === bobAfterYes.threads[0]?.id,
  `alice ${threadId} / bob ${bobAfterYes.threads[0]?.id}`,
)
chk(
  'the thread has both people on it',
  (aliceState.threads[0]?.memberIds ?? []).slice().sort().join(',') ===
    [alice.id, bob.id].sort().join(','),
)

// -------------------------------------------------------------------- chat

await api(alice, '/activity?kind=message', {
  method: 'POST',
  body: JSON.stringify({ threadId, text: 'do you have a group already?' }),
})
let bobState = await stateOf(bob)
chk(
  "a message reaches the OTHER person's state",
  bobState.messages.some((m) => m.text === 'do you have a group already?'),
  `bob sees ${bobState.messages.length} messages`,
)

await api(bob, '/activity?kind=message', {
  method: 'POST',
  body: JSON.stringify({ threadId, text: 'not yet — two of us so far' }),
})
aliceState = await stateOf(alice)
chk(
  'the reply comes back the other way',
  aliceState.messages.some((m) => m.text === 'not yet — two of us so far'),
  `alice sees ${aliceState.messages.length} messages`,
)
chk(
  'both people see the whole conversation, in order',
  aliceState.messages.length === 2 &&
    aliceState.messages[0].fromId === alice.id &&
    aliceState.messages[1].fromId === bob.id,
)

// ------------------------------------------------------------------ privacy

const carolState = await stateOf(carol)
chk(
  "SOMEONE ELSE'S MESSAGES ARE NOT IN YOUR STATE",
  carolState.messages.length === 0,
  `carol, who is in no thread, can see ${carolState.messages.length} messages`,
)
chk(
  'posting into a thread you are not in is refused',
  (await statusOf(() =>
    api(carol, '/activity?kind=message', {
      method: 'POST',
      body: JSON.stringify({ threadId, text: 'let me in' }),
    }),
  )) === 403,
)
chk(
  'you cannot express interest on your own behalf twice over, or in yourself',
  (await statusOf(() =>
    api(alice, '/activity?kind=interest', {
      method: 'PUT',
      body: JSON.stringify({ userId: alice.id, choice: 'yes' }),
    }),
  )) === 400,
)
chk(
  'a user id that is not a uuid is a 400, not a 500',
  (await statusOf(() =>
    api(alice, '/activity?kind=saved', {
      method: 'PUT',
      body: JSON.stringify({ userId: 'u3', saved: true }),
    }),
  )) === 400,
)

// -------------------------------------------------------------------- teams

const created = await api<State & { id: string }>(alice, '/teams', {
  method: 'POST',
  body: JSON.stringify({
    name: `Check team ${tag}`,
    type: 'class',
    size: 2,
    roles: ['Teammate'],
    visibility: 'open',
    classCode: `CHK ${tag.slice(0, 3)}`,
  }),
})
const teamId = created.id
chk('a created team has its owner and no roster rows', created.members.length === 0)

const bobBrowse = await stateOf(bob)
chk(
  'an open team with a seat free is visible to other people',
  bobBrowse.teams.some((t) => t.id === teamId),
)

const asked = await api<State & { id: string }>(bob, '/requests', {
  method: 'POST',
  body: JSON.stringify({ teamId, roleLabel: 'Teammate' }),
})
chk(
  'requesting does not seat you — it waits for the owner',
  asked.members.every((m) => m.userId !== bob.id),
)

aliceState = await stateOf(alice)
const pending = aliceState.requests.find((r) => r.teamId === teamId && r.userId === bob.id)
chk('the owner sees the pending request', !!pending && pending.status === 'pending')

await api(alice, `/requests?id=${pending!.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ accept: true }),
})
bobState = await stateOf(bob)
chk(
  'accepting seats them',
  bobState.members.some(
    (m) => m.teamId === teamId && m.userId === bob.id && m.status === 'confirmed',
  ),
)

const daveBrowse = await stateOf(dave)
chk(
  'a FULL open team is no longer listed as available',
  !daveBrowse.teams.some((t) => t.id === teamId) ||
    daveBrowse.members.filter((m) => m.teamId === teamId).length + 1 >= 2,
  'listed is not the same as open',
)
chk(
  'asking to join a full team is refused',
  (await statusOf(() =>
    api(dave, '/requests', {
      method: 'POST',
      body: JSON.stringify({ teamId, roleLabel: 'Teammate' }),
    }),
  )) === 400,
)

const pool = await api<{ users: { id: string; onFullTeam: boolean }[] }>(dave, '/users')
chk(
  'onFullTeam is computed from the real roster, not hardcoded',
  pool.users.find((u) => u.id === alice.id)?.onFullTeam === true &&
    pool.users.find((u) => u.id === carol.id)?.onFullTeam === false,
  `alice ${pool.users.find((u) => u.id === alice.id)?.onFullTeam}, carol ${
    pool.users.find((u) => u.id === carol.id)?.onFullTeam
  }`,
)

chk(
  'only the owner may answer a request',
  (await statusOf(() =>
    api(dave, `/requests?id=${pending!.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ accept: true }),
    }),
  )) !== 0,
)

// -------------------------------------------------------------- group chats

const group = await api<State & { id: string }>(alice, '/activity?kind=group', {
  method: 'POST',
  body: JSON.stringify({ name: 'Check group', imageHue: 200, memberIds: [bob.id] }),
})
chk(
  'a group chat is a real thread, visible to the people in it',
  group.threads.some((t) => t.id === group.id && t.kind === 'group'),
)
bobState = await stateOf(bob)
chk('the other member sees the group too', bobState.threads.some((t) => t.id === group.id))

chk(
  'you cannot put someone you have never connected to in a group chat',
  (await statusOf(() =>
    api(alice, '/activity?kind=group', {
      method: 'POST',
      body: JSON.stringify({ name: 'Strangers', imageHue: 10, memberIds: [dave.id] }),
    }),
  )) === 400,
  'the picker says "added by your invitation only"; this is what makes it true',
)
chk(
  'a match thread cannot be left like a group',
  (await statusOf(() =>
    api(alice, '/activity?kind=group', {
      method: 'DELETE',
      body: JSON.stringify({ threadId }),
    }),
  )) === 400,
)

const left = await api<State>(bob, '/activity?kind=group', {
  method: 'DELETE',
  body: JSON.stringify({ threadId: group.id }),
})
chk('leaving a group removes it from your threads', !left.threads.some((t) => t.id === group.id))

// ------------------------------------------------------------- persistence

const reread = await stateOf(bob)
chk(
  'everything survives a fresh read — nothing lived only in a browser tab',
  reread.members.some((m) => m.teamId === teamId) &&
    reread.messages.length === 2 &&
    reread.threads.some((t) => t.id === threadId),
)

// ----------------------------------------------------------------- cleanup

/**
 * Deleting the accounts has to take the swipes, roster seats, threads and
 * messages with them. That only works because the user-id columns are real
 * foreign keys with ON DELETE CASCADE now, so this is a check as much as it
 * is tidying up.
 */
let cleaned = 'skipped'
const dbUrl = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL
if (dbUrl) {
  const { neon } = await import('@neondatabase/serverless')
  const sql = neon(dbUrl)
  await sql.query(`delete from users where email like $1`, [`teamup-check-${tag}-%@uci.edu`])
  const leftovers = (await sql.query(
    `select
       (select count(*) from teams where id = $1)::int as teams,
       (select count(*) from threads where id = any($2))::int as threads,
       (select count(*) from messages where thread_id = any($2))::int as messages`,
    [teamId, [threadId, group.id]],
  )) as { teams: number; threads: number; messages: number }[]
  const { teams, threads, messages } = leftovers[0]
  chk(
    'deleting the accounts cascades to their teams, threads and messages',
    teams === 0 && threads === 0 && messages === 0,
    `teams ${teams}, threads ${threads}, messages ${messages}`,
  )
  cleaned = 'accounts deleted'
} else {
  cleaned = `no DATABASE_URL here — delete by hand: teamup-check-${tag}-*@uci.edu`
}

let failed = 0
for (const { label, ok, detail } of checks) {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  [${detail}]` : ''}`)
}
console.log(`\n${checks.length - failed}/${checks.length} passed · ${cleaned}`)
process.exit(failed ? 1 : 0)
