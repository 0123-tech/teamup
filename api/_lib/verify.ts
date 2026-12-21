import { createHash, randomInt } from 'node:crypto'
import { sql } from './db.js'
import { badRequest } from './http.js'
import { send, signInCode } from './mail.js'

/**
 * Email ownership, proved with a one-time code.
 *
 * This is the thing that was missing. `POST /api/auth` used to take an
 * @uci.edu address on trust, which meant anyone who typed your address got a
 * session for your account — and, because sign-in also refreshes the display
 * name, could rename it on the way in. One account per address was already
 * enforced by a unique index; what was missing was any reason to believe the
 * person signing in owned it.
 *
 * An earlier version of the app generated a code in the browser and checked
 * it in the browser. That was removed rather than kept, because it verified
 * nothing. Everything here happens server-side and the code is only ever sent
 * over email — it is never in a response body, never logged, and there is no
 * development bypass. A bypass is indistinguishable from the hole.
 */

export const CODE_TTL_MINUTES = 10
/** attempts per issued code. The real brake on guessing a 6-digit secret. */
const MAX_ATTEMPTS = 5

const hash = (email: string, code: string) =>
  createHash('sha256').update(`${email}:${code}`).digest('hex')

/** 6 digits, from a CSPRNG. randomInt is uniform; Math.random is not. */
const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0')

/**
 * Issues a code and emails it. Replaces any code already pending for the
 * address, so the most recent email is always the one that works — two valid
 * codes at once is a confusing way to double your guessing surface.
 *
 * Throws only when the SEND fails. It deliberately reveals nothing about
 * whether the address has an account: the caller answers identically either
 * way, or this becomes a way to enumerate who is on TeamUp.
 */
export async function issueCode(email: string): Promise<void> {
  const code = newCode()
  const expires = new Date(Date.now() + CODE_TTL_MINUTES * 60_000)

  await sql()`
    insert into email_codes (email, code_hash, expires_at, attempts, sent_at)
    values (${email}, ${hash(email, code)}, ${expires.toISOString()}, 0, now())
    on conflict (email) do update
      set code_hash = excluded.code_hash,
          expires_at = excluded.expires_at,
          attempts = 0,
          sent_at = now()
  `

  // Sending last: a row with no email behind it is a code nobody can use,
  // which is harmless. An email with no row would be a code that never works.
  await send({ ...signInCode(code, CODE_TTL_MINUTES), to: email })
}

/**
 * Checks a code WITHOUT spending it, counting the attempt either way.
 *
 * Separate from `consumeCode` for one reason: an account with an
 * authenticator has to be asked for its second factor after the email code
 * is known good but before it is burned. Spending it first would mean every
 * 2FA sign-in needed two emails.
 */
export async function checkCode(email: string, code: string): Promise<void> {
  // Count the attempt and read the row in ONE statement. Reading the count and
  // incrementing it separately let a burst of parallel guesses all read
  // "0 attempts" and all be checked, so MAX_ATTEMPTS only held for guesses
  // sent one at a time. The row lock on update serialises them: exactly
  // MAX_ATTEMPTS requests ever see attempts <= MAX_ATTEMPTS.
  const rows = (await sql()`
    update email_codes set attempts = attempts + 1
    where email = ${email}
    returning code_hash, expires_at, attempts
  `) as { code_hash: string; expires_at: string; attempts: number }[]
  const row = rows[0]

  if (!row) throw badRequest('Ask for a new code. That one has expired or was already used.')
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await sql()`delete from email_codes where email = ${email}`
    throw badRequest('That code has expired. Ask for a new one.')
  }
  if (row.attempts > MAX_ATTEMPTS) {
    await sql()`delete from email_codes where email = ${email}`
    throw badRequest('Too many tries on that code. Ask for a new one.')
  }

  if (row.code_hash !== hash(email, code.replace(/\D/g, ''))) {
    const left = MAX_ATTEMPTS - row.attempts
    throw badRequest(
      left > 0
        ? `That code isn't right. ${left} ${left === 1 ? 'try' : 'tries'} left.`
        : 'That code isn’t right. Ask for a new one.',
    )
  }
}

/** spends the code. Single use is the point; call this once sign-in succeeds. */
export const consumeCode = (email: string) =>
  sql()`delete from email_codes where email = ${email}`

/**
 * Housekeeping, paid for by roughly one request in fifty — cheaper than a
 * cron for a table that holds one row per sign-in attempt in flight.
 */
export function sweepExpiredCodes(): void {
  if (Math.random() < 0.02) {
    void sql()`delete from email_codes where expires_at < now() - interval '1 day'`
  }
}
