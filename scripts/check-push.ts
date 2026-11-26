/**
 * The APNs sender, against a fake APNs. `npm run check:push`
 *
 * Real pushes need an Apple developer account and a phone; neither tells you
 * much when it fails silently. This stands up two local HTTP/2 servers playing
 * Apple's production and sandbox hosts, signs with a key made on the spot,
 * and checks what api/_lib/push.ts actually sends and what it does with each
 * answer Apple can give: delivered, app deleted (410), and a sandbox token
 * sent to production (the Xcode-build case).
 *
 * Needs DATABASE_URL (dev branch): the sender reads devices from push_tokens
 * and prunes them there. It makes one throwaway account and deletes it.
 */
import { createHash, createPublicKey, generateKeyPairSync, randomBytes, verify } from 'node:crypto'
import { createServer, type Http2Server, type IncomingHttpHeaders } from 'node:http2'
import type { AddressInfo } from 'node:net'
import { neon } from '@neondatabase/serverless'

const dbUrl = process.env.DATABASE_URL
if (!dbUrl) throw new Error('DATABASE_URL is not set (.env.local).')
const db = neon(dbUrl)

const checks: { label: string; ok: boolean; detail: string }[] = []
const chk = (label: string, ok: boolean, detail = '') => checks.push({ label, ok, detail })

// ------------------------------------------------------------ a fake Apple

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const hex = (c: string) => c.repeat(64)
const TOK = { ok: hex('a'), gone: hex('b'), sandbox: hex('c') }

interface Seen {
  host: 'production' | 'sandbox'
  token: string
  headers: IncomingHttpHeaders
  body: Record<string, unknown>
}
const seen: Seen[] = []

function fakeApple(host: Seen['host']): Promise<Http2Server> {
  const server = createServer((req, res) => {
    let data = ''
    req.on('data', (c: Buffer) => (data += c))
    req.on('end', () => {
      const token = String(req.headers[':path']).replace('/3/device/', '')
      seen.push({ host, token, headers: req.headers, body: JSON.parse(data) as Record<string, unknown> })
      const answer = (status: number, reason?: string) => {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(reason ? JSON.stringify({ reason }) : '')
      }
      if (token === TOK.gone) answer(410, 'Unregistered')
      else if (token === TOK.sandbox && host === 'production') answer(400, 'BadDeviceToken')
      else answer(200)
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)))
}

const [prod, sandbox] = await Promise.all([fakeApple('production'), fakeApple('sandbox')])
const url = (s: Http2Server) => `http://127.0.0.1:${(s.address() as AddressInfo).port}`
process.env.APNS_HOST_PRODUCTION = url(prod)
process.env.APNS_HOST_SANDBOX = url(sandbox)

// the sender reads its config per call, so it's imported after the env is set
const { push } = await import('../api/_lib/push.ts')

// ------------------------------------------------------------- the account

const tag = Math.random().toString(36).slice(2, 7)
/** accounts made further down, for the cleanup */
const extra: string[] = []
const [user] = (await db`
  insert into users (email, name, email_verified_at)
  values (${`teamup-push-${tag}@uci.edu`}, ${`Push Check ${tag}`}, now()) returning id
`) as { id: string }[]

try {
  // no config: a no-op, never an error, nothing sent
  await push([user.id], { title: 't', body: 'b', link: { kind: 'home' } })
  chk('with no APNs key configured, sending is a quiet no-op', seen.length === 0)

  process.env.APNS_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().replace(/\n/g, '\\n')
  process.env.APNS_KEY_ID = 'KEYID12345'
  process.env.APNS_TEAM_ID = 'TEAMID1234'

  await push([user.id], { title: 't', body: 'b', link: { kind: 'home' } })
  chk('someone with no devices gets nothing, and nothing breaks', seen.length === 0)

  await db`insert into push_tokens (token, user_id) values (${TOK.ok}, ${user.id}), (${TOK.gone}, ${user.id}), (${TOK.sandbox}, ${user.id})`

  const long = 'x'.repeat(400)
  await push([user.id, user.id], {
    title: 'Ben Okafor',
    body: long,
    link: { kind: 'chat', threadId: 'm_1_2' },
    group: 'm_1_2',
  })

  const first = seen.find((s) => s.token === TOK.ok)
  chk('every device of the person is sent to, once each', seen.filter((s) => s.host === 'production').length === 3, `${seen.length} requests`)
  const h = first?.headers ?? {}
  chk(
    'the request is the shape APNs wants',
    h[':method'] === 'POST' && h['apns-topic'] === 'com.caidenkatz.teamup' && h['apns-push-type'] === 'alert' && h['apns-priority'] === '10',
    JSON.stringify({ topic: h['apns-topic'], type: h['apns-push-type'] }),
  )

  // the provider token: ES256, kid + iss, and a signature the public key accepts
  const jwt = String(h.authorization ?? '').replace(/^bearer /, '')
  const [head, claims, sig] = jwt.split('.')
  const dec = (s: string) => JSON.parse(Buffer.from(s, 'base64url').toString()) as Record<string, unknown>
  const signed = verify(
    'sha256',
    Buffer.from(`${head}.${claims}`),
    { key: createPublicKey(publicKey.export({ type: 'spki', format: 'pem' })), dsaEncoding: 'ieee-p1363' },
    Buffer.from(sig ?? '', 'base64url'),
  )
  chk(
    'the provider token is a valid ES256 JWT naming the key and the team',
    signed && dec(head).alg === 'ES256' && dec(head).kid === 'KEYID12345' && dec(claims).iss === 'TEAMID1234',
  )

  const aps = (first?.body.aps ?? {}) as { alert?: { title?: string; body?: string }; 'thread-id'?: string }
  chk(
    'the payload carries the alert, the stacking group and where a tap goes',
    aps.alert?.title === 'Ben Okafor' &&
      aps['thread-id'] === 'm_1_2' &&
      JSON.stringify(first?.body.link) === JSON.stringify({ kind: 'chat', threadId: 'm_1_2' }),
  )
  chk('a long message is cut to fit a notification', (aps.alert?.body?.length ?? 0) <= 180, `${aps.alert?.body?.length}`)

  const rows = async () =>
    Object.fromEntries(
      ((await db`select token, env from push_tokens where user_id = ${user.id}`) as { token: string; env: string }[]).map((r) => [
        r.token,
        r.env,
      ]),
    )
  let devices = await rows()
  chk('a device Apple says is gone (410) is deleted', !(TOK.gone in devices))
  chk(
    'a sandbox token refused by production is retried on sandbox, delivered, and remembered',
    seen.some((s) => s.host === 'sandbox' && s.token === TOK.sandbox) && devices[TOK.sandbox] === 'sandbox',
    JSON.stringify(devices),
  )

  seen.length = 0
  await push([user.id], { title: 't', body: 'b', link: { kind: 'home' } })
  chk(
    'the next push goes straight to the right host for each device',
    seen.length === 2 &&
      seen.some((s) => s.host === 'production' && s.token === TOK.ok) &&
      seen.some((s) => s.host === 'sandbox' && s.token === TOK.sandbox),
    seen.map((s) => `${s.host}:${s.token[0]}`).join(' '),
  )


  // ---------------------------------------------- what the API sends, when
  //
  // The real handlers, called in-process with the fake Apple still standing:
  // a swipe, a match, a message, an invite and its accept, a group, and a
  // block, each checked for who got buzzed and where a tap would go.
  const people: { id: string; token: string; device: string; name: string }[] = []
  for (const [i, name] of ['Ava', 'Ben'].entries()) {
    const [row] = (await db`
      insert into users (email, name, email_verified_at)
      values (${`teamup-push-${tag}-${name.toLowerCase()}@uci.edu`}, ${`${name} Push${tag}`}, now()) returning id
    `) as { id: string }[]
    const token = randomBytes(32).toString('base64url')
    await db`
      insert into sessions (token_hash, user_id, expires_at, user_agent)
      values (${createHash('sha256').update(token).digest('hex')}, ${row.id}, ${new Date(Date.now() + 3_600_000).toISOString()}, 'check:push')
    `
    people.push({ id: row.id, token, device: hex(String(i + 1)), name: `${name} Push${tag}` })
  }
  const [ava, ben] = people
  extra.push(ava.id, ben.id)
  const handlers = {
    activity: (await import('../api/activity.ts')).default,
    requests: (await import('../api/requests.ts')).default,
    teams: (await import('../api/teams.ts')).default,
  }
  const call = async (
    h: keyof typeof handlers,
    who: (typeof people)[number],
    method: string,
    query: Record<string, string>,
    body: object = {},
  ) => {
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
    const req = { method, query, headers: { authorization: `Bearer ${who.token}` }, body }
    await (handlers[h] as unknown as (q: unknown, r: unknown) => Promise<void>)(req, res)
    if (status !== 200) throw new Error(`${h} ${method} ${JSON.stringify(query)} → ${status} ${JSON.stringify(out)}`)
    return out as Record<string, unknown>
  }
  const to = (p: (typeof people)[number]) => seen.filter((s) => s.token === p.device)
  const alert = (s?: Seen) => ((s?.body.aps ?? {}) as { alert?: { title?: string; body?: string } }).alert ?? {}
  const link = (s?: Seen) => s?.body.link as Record<string, string> | undefined
  const step = async (fn: () => Promise<unknown>) => {
    seen.length = 0
    await fn()
  }

  for (const p of people) await call('activity', p, 'PUT', { kind: 'push' }, { token: p.device })

  await step(() => call('activity', ava, 'PUT', { kind: 'interest' }, { userId: ben.id, choice: 'yes' }))
  chk('a swipe tells the other person someone wants to team up', /Ava wants to team up/.test(alert(to(ben)[0]).title ?? '') && to(ava).length === 0)

  await step(() => call('activity', ava, 'PUT', { kind: 'interest' }, { userId: ben.id, choice: 'yes' }))
  chk('saying yes again (a retry, a double tap) doesn’t buzz them twice', to(ben).length === 0)

  await step(() => call('activity', ben, 'PUT', { kind: 'interest' }, { userId: ava.id, choice: 'yes' }))
  const matchPush = to(ava)[0]
  const threadId = link(matchPush)?.threadId ?? ''
  chk('the swipe that makes a match tells the other side, and opens the chat', alert(matchPush).title === 'It’s a match' && /^m_/.test(threadId))

  await step(() => call('activity', ben, 'POST', { kind: 'message' }, { threadId, text: 'want to build the robot?' }))
  chk(
    'a message buzzes the other person, titled with the sender, never the sender',
    alert(to(ava)[0]).title === ben.name && alert(to(ava)[0]).body === 'want to build the robot?' && to(ben).length === 0,
  )

  const team = await call('teams', ava, 'POST', {}, { name: `Push Bots ${tag}`, type: 'sideproject', size: 3, roles: ['Code', 'Art'], visibility: 'open' })
  await step(() => call('requests', ava, 'POST', {}, { teamId: team.id, userId: ben.id, roleLabel: 'Code' }))
  chk('an invite buzzes the invitee and opens the chat with the card', /^Invite to Push Bots/.test(alert(to(ben)[0]).title ?? '') && link(to(ben)[0])?.threadId === threadId)

  const [inv] = (await db`select id from join_requests where team_id = ${team.id as string} and user_id = ${ben.id} and direction = 'invite'`) as { id: string }[]
  await step(() => call('requests', ben, 'PATCH', { id: inv.id }, { accept: true }))
  chk('accepting an invite tells the owner, and opens their court', alert(to(ava)[0]).body === 'Ben joined the team.' && link(to(ava)[0])?.kind === 'myCourt')

  let groupId = ''
  await step(async () => {
    groupId = (await call('activity', ava, 'POST', { kind: 'group' }, { name: `Push Group ${tag}`, imageHue: 10, memberIds: [ben.id] })).id as string
  })
  chk('being added to a group buzzes you', alert(to(ben)[0]).body === 'Ava added you to the group.' && to(ava).length === 0)

  await step(() => call('activity', ben, 'POST', { kind: 'message' }, { threadId: groupId, text: 'hi all' }))
  chk('a group message is titled with the group and says who', alert(to(ava)[0]).title === `Push Group ${tag}` && alert(to(ava)[0]).body === 'Ben: hi all')

  await call('activity', ava, 'PUT', { kind: 'block' }, { userId: ben.id, blocked: true })
  await step(() => call('activity', ben, 'POST', { kind: 'message' }, { threadId: groupId, text: 'still here' }))
  chk('after a block, their messages in a shared group no longer buzz you', to(ava).length === 0)

  await call('activity', ava, 'DELETE', { kind: 'push' }, { token: ava.device })
  await call('activity', ava, 'PUT', { kind: 'block' }, { userId: ben.id, blocked: false })
  await step(() => call('activity', ben, 'POST', { kind: 'message' }, { threadId, text: 'you there?' }))
  chk('after signing out, that phone gets nothing', to(ava).length === 0)

  // Apple down: the sender gives up quietly rather than failing the request
  prod.close()
  sandbox.close()
  const t0 = Date.now()
  let threw = false
  try {
    await push([user.id], { title: 't', body: 'b', link: { kind: 'home' } })
  } catch {
    threw = true
  }
  chk('with APNs unreachable, sending neither throws nor hangs', !threw && Date.now() - t0 < 5000, `${Date.now() - t0}ms`)
  devices = await rows()
  chk('and an unreachable APNs deletes nobody’s device', Object.keys(devices).length === 2)
} finally {
  await db`delete from notice_log where recipients && ${[user.id, ...extra]}::uuid[] or actor_id = any(${[user.id, ...extra]})`
  await db`delete from users where id = any(${[user.id, ...extra]})`
  prod.close()
  sandbox.close()
}

let failed = 0
for (const { label, ok, detail } of checks) {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  [${detail}]` : ''}`)
}
console.log(`\n${checks.length - failed}/${checks.length} passed · account deleted`)
process.exit(failed ? 1 : 0)
