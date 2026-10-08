import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { VercelRequest, VercelResponse } from '@vercel/node'
import { one, sql } from './db.js'
import { unauthorized } from './http.js'

/**
 * Database-backed bearer sessions.
 *
 * The token is 32 random bytes; only its sha-256 hash is stored, so a dump of
 * the sessions table can't be replayed as a login. Sessions are rows rather
 * than signed stateless blobs specifically so sign-out and "log me out
 * everywhere" can actually revoke — a signed JWT can't be taken back.
 *
 * We send it two ways on purpose: an httpOnly cookie for the web build (the
 * browser handles it, and JS can't read it) and the raw token in the sign-in
 * response for the Capacitor build, whose webview origin makes cookies
 * unreliable. Authorization: Bearer wins when both are present.
 */

const COOKIE = 'teamup_session'
const TTL_DAYS = 30

const hash = (token: string) => createHash('sha256').update(token).digest('hex')

export interface Session {
  token: string
  userId: string
  expiresAt: Date
}

export async function createSession(userId: string, userAgent?: string): Promise<Session> {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + TTL_DAYS * 86_400_000)
  await sql()`
    insert into sessions (token_hash, user_id, expires_at, user_agent)
    values (${hash(token)}, ${userId}, ${expiresAt.toISOString()}, ${userAgent ?? null})
  `
  return { token, userId, expiresAt }
}

/** the signed-in user's id, or undefined — never throws */
export async function currentUserId(req: VercelRequest): Promise<string | undefined> {
  const token = tokenFrom(req)
  if (!token) return undefined
  const rows = await sql()`
    select user_id from sessions
    where token_hash = ${hash(token)} and expires_at > now()
  `
  const row = one(rows as { user_id: string }[])
  if (!row) return undefined
  // cheap liveness signal for "last active"; fire-and-forget is fine here
  void sql()`update sessions set last_seen_at = now() where token_hash = ${hash(token)}`
  return row.user_id
}

/** same, but 401s instead of returning undefined */
export async function requireUserId(req: VercelRequest): Promise<string> {
  const id = await currentUserId(req)
  if (!id) throw unauthorized()
  return id
}

export async function destroySession(req: VercelRequest): Promise<void> {
  const token = tokenFrom(req)
  if (!token) return
  await sql()`delete from sessions where token_hash = ${hash(token)}`
}

/** housekeeping — call from a cron once there's one */
export const purgeExpiredSessions = () => sql()`delete from sessions where expires_at < now()`

// ------------------------------------------------------------------ wire

function tokenFrom(req: VercelRequest): string | undefined {
  const auth = req.headers.authorization
  if (auth?.startsWith('Bearer ')) return auth.slice(7).trim() || undefined
  return readCookie(req.headers.cookie, COOKIE)
}

function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    if (part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim())
  }
  return undefined
}

export function setSessionCookie(res: VercelResponse, session: Session) {
  res.setHeader('set-cookie', [
    `${COOKIE}=${encodeURIComponent(session.token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Secure',
    `Max-Age=${TTL_DAYS * 86_400}`,
  ].join('; '))
}

export function clearSessionCookie(res: VercelResponse) {
  res.setHeader('set-cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0`)
}

/** constant-time compare for any future secret checks (codes, invites) */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}
