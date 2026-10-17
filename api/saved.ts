import { sql } from './_lib/db.js'
import { bool, readBody, route, str } from './_lib/http.js'
import { requireUserId } from './_lib/session.js'
import { loadTeamState } from './_lib/teams.js'

/**
 * PUT /api/saved — { userId, saved: boolean }
 *
 * A private bookmark. No handshake, no signal, and nothing is sent to the
 * person saved. Scoped to the signed-in user's own list by construction, so
 * one person's saved list can never be read or written by another.
 */
export default route({
  PUT: async (req) => {
    const me = await requireUserId(req)
    const body = readBody(req)
    const userId = str(body, 'userId', { max: 80, required: true })!
    const saved = bool(body, 'saved') ?? true

    if (saved) {
      await sql()`
        insert into saved_people (user_id, saved_user_id) values (${me}, ${userId})
        on conflict do nothing
      `
    } else {
      await sql()`delete from saved_people where user_id = ${me} and saved_user_id = ${userId}`
    }
    return loadTeamState(me)
  },
})
