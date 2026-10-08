import { sql } from './_lib/db.js'
import { route } from './_lib/http.js'
import { requireUserId } from './_lib/session.js'
import { loadUsers, publicUser } from './_lib/users.js'

/**
 * GET /api/users — the candidate pool for Find and Home's discovery row.
 *
 * Ranking stays on the client. That's deliberate for now: matching.ts is the
 * thing most likely to change week to week, and keeping it in one place means
 * tuning WEIGHTS doesn't need a deploy to take effect for everyone. It moves
 * server-side when the pool outgrows a single response — at which point the
 * scoring code is imported from src/logic/matching.ts rather than rewritten.
 *
 * Filters here are the ones that must not be client-side, because they're
 * about consent: only people who are open to join, and class scoping honours
 * each user's per-class visibility switch.
 *
 * ?class=ICS 162   only people who opted that class into visibility
 * ?limit=200       cap (default 200, max 500)
 */
export default route({
  GET: async (req) => {
    const me = await requireUserId(req)
    const db = sql()

    // Class codes all contain a space ("ICS 162"), and a query string may
    // encode that as either %20 or '+' depending on who built the URL. The
    // parser only decodes %20, so normalize before matching — a literal '+'
    // never appears in a course code.
    const classCode =
      typeof req.query.class === 'string' ? req.query.class.replace(/\+/g, ' ').trim() : ''
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200))

    const rows = classCode
      ? await db`
          select u.id from users u
          join user_classes c on c.user_id = u.id and c.visible and c.code = ${classCode}
          where u.id <> ${me} and u.open_to_join
          order by u.last_active_at desc
          limit ${limit}
        `
      : await db`
          select id from users
          where id <> ${me} and open_to_join
          order by last_active_at desc
          limit ${limit}
        `

    const users = await loadUsers((rows as { id: string }[]).map((r) => r.id))
    return { users: users.map(publicUser) }
  },
})
