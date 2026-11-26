import { sql } from './_lib/db.js'
import { notFound, route } from './_lib/http.js'
import { hiddenFrom } from './_lib/blocks.js'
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
  GET: async (req, res) => {
    // ?photo=<user id>: the image itself. No session check, because an <img>
    // can't send the bearer token the iOS build signs in with. It reveals
    // nothing a signed-in student couldn't see, and the id is an unguessable
    // uuid only handed out inside the signed-in people list.
    if (typeof req.query.photo === 'string') {
      const id = req.query.photo
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound()
      const rows = (await sql()`select photo_data from users where id = ${id}`) as {
        photo_data: string | null
      }[]
      const data = rows[0]?.photo_data
      if (!data) throw notFound()
      res.setHeader('content-type', 'image/jpeg')
      // the URL carries a version, so a new upload is a new URL
      res.setHeader('cache-control', 'public, max-age=31536000, immutable')
      res.status(200).send(Buffer.from(data, 'base64'))
      return undefined
    }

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
            and u.cohort = (select cohort from users where id = ${me})
          order by u.last_active_at desc
          limit ${limit}
        `
      : await db`
          select id from users
          where id <> ${me} and open_to_join
            and cohort = (select cohort from users where id = ${me})
          order by last_active_at desc
          limit ${limit}
        `

    /**
     * People you're already connected to, whether or not they're open to join.
     *
     * "Open to join" means "show me to people looking for teammates". This
     * query used to be the ONLY source of profiles, so switching it off also
     * erased you from your own teammates' court, your matches' chat list and
     * your court's card in Find — the app looked people up and found nobody.
     * Discovery screens filter on `openToJoin` themselves.
     */
    const known = (await db`
      select tm.user_id as id, th.kind = 'group' as shared from thread_members tm
        join thread_members mine on mine.thread_id = tm.thread_id and mine.user_id = ${me}
        join threads th on th.id = tm.thread_id
      union
      select t.owner_id, t.owner_id = ${me}
          or exists (select 1 from team_members m where m.team_id = t.id and m.user_id = ${me})
        from teams t
       where t.visibility = 'open' or t.owner_id = ${me}
          or exists (select 1 from team_members m where m.team_id = t.id and m.user_id = ${me})
          or exists (select 1 from join_requests r where r.team_id = t.id and r.user_id = ${me})
      union
      select m.user_id, t.owner_id = ${me}
          or exists (select 1 from team_members x where x.team_id = t.id and x.user_id = ${me})
        from team_members m join teams t on t.id = m.team_id
       where t.visibility = 'open' or t.owner_id = ${me}
          or exists (select 1 from team_members x where x.team_id = t.id and x.user_id = ${me})
      union
      select r.user_id, false from join_requests r join teams t on t.id = r.team_id
       where t.owner_id = ${me}
      union
      -- the people I blocked, so Settings can name them to unblock
      select blocked_id, true from blocks where blocker_id = ${me}
    `) as { id: string; shared: boolean }[]

    // Blocked, either way: out of discovery entirely, and out of the "known"
    // list too unless you still share a team or a group with them, where
    // the court and the chat need their name to draw at all.
    const hidden = await hiddenFrom(me)
    const ids = new Set((rows as { id: string }[]).map((r) => r.id).filter((id) => !hidden.has(id)))
    for (const k of known) if (k.id !== me && (k.shared || !hidden.has(k.id))) ids.add(k.id)
    // Never across cohorts: App Review's sandbox and the real campus don't
    // see each other, even through an open team's roster (review.ts).
    const sameCohort = (await db`
      select id from users where id = any(${[...ids]}::uuid[])
         and cohort = (select cohort from users where id = ${me})
    `) as { id: string }[]
    const users = await loadUsers(sameCohort.map((r) => r.id))
    // and someone kept only for a shared team or group is sent as not open
    // to join, which is what every discovery screen filters on, so they draw
    // on the court and in the group but never come up to swipe on
    return {
      users: users.map(publicUser).map((u) => (hidden.has(u.id) ? { ...u, openToJoin: false } : u)),
    }
  },
})
