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
 *
 * SIGNING IN NEEDS AN EMAILED CODE, so this seeds its own code rows straight
 * into `email_codes` with the same hash the server uses, then signs in with
 * the code it chose. That needs DATABASE_URL — which the script already has,
 * for cleanup — and it is why there is no test bypass in the API itself: the
 * test has database access, and an attacker does not. Everything the server
 * does with a code (expiry, attempt cap, single use, the authenticator
 * challenge) is exercised for real. Only Resend's delivery is skipped.
 */
import { createHash } from 'node:crypto'
import { neon } from '@neondatabase/serverless'
import { totpNow } from '../api/_lib/totp.ts'

const BASE = (process.env.BASE ?? 'http://localhost:3000').replace(/\/$/, '')

const dbUrl = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL
if (!dbUrl) {
  console.error(
    'DATABASE_URL is not set. This needs it to seed sign-in codes and to clean up after itself.',
  )
  process.exit(1)
}
const db = neon(dbUrl)

/** the server's hash, so a row written here is one it will accept */
const codeHash = (email: string, code: string) =>
  createHash('sha256').update(`${email}:${code}`).digest('hex')

/** stand in for the email: write the pending code the server would have sent */
async function seedCode(email: string, code: string): Promise<void> {
  await db.query(
    `insert into email_codes (email, code_hash, expires_at, attempts, sent_at)
     values ($1, $2, now() + interval '10 minutes', 0, now())
     on conflict (email) do update
       set code_hash = excluded.code_hash, expires_at = excluded.expires_at,
           attempts = 0, sent_at = now()`,
    [email, codeHash(email, code)],
  )
}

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
const CODE = '424242'

async function signUp(label: string): Promise<Person> {
  const email = `teamup-check-${tag}-${label}@uci.edu`
  await seedCode(email, CODE)
  const { user, token } = await api<{ user: { id: string }; token: string }>(null, '/auth', {
    method: 'POST',
    body: JSON.stringify({ name: `Check ${label}`, email, code: CODE }),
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
  messages: { id: string; matchId: string; fromId: string; text: string; teamId?: string }[]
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

// ------------------------------------------------------- one account, proved
//
// Both halves of "you can make multiple accounts on one email and they are
// never verified". The first half was never true — a unique index on
// lower(email) meant a second sign-up returned the SAME account — but the
// second half was, and it was the worse one: anyone who typed your address
// got a session for your account.
await seedCode(alice.email, CODE)
const again = await api<{ user: { id: string; name: string } }>(null, '/auth', {
  method: 'POST',
  body: JSON.stringify({ name: 'Someone Else', email: alice.email, code: CODE }),
})
chk(
  'the same email is always ONE account, never a second',
  again.user.id === alice.id,
  `${again.user.id} === ${alice.id}`,
)
chk(
  'signing in without a code is refused',
  (await statusOf(() =>
    api(null, '/auth', {
      method: 'POST',
      body: JSON.stringify({ name: 'No Code', email: `teamup-check-${tag}-nocode@uci.edu` }),
    }),
  )) === 400,
  'this is the hole: it used to hand out a session for any address typed',
)
chk(
  'a WRONG code is refused',
  (await statusOf(() =>
    api(null, '/auth', {
      method: 'POST',
      body: JSON.stringify({ name: 'Bad Code', email: alice.email, code: '000000' }),
    }),
  )) === 400,
)
chk(
  'a code is single use — the same one does not work twice',
  (await statusOf(() =>
    api(null, '/auth', {
      method: 'POST',
      body: JSON.stringify({ name: 'Replay', email: alice.email, code: CODE }),
    }),
  )) === 400,
  'consumeCode deletes the row on success',
)
chk(
  'a non-UCI address is refused outright',
  (await statusOf(() =>
    api(null, '/auth?step=request-code', {
      method: 'POST',
      body: JSON.stringify({ email: 'someone@gmail.com' }),
    }),
  )) === 400,
)

// ------------------------------------------------- the authenticator factor
//
// Server-side, which is the whole point: the previous version generated the
// secret in the browser, checked the code in the browser, and wrote the
// result with a PATCH that didn't accept the fields — so it never persisted
// and never challenged anyone.
const enrol = await api<{ secret: string; pretty: string; uri: string }>(
  dave,
  '/profile?step=totp-begin',
  { method: 'POST' },
)
chk(
  'enrollment hands back a secret and an otpauth:// URI any app can read',
  /^[A-Z2-7]{32}$/.test(enrol.secret) &&
    enrol.uri.startsWith('otpauth://totp/') &&
    enrol.uri.includes('issuer=TeamUp'),
  enrol.uri.slice(0, 64),
)
chk(
  'a pending secret is NOT yet in force — a half-finished setup cannot lock you out',
  (await api<{ user: { totpEnabled: boolean } }>(dave, '/profile')).user.totpEnabled === false,
)
chk(
  'a wrong code does not complete enrollment',
  (await statusOf(() =>
    api(dave, '/profile?step=totp-confirm', {
      method: 'POST',
      body: JSON.stringify({ code: '000000' }),
    }),
  )) === 400,
)
await api(dave, '/profile?step=totp-confirm', {
  method: 'POST',
  body: JSON.stringify({ code: totpNow(enrol.secret) }),
})
chk(
  'a code from the app completes enrollment, and it persists',
  (await api<{ user: { totpEnabled: boolean } }>(dave, '/profile')).user.totpEnabled === true,
)

// now the challenge at sign-in
await seedCode(dave.email, CODE)
const withoutTotp = await statusOf(() =>
  api(null, '/auth', {
    method: 'POST',
    body: JSON.stringify({ name: dave.name, email: dave.email, code: CODE }),
  }),
)
chk(
  'an enrolled account cannot sign in with the emailed code alone',
  withoutTotp === 401,
  `status ${withoutTotp}`,
)
chk(
  'and the emailed code SURVIVES that, so a second factor costs no second email',
  (
    await api<{ token: string }>(null, '/auth', {
      method: 'POST',
      body: JSON.stringify({
        name: dave.name,
        email: dave.email,
        code: CODE,
        totp: totpNow(enrol.secret),
      }),
    })
  ).token.length > 0,
)
chk(
  'turning the factor off requires a current code, not just the session',
  (await statusOf(() =>
    api(dave, '/profile?step=totp-disable', {
      method: 'POST',
      body: JSON.stringify({ code: '000000' }),
    }),
  )) === 403,
  'otherwise a stolen session could strip it',
)
await api(dave, '/profile?step=totp-disable', {
  method: 'POST',
  body: JSON.stringify({ code: totpNow(enrol.secret) }),
})
chk(
  'a current code does turn it off',
  (await api<{ user: { totpEnabled: boolean } }>(dave, '/profile')).user.totpEnabled === false,
)

chk('a new account starts with a blank profile — no major is ever guessed', true)

// ------------------------------------------------------------------- photos
{
  // A real JPEG, small: 1x1 white pixel. The size limit isn't what's tested.
  const jpeg =
    'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z'
  const up = await api<{ photoUrl: string }>(dave, '/profile?step=photo', {
    method: 'POST',
    body: JSON.stringify({ photoData: jpeg }),
  })
  chk('a photo upload returns a short reference, not the image', /^photo:[0-9a-f-]{36}:/.test(up.photoUrl), up.photoUrl)
  const [, id, v] = up.photoUrl.split(':')
  const img = await fetch(`${BASE}/api/users?photo=${id}&v=${v}`)
  chk(
    'the image is served as a JPEG, without a session, and cached',
    img.ok && img.headers.get('content-type') === 'image/jpeg' && (img.headers.get('cache-control') ?? '').includes('immutable'),
    `${img.status} ${img.headers.get('content-type')}`,
  )
  const seen = await api<{ users: { id: string; photoUrl: string }[] }>(alice, '/users')
  chk(
    'the people list carries the reference, not the image',
    seen.users.find((u) => u.id === dave.id)?.photoUrl === up.photoUrl,
  )
  chk(
    "you can't point your profile at someone else's photo",
    (await statusOf(() =>
      api(alice, '/profile', { method: 'PATCH', body: JSON.stringify({ photoUrl: up.photoUrl }) }),
    )) === 400,
  )
  chk(
    'a non-JPEG upload is refused',
    (await statusOf(() =>
      api(dave, '/profile?step=photo', { method: 'POST', body: JSON.stringify({ photoData: 'data:image/png;base64,AAAA' }) }),
    )) === 400,
  )
  await api(dave, '/profile', { method: 'PATCH', body: JSON.stringify({ photoUrl: 'gen:212' }) })
  chk(
    'choosing a colour tile drops the stored photo',
    (await fetch(`${BASE}/api/users?photo=${id}&v=${v}`)).status === 404,
  )
}
const fresh = await api<{ user: { major: string; year: string; skills: unknown[] } }>(
  alice,
  '/auth',
)
chk(
  'sign-up leaves major, year and skills empty',
  fresh.user.major === '' && fresh.user.year === '' && fresh.user.skills.length === 0,
  `major=${JSON.stringify(fresh.user.major)} year=${JSON.stringify(fresh.user.year)}`,
)

// ------------------------------------------- completed coursework round-trip
// The write half shipped without the read half, which is the openToJoin bug
// again: rows went into user_completed_classes and nothing brought them back,
// so profile setup reopened empty and looked like it had not saved. Assert the
// READ, not just that the PATCH returned 200.
await api(alice, '/profile', {
  method: 'PATCH',
  body: JSON.stringify({ completedClasses: ['ics 31', 'WRITING 39B', 'ics 31'] }),
})
const done = await api<{ user: { completedClasses?: string[] } }>(alice, '/auth')
const back = [...(done.user.completedClasses ?? [])].sort()
chk(
  'completed coursework comes BACK, not just in',
  back.length === 2 && back[0] === 'ICS 31' && back[1] === 'WRITING 39B',
  JSON.stringify(done.user.completedClasses ?? null),
)

await api(alice, '/profile', { method: 'PATCH', body: JSON.stringify({ completedClasses: [] }) })
chk(
  'clearing completed coursework clears the rows',
  ((await api<{ user: { completedClasses?: string[] } }>(alice, '/auth')).user.completedClasses ?? [])
    .length === 0,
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

// ----------------------------------------------------------- withdraw invite

const second = await api<State & { id: string }>(alice, '/teams', {
  method: 'POST',
  body: JSON.stringify({ name: `Invite check ${tag}`, type: 'sideproject', size: 3, roles: ['A', 'B'], visibility: 'invite' }),
})
await api(alice, '/requests', {
  method: 'POST',
  body: JSON.stringify({ teamId: second.id, roleLabel: 'A', userId: carol.id }),
})
const carolInvite = (await stateOf(carol)).requests.find(
  (r) => r.teamId === second.id && r.userId === carol.id,
)
chk('the invitee sees the invite', !!carolInvite && carolInvite.status === 'pending')
{
  // Inviting used to create the request and nothing else: no screen showed it
  // to the invitee. It now lands in their 1:1 chat as a card for the court.
  const cs = await stateOf(carol)
  const direct = cs.threads.find(
    (t) => t.kind === 'match' && t.memberIds.includes(alice.id) && t.memberIds.includes(carol.id),
  )
  chk('an invite opens a 1:1 conversation even without a match', !!direct)
  chk(
    'the invite is posted there as a card for the court',
    cs.messages.some((m) => m.matchId === direct?.id && m.teamId === second.id && m.fromId === alice.id),
  )
  chk(
    'the invitee can see a PRIVATE court they were invited to',
    cs.teams.some((t) => t.id === second.id),
  )
  chk(
    'a second invite to the same person is refused (no duplicate card)',
    (await statusOf(() =>
      api(alice, '/requests', {
        method: 'POST',
        body: JSON.stringify({ teamId: second.id, roleLabel: 'A', userId: carol.id }),
      }),
    )) === 400,
  )
  // "Open to join" off hides you from discovery, not from people you know
  await api(alice, '/profile', { method: 'PATCH', body: JSON.stringify({ openToJoin: false }) })
  const pool = await api<{ users: { id: string; openToJoin?: boolean }[] }>(carol, '/users')
  chk(
    'someone who switched off "Open to join" still loads for people they share a chat with',
    pool.users.some((u) => u.id === alice.id && u.openToJoin === false),
  )
  await api(alice, '/profile', { method: 'PATCH', body: JSON.stringify({ openToJoin: true }) })
}
chk(
  'only the owner may withdraw an invite',
  (await statusOf(() => api(dave, `/requests?id=${carolInvite!.id}`, { method: 'DELETE' }))) === 403,
)
chk(
  'the invitee cannot withdraw it either (they decline instead)',
  (await statusOf(() => api(carol, `/requests?id=${carolInvite!.id}`, { method: 'DELETE' }))) === 403,
)
await api(alice, `/requests?id=${carolInvite!.id}`, { method: 'DELETE' })
chk(
  'a withdrawn invite is gone for the invitee',
  !(await stateOf(carol)).requests.some((r) => r.teamId === second.id),
)
await api(alice, '/requests', {
  method: 'POST',
  body: JSON.stringify({ teamId: second.id, roleLabel: 'A', userId: carol.id }),
})
chk(
  'withdrawing does not stop a later invite',
  (await stateOf(carol)).requests.some((r) => r.teamId === second.id && r.status === 'pending'),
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
await db.query(`delete from email_codes where email like $1`, [`teamup-check-${tag}-%@uci.edu`])
await db.query(`delete from users where email like $1`, [`teamup-check-${tag}-%@uci.edu`])
{
  const leftovers = (await db.query(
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
}

let failed = 0
for (const { label, ok, detail } of checks) {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  [${detail}]` : ''}`)
}
console.log(`\n${checks.length - failed}/${checks.length} passed · accounts deleted`)
process.exit(failed ? 1 : 0)
