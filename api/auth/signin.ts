import { one, sql } from '../_lib/db.js'
import { badRequest, readBody, route, str } from '../_lib/http.js'
import { clientIp, enforce } from '../_lib/ratelimit.js'
import { createSession, setSessionCookie } from '../_lib/session.js'
import { loadUser } from '../_lib/users.js'

/**
 * POST /api/auth/signin — { name, email } → { user, token }
 *
 * EMAIL VERIFICATION IS OFF while testing. This endpoint takes the @uci.edu
 * address on trust, exactly like the sign-in screen says it does. It does NOT
 * pretend otherwise: the account is created unverified, nothing in the app
 * claims a green check, and no code is generated that the client could check
 * itself (which would verify nothing anyway).
 *
 * Turning verification on is an insert between two calls, not a rewrite:
 *   1. POST /api/auth/request-code — store a hashed code + expiry against the
 *      email, send it with a provider (Resend/SES/Postmark).
 *   2. POST /api/auth/signin with { email, code } — compare server-side with
 *      safeEqual(), rate-limit by email and IP, then do what this already does.
 * The client's signIn() already round-trips, so only a step is added.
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

    // With verification off, this endpoint creates accounts on request, so it
    // is the one that needs a throttle. Per-email catches hammering a single
    // account; per-IP catches bulk signup, looser because a dorm shares one.
    await enforce([
      { key: `email:${email}`, max: 10, windowSeconds: 600 },
      { key: `ip:${clientIp(req)}`, max: 30, windowSeconds: 600 },
    ])

    // Sign-in and sign-up are the same call: first time creates the account,
    // afterwards it's a login that refreshes the display name. The profile is
    // deliberately left blank — no major, no year, no skills. Guessing a field
    // here is exactly the bias we're removing.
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
})
