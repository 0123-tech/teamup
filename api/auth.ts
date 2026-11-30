import { one, sql } from './_lib/db.js'
import { ApiError, badRequest, readBody, route, str } from './_lib/http.js'
import { assertClean } from './_lib/filter.js'
import { clientIp, enforce } from './_lib/ratelimit.js'
import {
  clearSessionCookie,
  createSession,
  currentUserId,
  destroySession,
  setSessionCookie,
} from './_lib/session.js'
import { isReviewEmail, reviewCodeMatches } from './_lib/review.js'
import { verifyTotp } from './_lib/totp.js'
import { loadUser } from './_lib/users.js'
import { checkCode, consumeCode, issueCode, sweepExpiredCodes } from './_lib/verify.js'

/**
 * POST   /api/auth?step=request-code — email a one-time code
 * POST   /api/auth                   — sign in or sign up with that code
 * GET    /api/auth                   — who am I? { user } or { user: null }
 * DELETE /api/auth                   — sign out, revoking the session row
 *
 * One function rather than four files: the Hobby plan caps a deployment at 12
 * Serverless Functions and these share all their imports. `?step=` is how the
 * code request fits without spending one.
 *
 * ------------------------------------------------------------------ the fix
 *
 * This endpoint used to take an @uci.edu address ON TRUST. One account per
 * address was already guaranteed by a unique index on lower(email) — a second
 * sign-up returned the same account, it never made a duplicate — but nothing
 * established that the person signing in owned the address. So typing a
 * classmate's email signed you into their account, and because sign-in also
 * refreshes the display name, you could rename it on the way in.
 *
 * Two factors now, in this order:
 *
 *   1. EMAIL. A 6-digit code, generated and checked server-side, emailed and
 *      nowhere else. Never in a response, never logged, no dev bypass — an
 *      earlier version generated the code in the browser and checked it in
 *      the browser, which verified nothing and was removed rather than kept.
 *   2. AUTHENTICATOR, if the account has one enrolled (api/profile.ts).
 *      Checked BEFORE the email code is spent, so needing a second factor
 *      doesn't cost a second email.
 *
 * Still out of scope: proving the person is an enrolled UCI student. That is
 * UCI OIT's to answer (SAML/Shibboleth or OAuth) and needs a university
 * partnership. Owning an @uci.edu address is what this proves, and the
 * sign-in screen says exactly that.
 */
const UCI_EMAIL = /^[^\s@]+@uci\.edu$/i

const readEmail = (body: Record<string, unknown>): string => {
  const email = str(body, 'email', { max: 160, required: true })!.toLowerCase()
  // the one non-UCI address: App Review's, while configured (review.ts)
  if (!UCI_EMAIL.test(email) && !isReviewEmail(email)) {
    throw badRequest('TeamUp is UCI-only for now. Use your @uci.edu email.', {
      email: 'Must be an @uci.edu address',
    })
  }
  return email
}

export default route({
  POST: async (req, res) => {
    const body = readBody(req)
    const email = readEmail(body)
    const ip = clientIp(req)

    // ------------------------------------------------------- launch waitlist
    // The poster's QR page (public/join). No account and no code: a name and
    // a UCI address on a list for the launch email. The same answer whether
    // or not the address was already on it, so it can't be used to check who
    // signed up.
    if (req.query.step === 'waitlist') {
      await enforce([{ key: `waitlist-ip:${ip}`, max: 10, windowSeconds: 3600 }])
      const name = str(body, 'name', { max: 60, required: true })!
      assertClean({ name }, 'public')
      const source = str(body, 'source', { max: 40 })
      await sql()`
        insert into waitlist (email, name, source) values (${email}, ${name}, ${source ?? null})
        on conflict (email) do nothing
      `
      return { joined: true }
    }

    // ---------------------------------------------------- step 1: send a code
    if (req.query.step === 'request-code') {
      // Tighter than the sign-in limit: each of these sends a real email, so
      // the cost of abuse lands on our sending reputation and on whoever's
      // inbox is being used as the target.
      await enforce([
        { key: `code:${email}`, max: 5, windowSeconds: 900 },
        { key: `code-ip:${ip}`, max: 20, windowSeconds: 900 },
      ])
      // The review account has no inbox; its code is configured, not sent.
      // Same answer as always, so this can't be used to discover it.
      if (!isReviewEmail(email)) await issueCode(email)
      sweepExpiredCodes()
      // Identical answer whether or not that address has an account. Saying
      // which would turn this into a way to enumerate who is on TeamUp.
      return { sent: true }
    }

    // ------------------------------------------- step 2: sign in with a code
    const name = str(body, 'name', { max: 60, required: true })!
    // the name only: an email address is what the registrar issued
    assertClean({ name }, 'public')
    const code = str(body, 'code', { max: 10, required: true })!
    const totp = str(body, 'totp', { max: 10 })

    await enforce([
      { key: `email:${email}`, max: 10, windowSeconds: 600 },
      { key: `ip:${ip}`, max: 30, windowSeconds: 600 },
    ])

    // Valid, and the attempt is counted — but not spent yet. The review
    // account checks its configured code instead (rate limits above still
    // apply), and lands in the sandbox cohort below.
    const review = isReviewEmail(email)
    if (review) {
      if (!reviewCodeMatches(email, code)) throw badRequest('That code isn’t right. Check it and try again.')
    } else {
      await checkCode(email, code)
    }

    const db = sql()
    const existing = one(
      (await db`
        select id, totp_secret, totp_enabled from users where lower(email) = ${email}
      `) as { id: string; totp_secret: string | null; totp_enabled: boolean }[],
    )

    if (existing?.totp_enabled && existing.totp_secret) {
      if (!totp) {
        // The code survives this, so the client just adds the second field
        // and posts again. Only someone holding a valid emailed code ever
        // learns that this account has an authenticator.
        throw new ApiError(401, 'Enter the 6-digit code from your authenticator app.', {
          needsTotp: 'true',
        })
      }
      if (!verifyTotp(existing.totp_secret, totp)) {
        throw new ApiError(401, 'That authenticator code isn’t right. Try the next one.', {
          needsTotp: 'true',
        })
      }
    }

    if (!review) await consumeCode(email)

    // Sign-in and sign-up are the same call: first time creates the account
    // with this name, afterwards it's a login and the name is LEFT ALONE.
    // Signing in used to overwrite it with whatever was typed in the Full
    // name box, so a typo at the door renamed you everywhere (QA audit). The
    // name changes in Settings. The profile is deliberately left blank: no
    // major, no year, no skills. Guessing a field here is exactly the bias we
    // removed.
    const rows = await db`
      insert into users (email, name, email_verified_at, cohort)
      values (${email}, ${name}, now(), ${review ? 'review' : 'campus'})
      on conflict (lower(email)) do update
        set email_verified_at = now(),
            last_active_at = now(),
            updated_at = now()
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
      emailVerified: true,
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
