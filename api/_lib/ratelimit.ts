import type { VercelRequest } from '@vercel/node'
import { ApiError } from './http.js'
import { sql } from './db.js'

/**
 * Sliding-window throttle backed by Postgres.
 *
 * It lives in the database rather than in module scope because functions scale
 * out: an in-memory counter only limits whoever happens to land on the same
 * instance, which is not a limit. This is a few extra milliseconds on the
 * sign-in path and nowhere else.
 *
 * Two keys are checked per sign-in. Per-email stops someone hammering one
 * account; per-IP stops someone minting accounts in bulk, which is the actual
 * risk while verification is off. The IP limit is the looser of the two
 * because a whole dorm can share an address.
 */
export interface Limit {
  key: string
  max: number
  windowSeconds: number
}

export async function enforce(limits: Limit[]): Promise<void> {
  const db = sql()

  // Record first, then count, so the count includes this attempt. Counting
  // first and inserting after let a burst of parallel requests all read a
  // count under the limit before any of them had written a row. This way
  // every request in a burst sees the others' rows, so at most `max` pass.
  // A refused attempt still counts toward the window, which is the point.
  for (const limit of limits) {
    await db`insert into auth_attempts (key) values (${limit.key})`
  }

  for (const limit of limits) {
    const rows = (await db`
      select count(*)::int as n from auth_attempts
      where key = ${limit.key}
        and attempted_at > now() - make_interval(secs => ${limit.windowSeconds})
    `) as { n: number }[]

    if ((rows[0]?.n ?? 0) > limit.max) {
      throw new ApiError(429, 'Too many attempts. Wait a few minutes and try again.')
    }
  }

  // Opportunistic cleanup so the table doesn't grow forever. Roughly 1 in 50
  // requests pays for it, which is cheaper than a cron for a table this small.
  if (Math.random() < 0.02) {
    void db`delete from auth_attempts where attempted_at < now() - interval '1 day'`
  }
}

/**
 * Caller IP. Vercel sets x-forwarded-for and, being the proxy, it's the one
 * header here a client can't forge — the LAST entry is the one Vercel added.
 */
export function clientIp(req: VercelRequest): string {
  const header = req.headers['x-forwarded-for']
  const raw = Array.isArray(header) ? header.join(',') : (header ?? '')
  const parts = raw.split(',').map((s) => s.trim()).filter(Boolean)
  // index arithmetic rather than Array.prototype.at: Vercel compiles the
  // functions with an older `lib` than tsconfig.api.json declares, and `.at`
  // fails the build there while passing locally.
  return parts.length > 0 ? parts[parts.length - 1] : 'unknown'
}
