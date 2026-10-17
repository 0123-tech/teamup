import { one, sql } from './_lib/db.js'
import { badRequest, readBody, route, str } from './_lib/http.js'
import { clientIp, enforce } from './_lib/ratelimit.js'
import {
  clearSessionCookie,
  createSession,
  currentUserId,
  destroySession,
  setSessionCookie,
} from './_lib/session.js'
import { loadUser } from './_lib/users.js'

/**
 * POST   /api/auth — sign in or sign up (same call)
 * GET    /api/auth — who am I? { user } or { user: null }
 * DELETE /api/auth — sign out, revoking the session row
 *
 * One function rather than three files: the Hobby plan caps a deployment at
 * 12 Serverless Functions, and three auth routes that share all their imports
 * is the easiest place to spend fewer. Methods separate them cleanly.
 *
 * EMAIL VERIFICATION IS OFF while testing. This takes the @uci.edu address on
 * trust, exactly like the sign-in screen says. It does NOT pretend otherwise:
 * the account is created unverified and nothing claims a green check.
 *
 * Turning it on is an insert between two calls, not a rewrite:
 *   1. POST /api/auth?step=request-code — store a hashed code + expiry and
 *      send it (Resend/SES/Postmark).
 *   2. POST /api/auth with { email, code } — compare server-side with
 *      safeEqual(), rate-limit by email and IP, then do what this already does.
 */
const UCI_EMAIL = /^[^\s@]+@uci\.edu$/i

export default route({
  POST: async (req, res) => {
    const body = readBody(req)
    const name = str(body, 'name', { max: 60, required: true })!
    const email = str(body, 'email', { max: 160, required: true })!.toLowerCase()

    if (!UCI_EMAIL.test(email)) {
      throw badRequest('TeamUp is UCI-only for now. Use your @uci.edu email.', {
        email: 'Must be an @uci.edu address',
      })
    }

    // With verification off this endpoint creates accounts on request, so it
    // is the one that needs a throttle. Per-email catches hammering a single
    // account; per-IP catches bulk signup, looser because a dorm shares one.
    await enforce([
      { key: `email:${email}`, max: 10, windowSeconds: 600 },
      { key: `ip:${clientIp(req)}`, max: 30, windowSeconds: 600 },
    ])

    // Sign-in and sign-up are the same call: first time creates the account,
    // afterwards it's a login that refreshes the display name. The profile is
    // deliberately left blank — no major, no year, no skills. Guessing a field
    // here is exactly the bias we removed.
    const rows = await sql()`
      insert into users (email, name)
      values (${email}, ${name})
      on conflict (lower(email)) do update
        set name = excluded.name, last_active_at = now(), updated_at = now()
      returning id
    `
    const row = one(rows as { id: string }[])
    if (!row) throw badRequest('Could not sign you in. Try again.')

    const session = await createSession(row.id, req.headers['user-agent'])
    setSessionCookie(res, session)

    return {
      user: await loadUser(row.id),
      // the Capacitor build stores this; the web build relies on the cookie
      token: session.token,
      expiresAt: session.expiresAt.toISOString(),
      emailVerified: false,
    }
  },

  // 200 with a null user rather than 401: "not signed in" is a normal answer
  // to this question, and the client shouldn't treat its own boot check as an
  // error.
  GET: async (req) => {
    const userId = await currentUserId(req)
    if (!userId) return { user: null }
    return { user: await loadUser(userId) }
  },

  DELETE: async (req, res) => {
    await destroySession(req)
    clearSessionCookie(res)
    return { signedOut: true }
  },
})
