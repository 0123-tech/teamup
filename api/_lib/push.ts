import { createPrivateKey, sign } from 'node:crypto'
import { connect, type ClientHttp2Session } from 'node:http2'
import { sql } from './db.js'

/**
 * Push notifications, straight to Apple (APNs). No SDK and no relay service:
 * one HTTP/2 POST per device with a short-lived ES256 token is the whole
 * protocol, and Node has both built in.
 *
 * Why push at all: the app polls while it's open, but iOS suspends it the
 * moment it's in the background. Without this, an invite or a message sat
 * unseen until the student happened to open TeamUp again.
 *
 * Configured by five env vars, from an APNs auth key made in the Apple
 * Developer account (Certificates, IDs & Profiles → Keys → Apple Push
 * Notifications service):
 *
 *   APNS_KEY        the .p8 file's contents (newlines may be written \n)
 *   APNS_KEY_ID     its 10-character Key ID
 *   APNS_TEAM_ID    the developer account's Team ID
 *   APNS_BUNDLE_ID  defaults to com.caidenkatz.teamup (capacitor.config.ts)
 *
 * Without them every send is a no-op, logged once. A push is never worth
 * failing the request that caused it: the message is already stored, and the
 * bell and the poll will show it either way.
 */

/** where a tap on the notification takes you: the same actions as the bell */
export type PushLink =
  | { kind: 'chat'; threadId: string }
  | { kind: 'myCourt'; teamId: string }
  | { kind: 'home' }

export interface Push {
  title: string
  body: string
  link: PushLink
  /** notifications with the same group stack together on the lock screen */
  group?: string
}

const HOSTS = { production: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' }
type Env = keyof typeof HOSTS
// overridable ONLY so scripts/check-push.ts can stand up a fake APNs
const hostFor = (env: Env) =>
  (env === 'production' ? process.env.APNS_HOST_PRODUCTION : process.env.APNS_HOST_SANDBOX) ?? HOSTS[env]

const config = () => {
  const key = process.env.APNS_KEY
  const keyId = process.env.APNS_KEY_ID
  const teamId = process.env.APNS_TEAM_ID
  if (!key || !keyId || !teamId) return null
  return {
    key: key.replace(/\\n/g, '\n'),
    keyId,
    teamId,
    topic: process.env.APNS_BUNDLE_ID ?? 'com.caidenkatz.teamup',
  }
}

/**
 * The provider token. Apple accepts one for up to an hour and refuses one
 * refreshed more often than every 20 minutes, so it's cached for 40.
 */
let jwt: { value: string; at: number } | null = null
function providerToken(c: NonNullable<ReturnType<typeof config>>): string {
  if (jwt && Date.now() - jwt.at < 40 * 60_000) return jwt.value
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const unsigned = `${b64({ alg: 'ES256', kid: c.keyId })}.${b64({ iss: c.teamId, iat: now })}`
  // ieee-p1363: the raw r||s signature a JWT wants, not DER
  const signature = sign('sha256', Buffer.from(unsigned), {
    key: createPrivateKey(c.key),
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url')
  jwt = { value: `${unsigned}.${signature}`, at: Date.now() }
  return jwt.value
}

interface Result {
  status: number
  reason?: string
}

function post(session: ClientHttp2Session, token: string, headers: Record<string, string>, body: string): Promise<Result> {
  return new Promise((resolve) => {
    const req = session.request({ ':method': 'POST', ':path': `/3/device/${token}`, ...headers })
    let status = 0
    let data = ''
    req.on('response', (h) => {
      status = Number(h[':status'])
    })
    req.setEncoding('utf8')
    req.on('data', (chunk: string) => (data += chunk))
    req.on('end', () => {
      let reason: string | undefined
      try {
        reason = data ? (JSON.parse(data) as { reason?: string }).reason : undefined
      } catch {
        reason = data.slice(0, 80)
      }
      resolve({ status, reason })
    })
    req.on('error', (err) => resolve({ status: 0, reason: err.message }))
    req.end(body)
  })
}

/** false until the APNS_* vars are set; callers skip their lookups then */
export const pushConfigured = () => config() !== null

let warned = false

/**
 * Notify these people on every device they've registered. Resolves when
 * Apple has answered or 4 seconds pass, whichever is first: a serverless
 * function can be frozen the moment it responds, so the caller awaits this
 * rather than firing and forgetting, and the cap keeps a slow APNs from
 * slowing the request that sent the message.
 */
export async function push(userIds: string[], p: Push): Promise<void> {
  const to = [...new Set(userIds)].filter(Boolean)
  if (!to.length) return
  const c = config()
  if (!c) {
    if (!warned) console.warn('[push] APNS_KEY / APNS_KEY_ID / APNS_TEAM_ID not set: notifications are off')
    warned = true
    return
  }
  try {
    await Promise.race([send(c, to, p), new Promise((r) => setTimeout(r, 4000))])
  } catch (err) {
    console.error('[push] failed', err)
  }
}

async function send(c: NonNullable<ReturnType<typeof config>>, to: string[], p: Push) {
  const db = sql()
  const devices = (await db`
    select token, env from push_tokens where user_id = any(${to}::uuid[])
  `) as { token: string; env: Env }[]
  if (!devices.length) return

  const body = JSON.stringify({
    aps: {
      alert: { title: p.title, body: p.body.length > 180 ? `${p.body.slice(0, 177)}…` : p.body },
      sound: 'default',
      ...(p.group ? { 'thread-id': p.group } : {}),
    },
    link: p.link,
  })
  const headers = {
    authorization: `bearer ${providerToken(c)}`,
    'apns-topic': c.topic,
    'apns-push-type': 'alert',
    'apns-priority': '10',
  }

  const sessions = new Map<Env, ClientHttp2Session>()
  const session = (env: Env) => {
    let s = sessions.get(env)
    if (!s) {
      s = connect(hostFor(env))
      s.on('error', () => {})
      sessions.set(env, s)
    }
    return s
  }
  const dead: string[] = []
  const moved: { token: string; env: Env }[] = []
  try {
    await Promise.all(
      devices.map(async (d) => {
        let r = await post(session(d.env), d.token, headers, body)
        // A token from an Xcode build is a sandbox token, and the
        // production host calls it a bad token. Try the other host once and
        // remember which one took it.
        if (r.status === 400 && r.reason === 'BadDeviceToken') {
          const other: Env = d.env === 'production' ? 'sandbox' : 'production'
          r = await post(session(other), d.token, headers, body)
          if (r.status === 200) moved.push({ token: d.token, env: other })
        }
        if (r.status === 410 || (r.status === 400 && r.reason === 'BadDeviceToken')) dead.push(d.token)
        else if (r.status !== 200) console.error(`[push] ${r.status} ${r.reason ?? ''}`)
      }),
    )
  } finally {
    for (const s of sessions.values()) s.close()
  }
  // the app was deleted, or the token was never valid anywhere
  if (dead.length) await db`delete from push_tokens where token = any(${dead})`
  for (const m of moved) await db`update push_tokens set env = ${m.env} where token = ${m.token}`
}

/** a display name's first word, for "Ben: on my way" */
export const firstName = (name: string) => name.split(' ')[0]

export async function nameOf(userId: string): Promise<string> {
  const rows = (await sql()`select name from users where id = ${userId}`) as { name: string }[]
  return rows[0]?.name ?? 'Someone'
}
