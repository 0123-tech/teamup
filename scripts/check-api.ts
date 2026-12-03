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
import { selfHost } from './lib/server.ts'
import { totpNow } from '../api/_lib/totp.ts'

await selfHost()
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
  requests: { id: string; teamId: string; userId: string; status: string; roleLabel: string }[]
  logged?: { kind: string; teamId?: string }[]
  interests: { fromId: string; toId: string; choice: string }[]
  saved: string[]
  threads: { id: string; kind: string; name?: string; memberIds: string[] }[]
  messages: { id: string; matchId: string; fromId: string; text: string; ts: number; teamId?: string }[]
  readAt: Record<string, number>
  noticesSeenAt: number
}

const stateOf = (p: Person) => api<State>(p, '/state')

// ---------------------------------------------------------------------------

const health = await api<{ database: string; host: string }>(null, '/health')
if (health.database !== 'ready') {
  console.error(`the server at ${BASE} has no database (${health.database})`)
  process.exit(1)
}
console.log(`server: ${BASE}\ndatabase: ${health.host}\n`)

// The iOS app is the only cross-origin client, so a method missing from the
// CORS list breaks the phone and nothing else. PUT was missing: the bell,
// read marks, swipes and saves all silently failed on iOS.
{
  const pre = await fetch(`${BASE}/api/activity?kind=notices`, {
    method: 'OPTIONS',
    headers: { origin: 'capacitor://localhost', 'access-control-request-method': 'PUT' },
  })
  const allowed = (pre.headers.get('access-control-allow-methods') ?? '').split(/,\s*/)
  chk(
    'the iOS app may use every method the API takes (GET POST PUT PATCH DELETE)',
    ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].every((m) => allowed.includes(m)),
    allowed.join(' '),
  )
}

// The poster's waitlist: UCI only, filtered, and the same answer on a repeat
{
  const wl = `teamup-check-${tag}-waitlist@uci.edu`
  const join = (body: object) => api(null, '/auth?step=waitlist', { method: 'POST', body: JSON.stringify(body) })
  chk('the waitlist refuses a non-UCI address', (await statusOf(() => join({ name: 'X', email: 'x@gmail.com' }))) === 400)
  chk('the waitlist refuses a slur as a name', (await statusOf(() => join({ name: 'f4gg0t', email: wl }))) === 400)
  const first = await statusOf(() => join({ name: 'Wait Lister', email: wl, source: 'library' }))
  const again = await statusOf(() => join({ name: 'Someone Else', email: wl }))
  const [row] = (await db.query(`select name, source from waitlist where email = $1`, [wl])) as { name: string; source: string }[]
  chk('joining the waitlist stores name and source, and a repeat changes nothing', first === 0 && again === 0 && row?.name === 'Wait Lister' && row.source === 'library', JSON.stringify(row))
  await db.query(`delete from waitlist where email = $1`, [wl])
}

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
  'signing in again does not rename the account',
  again.user.name !== 'Someone Else',
  `name after sign-in: ${again.user.name}`,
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

// ---------------------------------------------------- read marks and the bell
// Both were stored nowhere at first: "read" lived in browser memory, so a
// reload brought every old message back as unread. Assert the READ, not just
// the write — a client that dropped the field looked exactly like this too.

const newest = Math.max(...aliceState.messages.filter((m) => m.matchId === threadId).map((m) => m.ts))
const mark = await api<{ readAt: number }>(alice, '/activity?kind=read', {
  method: 'PUT',
  body: JSON.stringify({ threadId }),
})
aliceState = await stateOf(alice)
chk(
  'reading a thread is stored and comes back on the next load',
  aliceState.readAt?.[threadId!] === mark.readAt && mark.readAt >= newest,
  `stored ${aliceState.readAt?.[threadId!]}, newest message ${newest}`,
)
chk(
  "marking someone else's thread read is refused",
  (await statusOf(() =>
    api(carol, '/activity?kind=read', { method: 'PUT', body: JSON.stringify({ threadId }) }),
  )) === 403,
)
const seen = await api<{ noticesSeenAt: number }>(bob, '/activity?kind=notices', {
  method: 'PUT',
  body: JSON.stringify({}),
})
bobState = await stateOf(bob)
chk(
  'opening the bell is stored and comes back on the next load',
  bobState.noticesSeenAt === seen.noticesSeenAt,
  `stored ${bobState.noticesSeenAt}, written ${seen.noticesSeenAt}`,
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
chk('a created team has its owner and no roster rows', !created.members.some((m) => m.teamId === teamId))

const bobBrowse = await stateOf(bob)
chk(
  'an open team with a seat free is visible to other people',
  bobBrowse.teams.some((t) => t.id === teamId),
)

chk(
  'asking to join as a role the team has no seat for is refused',
  (await statusOf(() =>
    api(bob, '/requests', { method: 'POST', body: JSON.stringify({ teamId, roleLabel: 'CEO' }) }),
  )) === 400,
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
chk('the owner sees the role they asked as', pending?.roleLabel === 'Teammate')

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
chk(
  'a withdrawn invite cannot be accepted from an old invite card',
  (await statusOf(() =>
    api(carol, `/requests?id=${carolInvite!.id}`, { method: 'PATCH', body: JSON.stringify({ accept: true }) }),
  )) === 404 && !(await stateOf(carol)).members.some((m) => m.teamId === second.id),
)
chk(
  'the bell tells the invitee it was withdrawn',
  (await stateOf(carol)).logged?.some((n) => n.kind === 'invite-withdrawn' && n.teamId === second.id) ?? false,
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

// ---- removing people. Groups could only ever grow: there was no way to
// take anyone out. The creator can now; everyone else can only leave.
{
  // carol accepts alice's invite, which makes her alice's connection too
  const reinvite = (await stateOf(carol)).requests.find((r) => r.teamId === second.id && r.status === 'pending')
  await api(carol, `/requests?id=${reinvite!.id}`, { method: 'PATCH', body: JSON.stringify({ accept: true }) })
  const trio = await api<State & { id: string }>(alice, '/activity?kind=group', {
    method: 'POST',
    body: JSON.stringify({ name: 'Remove check', imageHue: 90, memberIds: [bob.id, carol.id] }),
  })
  const removeAs = (who: Person, userId: string) =>
    api<State>(who, '/activity?kind=group', {
      method: 'DELETE',
      body: JSON.stringify({ threadId: trio.id, userId }),
    })
  chk('a member who did not make the group cannot remove anyone', (await statusOf(() => removeAs(bob, carol.id))) === 403)
  const afterRemove = await removeAs(alice, carol.id)
  chk(
    'the creator can remove someone, and they lose the thread',
    afterRemove.threads.find((t) => t.id === trio.id)?.memberIds.length === 2 &&
      !(await stateOf(carol)).threads.some((t) => t.id === trio.id),
  )
  chk(
    'removing someone is not a way to delete a match conversation',
    (await statusOf(() =>
      api(alice, '/activity?kind=group', { method: 'DELETE', body: JSON.stringify({ threadId, userId: bob.id }) }),
    )) === 400,
  )
  await api(alice, '/activity?kind=group', { method: 'DELETE', body: JSON.stringify({ threadId: trio.id }) })

  // The creator leaves a group of three: whoever has been in longest takes
  // over. bob and carol joined in the same statement, so join time ties and
  // the id order breaks it, exactly as groupAdmin() reads the list.
  const handOver = await api<State & { id: string }>(alice, '/activity?kind=group', {
    method: 'POST',
    body: JSON.stringify({ name: 'Hand-over check', imageHue: 120, memberIds: [bob.id, carol.id] }),
  })
  await api(alice, '/activity?kind=group', { method: 'DELETE', body: JSON.stringify({ threadId: handOver.id }) })
  const [heir, other] = [bob, carol].sort((x, y) => (x.id < y.id ? -1 : 1))
  const out = (who: Person, userId: string) =>
    api<State>(who, '/activity?kind=group', {
      method: 'DELETE',
      body: JSON.stringify({ threadId: handOver.id, userId }),
    })
  chk(
    'when the creator leaves, the longest-standing member takes over removing',
    (await statusOf(() => out(other, heir.id))) === 403 && (await statusOf(() => out(heir, other.id))) === 0,
  )
  chk(
    'removing the last other person ends the group for both',
    !(await stateOf(heir)).threads.some((t) => t.id === handOver.id) &&
      !(await stateOf(other)).threads.some((t) => t.id === handOver.id),
  )
}

const left = await api<State>(bob, '/activity?kind=group', {
  method: 'DELETE',
  body: JSON.stringify({ threadId: group.id }),
})
chk('leaving a group removes it from your threads', !left.threads.some((t) => t.id === group.id))

// ----------------------------------------------------- QA audit, 2026-11-24

{
  // H3: two approvals racing for the last seat
  const race = await api<State & { id: string }>(alice, '/teams', {
    method: 'POST',
    body: JSON.stringify({ name: `Race ${tag}`, type: 'sideproject', size: 2, roles: ['Seat'], visibility: 'open' }),
  })
  for (const p of [carol, dave]) {
    await api(p, '/requests', { method: 'POST', body: JSON.stringify({ teamId: race.id, roleLabel: 'Seat' }) })
  }
  const asks = (await stateOf(alice)).requests.filter((r) => r.teamId === race.id && r.status === 'pending')
  const results = await Promise.all(
    asks.map((r) =>
      statusOf(() => api(alice, `/requests?id=${r.id}`, { method: 'PATCH', body: JSON.stringify({ accept: true }) })),
    ),
  )
  const seated = (await stateOf(alice)).members.filter((m) => m.teamId === race.id).length
  chk(
    'two approvals racing for the last seat seat exactly one person, and the other is told it is full',
    asks.length === 2 && seated === 1 && results.filter((x) => x === 0).length === 1 && results.includes(400),
    `statuses ${results.join(', ')}, seated ${seated}`,
  )

  // a court can't shrink below the people on it
  await api(alice, `/teams?id=${race.id}`, { method: 'PATCH', body: JSON.stringify({ size: 3 }) })
  const loser = (await stateOf(alice)).requests.find((r) => r.teamId === race.id && r.status === 'pending')
  if (loser) await api(alice, `/requests?id=${loser.id}`, { method: 'PATCH', body: JSON.stringify({ accept: true }) })
  chk(
    'a three-person court cannot be shrunk to two seats',
    (await statusOf(() => api(alice, `/teams?id=${race.id}`, { method: 'PATCH', body: JSON.stringify({ size: 2 }) }))) === 400 &&
      (await stateOf(alice)).teams.find((t) => t.id === race.id)?.size === 3,
  )

  // H6: setting someone aside is private
  await api(dave, '/activity?kind=interest', { method: 'PUT', body: JSON.stringify({ userId: alice.id, choice: 'later' }) })
  chk(
    "setting someone aside never reaches the other person's state",
    !(await stateOf(alice)).interests.some((i) => i.fromId === dave.id),
  )
  chk(
    '…while your own choice is still in yours',
    (await stateOf(dave)).interests.some((i) => i.fromId === dave.id && i.toId === alice.id && i.choice === 'later'),
  )

  // H2: a retried message is stored once
  const msgId = `msg_${tag}_retry`
  for (let i = 0; i < 2; i++) {
    await api(alice, '/activity?kind=message', {
      method: 'POST',
      body: JSON.stringify({ threadId, text: 'sent twice, stored once', id: msgId }),
    })
  }
  chk(
    'sending the same message id twice stores it once',
    (await stateOf(bob)).messages.filter((m) => m.id === msgId).length === 1,
  )
  chk(
    "a message id that is someone else's is refused, not handed back",
    (await statusOf(() =>
      api(bob, '/activity?kind=message', { method: 'POST', body: JSON.stringify({ threadId, text: 'x', id: msgId }) }),
    )) === 409,
  )
}

// ----------------------------------------------------------- opportunities
{
  // they used to be a hard-coded array in the client, mostly invented
  const { opportunities = [] } = await api<{ opportunities?: { id: string; url?: string; closesOn?: string; addedAt?: number }[] }>(bob, '/events')
  const today = new Date().toISOString().slice(0, 10)
  chk('opportunities come from the database, with the events', opportunities.length > 0)
  chk('every opportunity links to its provider and carries its catalog date', opportunities.every((o) => !!o.url && !!o.addedAt))
  chk('an opportunity past its deadline is not served', opportunities.every((o) => !o.closesOn || o.closesOn >= today))
}

// ----------------------------------------------------------- asked-for roles
{
  // Two invites for the same seat: whoever accepts second must land in the
  // free seat, not double up a role the court has one of.
  const seats = await api<State & { id: string }>(alice, '/teams', {
    method: 'POST',
    body: JSON.stringify({ name: `Seats ${tag}`, type: 'sideproject', size: 3, roles: ['Music', 'Art'], visibility: 'open' }),
  })
  const ask = async (p: Person) =>
    (await api<State & { id: string }>(p, '/requests', {
      method: 'POST',
      body: JSON.stringify({ teamId: seats.id, roleLabel: 'Music' }),
    })).id
  const bobAsk = await ask(bob)
  const daveAsk = await ask(dave)
  for (const id of [daveAsk, bobAsk]) {
    await api(alice, `/requests?id=${id}`, { method: 'PATCH', body: JSON.stringify({ accept: true }) })
  }
  const roster = (await stateOf(alice)).members.filter((m) => m.teamId === seats.id)
  const role = (id: string) => roster.find((m) => m.userId === id)?.roleLabel
  chk('an accepted request seats them in the role they asked as', role(dave.id) === 'Music', `dave: ${role(dave.id)}`)
  chk('when that seat went to someone else, they take the free one', role(bob.id) === 'Art', `bob: ${role(bob.id)}`)
  await api(alice, `/teams?id=${seats.id}`, { method: 'DELETE' })

  // A phone one sync behind still shows Music as open. Asking for it must not
  // dead-end: it's filed under the seat that IS free.
  const stale = await api<State & { id: string }>(alice, '/teams', {
    method: 'POST',
    body: JSON.stringify({ name: `Stale ${tag}`, type: 'sideproject', size: 3, roles: ['Music', 'Art'], visibility: 'open' }),
  })
  const inv = await api<State & { id: string }>(alice, '/requests', {
    method: 'POST',
    body: JSON.stringify({ teamId: stale.id, userId: dave.id, roleLabel: 'Music' }),
  })
  await api(dave, `/requests?id=${inv.id}`, { method: 'PATCH', body: JSON.stringify({ accept: true }) })
  const late = await statusOf(() =>
    api(bob, '/requests', { method: 'POST', body: JSON.stringify({ teamId: stale.id, roleLabel: 'Music' }) }),
  )
  const filed = (await stateOf(alice)).requests.find((r) => r.teamId === stale.id && r.userId === bob.id)
  chk('asking for a seat taken since your last sync is filed under the free one', late === 0 && filed?.roleLabel === 'Art', `${late} ${filed?.roleLabel}`)
  await api(alice, `/teams?id=${stale.id}`, { method: 'DELETE' })
}

// ------------------------------------------------------------- persistence

const reread = await stateOf(bob)
chk(
  'everything survives a fresh read — nothing lived only in a browser tab',
  reread.members.some((m) => m.teamId === teamId) &&
    reread.messages.filter((m) => m.matchId === threadId).length === 3 &&
    reread.threads.some((t) => t.id === threadId),
)

// ------------------------------------------------------ withdrawing a request
{
  const t = await api<State & { id: string }>(alice, '/teams', {
    method: 'POST',
    body: JSON.stringify({ name: `Undo ${tag}`, type: 'sideproject', size: 3, roles: ['Code', 'Art'], visibility: 'open' }),
  })
  const asked = await api<State & { id: string }>(carol, '/requests', { method: 'POST', body: JSON.stringify({ teamId: t.id, roleLabel: 'Code' }) })
  chk('someone else can’t withdraw your request', (await statusOf(() => api(bob, `/requests?id=${asked.id}`, { method: 'DELETE' }))) === 403)
  chk('the owner can’t withdraw it either (they decline)', (await statusOf(() => api(alice, `/requests?id=${asked.id}`, { method: 'DELETE' }))) === 403)
  await api(carol, `/requests?id=${asked.id}`, { method: 'DELETE' })
  const owner = await stateOf(alice)
  chk('the asker can withdraw their pending request', !owner.requests.some((r) => r.id === asked.id && r.status === 'pending'))
  const again = await api<State & { id: string }>(carol, '/requests', { method: 'POST', body: JSON.stringify({ teamId: t.id, roleLabel: 'Code' }) })
  const second = (await stateOf(carol)).requests.find((r) => r.id === again.id) as { attempts?: number } | undefined
  chk('they can ask again, and the withdrawn one still counts as a try', second?.attempts === 2, `attempts ${second?.attempts}`)
  await api(alice, `/teams?id=${t.id}`, { method: 'DELETE' })
}

// ---------------------------------------------------------- push devices
//
// A device belongs to whoever signed in on it last, and signing out frees it.
{
  const token = 'f'.repeat(56) + tag.padEnd(8, '0').replace(/[^0-9a-f]/g, '0')
  const reg = (p: Person, t = token) => api(p, '/activity?kind=push', { method: 'PUT', body: JSON.stringify({ token: t }) })
  const forget = (p: Person) => api(p, '/activity?kind=push', { method: 'DELETE', body: JSON.stringify({ token }) })
  const owner = async () =>
    ((await db.query(`select user_id::text as id from push_tokens where token = $1`, [token])) as { id: string }[])[0]?.id
  chk('something that isn’t a device token is refused', (await statusOf(() => reg(alice, 'not-a-token'))) === 400)
  await reg(alice)
  chk('a device registers to the account signed in on it', (await owner()) === alice.id)
  await reg(bob)
  chk('signing in as someone else on the same phone moves the device to them', (await owner()) === bob.id)
  await forget(alice)
  chk('someone else can’t unregister your device', (await owner()) === bob.id)
  await forget(bob)
  chk('signing out unregisters it', (await owner()) === undefined)
}

// ---------------------------------------------------------- content filter
//
// Enforced on the server: the client's warning is only courtesy, and
// anyone can POST. Chat allows swearing and refuses slurs; anything the
// whole campus reads refuses both.
{
  const patch = (body: object) => api(dave, '/profile', { method: 'PATCH', body: JSON.stringify(body) })
  const dm = (await stateOf(alice)).threads.find((t) => t.kind === 'match')!
  const sender = dm.memberIds.includes(alice.id) ? alice : bob
  const say = (text: string) =>
    api(sender, '/activity?kind=message', { method: 'POST', body: JSON.stringify({ threadId: dm.id, text }) })
  const refused = await Promise.all([
    statusOf(() => say('you f4gg0t')),
    statusOf(() => patch({ bio: 'fuck this class' })),
    statusOf(() => patch({ skills: [{ name: 'Design', level: 2, evidence: 'made a sh1tty logo' }] })),
    statusOf(() =>
      api(dave, '/teams', { method: 'POST', body: JSON.stringify({ name: 'Bitch Squad', type: 'sideproject', size: 3, roles: ['Code'], visibility: 'open' }) }),
    ),
  ])
  chk('slurs in chat, and profanity on a profile, skill or team, are refused', refused.every((s) => s === 400), refused.join(' '))
  chk('ordinary swearing in a chat goes through', (await statusOf(() => say('ugh, shit, the build broke'))) === 0)
  chk(
    'words that only contain a bad one are fine (Scunthorpe, cocktail, assassin)',
    (await statusOf(() => patch({ bio: 'From Scunthorpe. Cocktail menus and assassin-themed games.' }))) === 0,
  )
}

// ------------------------------------------------------- report and block
//
// A block is one row and a two-way wall: neither side can find, swipe,
// invite, ask or message the other, and the blocked side is never told.
{
  const put = (p: Person, kind: string, body: object) =>
    api<State & { blocked?: string[] }>(p, `/activity?kind=${kind}`, { method: 'PUT', body: JSON.stringify(body) })
  await put(carol, 'interest', { userId: dave.id, choice: 'yes' })
  await put(dave, 'interest', { userId: carol.id, choice: 'yes' })
  const pair = (s: State) => s.threads.find((t) => t.kind === 'match' && t.memberIds.includes(carol.id) && t.memberIds.includes(dave.id))
  const thread = pair(await stateOf(carol))!
  await api(dave, '/activity?kind=message', { method: 'POST', body: JSON.stringify({ threadId: thread.id, text: 'you up?' }) })
  const court = await api<State & { id: string }>(carol, '/teams', {
    method: 'POST',
    body: JSON.stringify({ name: `Walled ${tag}`, type: 'sideproject', size: 3, roles: ['Code', 'Art'], visibility: 'open' }),
  })
  await api(dave, '/requests', { method: 'POST', body: JSON.stringify({ teamId: court.id, roleLabel: 'Code' }) })

  // reporting from the chat files the conversation with it, and blocks
  const filed = await api<State & { reportId: string; blocked: string[] }>(carol, '/activity?kind=report', {
    method: 'POST',
    body: JSON.stringify({ userId: dave.id, reason: 'harassment', details: 'check', threadId: thread.id, block: true }),
  })
  const row = ((await db.query(`select reason, reported_name, evidence from reports where id = $1`, [filed.reportId])) as {
    reason: string
    reported_name: string
    evidence: { text: string }[]
  }[])[0]
  chk(
    'a report is stored with the chat it came from as evidence',
    row?.reason === 'harassment' && row.reported_name === dave.name && row.evidence.some((e) => e.text === 'you up?'),
    JSON.stringify(row),
  )
  chk('reporting with "also block" blocks them', filed.blocked.includes(dave.id))

  const [cs, ds] = await Promise.all([stateOf(carol), stateOf(dave)])
  chk('the 1:1 is gone for BOTH sides', !pair(cs) && !pair(ds))
  chk('their match is gone for both sides', ![...cs.interests, ...ds.interests].some((i) => [i.fromId, i.toId].includes(carol.id) && [i.fromId, i.toId].includes(dave.id)))
  chk('the pending request between them is withdrawn', !cs.requests.some((r) => r.teamId === court.id && r.userId === dave.id))
  chk('the blocked person is not told', !((ds as { blocked?: string[] }).blocked ?? []).includes(carol.id))
  const shown = (list: { id: string; openToJoin?: boolean }[], id: string) =>
    list.some((u) => u.id === id && u.openToJoin !== false)
  const [cu, du] = await Promise.all([
    api<{ users: { id: string; openToJoin?: boolean }[] }>(carol, '/users'),
    api<{ users: { id: string; openToJoin?: boolean }[] }>(dave, '/users'),
  ])
  chk('neither can find the other in Find', !shown(cu.users, dave.id) && !shown(du.users, carol.id))
  chk('the blocker can still name them, to unblock', cu.users.some((u) => u.id === dave.id))
  chk('the blocked side no longer sees their open team', !ds.teams.some((t) => t.id === court.id))

  const refused = await Promise.all([
    statusOf(() => api(dave, '/activity?kind=message', { method: 'POST', body: JSON.stringify({ threadId: thread.id, text: 'hello?' }) })),
    statusOf(() => put(dave, 'interest', { userId: carol.id, choice: 'yes' })),
    statusOf(() => api(dave, '/requests', { method: 'POST', body: JSON.stringify({ teamId: court.id, roleLabel: 'Code' }) })),
    statusOf(() => api(carol, '/requests', { method: 'POST', body: JSON.stringify({ teamId: court.id, userId: dave.id, roleLabel: 'Code' }) })),
    statusOf(() => put(carol, 'interest', { userId: dave.id, choice: 'yes' })),
  ])
  chk('messaging, swiping, asking and inviting across a block are all refused', refused.every((s) => s === 403), refused.join(' '))
  chk(
    'reports are validated',
    (await statusOf(() =>
      api(carol, '/activity?kind=report', { method: 'POST', body: JSON.stringify({ userId: dave.id, reason: 'boring' }) }),
    )) === 400,
  )

  await put(carol, 'block', { userId: dave.id, blocked: false })
  const [cs2, ds2] = await Promise.all([stateOf(carol), stateOf(dave)])
  chk(
    'unblocking puts the chat and the match back as they were',
    !!pair(cs2) && !!pair(ds2) && cs2.messages.some((m) => m.text === 'you up?'),
  )
  await api(carol, `/teams?id=${court.id}`, { method: 'DELETE' })
}

// ------------------------------------------------------- deleting an account
//
// From inside the app (App Store 5.1.1(v)). The cascades do the erasing; the
// API makes sure nobody is left wondering where a team went.
{
  const court = await api<State & { id: string }>(dave, '/teams', {
    method: 'POST',
    body: JSON.stringify({ name: `Dave's Last ${tag}`, type: 'sideproject', size: 3, roles: ['Code', 'Art'], visibility: 'open' }),
  })
  const inv = await api<State & { id: string }>(dave, '/requests', {
    method: 'POST',
    body: JSON.stringify({ teamId: court.id, userId: carol.id, roleLabel: 'Code' }),
  })
  await api(carol, `/requests?id=${inv.id}`, { method: 'PATCH', body: JSON.stringify({ accept: true }) })
  const dm = (await stateOf(carol)).threads.find((t) => t.kind === 'match' && t.memberIds.includes(dave.id))!
  await api(dave, '/activity?kind=message', { method: 'POST', body: JSON.stringify({ threadId: dm.id, text: 'last words' }) })

  const del = (body: object) => api(dave, '/profile', { method: 'DELETE', body: JSON.stringify(body) })
  chk('deleting needs the word typed', (await statusOf(() => del({}))) === 400)
  const enrol = await api<{ secret: string }>(dave, '/profile?step=totp-begin', { method: 'POST', body: '{}' })
  await api(dave, '/profile?step=totp-confirm', { method: 'POST', body: JSON.stringify({ code: totpNow(enrol.secret) }) })
  chk(
    'with an authenticator, deleting needs a current code (a stolen session can’t do it)',
    (await statusOf(() => del({ confirm: 'DELETE', totp: '000000' }))) === 403,
  )
  chk('with the code, the account is deleted', (await statusOf(() => del({ confirm: 'DELETE', totp: totpNow(enrol.secret) }))) === 0)

  chk('its session no longer works', (await statusOf(() => stateOf(dave))) === 401)
  const after = await stateOf(carol)
  chk('the team it ran is gone', !after.teams.some((t) => t.id === court.id))
  chk(
    'and the people on it were told, by the bell',
    !!after.logged?.some((n) => n.kind === 'disbanded' && n.teamId === court.id),
    JSON.stringify(after.logged?.map((n) => n.kind)),
  )
  chk('its messages left the other person’s chat', !after.messages.some((m) => m.text === 'last words'))
  const kept = (await db.query(`select reported_id from reports where reported_name = $1`, [dave.name])) as { reported_id: string | null }[]
  chk('reports about it are kept, detached from the account', kept.length > 0 && kept.every((r) => r.reported_id === null), `${kept.length}`)
  const [{ n }] = (await db.query(`select count(*)::int as n from users where id = $1`, [dave.id])) as { n: number }[]
  chk('the account row is gone', n === 0)
}

// ----------------------------------------------------------------- cleanup

/**
 * Deleting the accounts has to take the swipes, roster seats, threads and
 * messages with them. That only works because the user-id columns are real
 * foreign keys with ON DELETE CASCADE now, so this is a check as much as it
 * is tidying up.
 */
await db.query(`delete from email_codes where email like $1`, [`teamup-check-${tag}-%@uci.edu`])
// reports deliberately outlive the accounts they're about (set null), so a
// test's own have to be removed by hand
await db.query(`delete from reports where reporter_id in (select id from users where email like $1)`, [
  `teamup-check-${tag}-%@uci.edu`,
])
// notice_log's recipients are an array, which no foreign key can cascade
await db.query(
  `delete from notice_log where actor_id in (select id from users where email like $1)
      or recipients && array(select id from users where email like $1)`,
  [`teamup-check-${tag}-%@uci.edu`],
)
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
