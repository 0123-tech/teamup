import { sql } from './_lib/db.js'
import { badRequest, readBody, route, str } from './_lib/http.js'
import { requireUserId } from './_lib/session.js'
import { loadTeamState } from './_lib/teams.js'

/**
 * PUT /api/interests — record a swipe, or clear one.
 *
 *   { userId, choice: 'yes' }    want to connect
 *   { userId, choice: 'later' }  demote them in my grid
 *   { userId, choice: null }     undo
 *
 * Only ever writes the row FROM the signed-in user. Nobody can manufacture
 * someone else's interest in them, which would otherwise be a way to fake a
 * match into existence.
 *
 * 'later' is private by construction: it lives on my row and the other person
 * is never told. It is a demote, not a block.
 */
export default route({
  PUT: async (req) => {
    const me = await requireUserId(req)
    const body = readBody(req)
    const userId = str(body, 'userId', { max: 80, required: true })!
    if (userId === me) throw badRequest('You can’t express interest in yourself.')

    const raw = body.choice
    if (raw === null || raw === undefined) {
      await sql()`delete from interests where from_id = ${me} and to_id = ${userId}`
      return loadTeamState(me)
    }
    if (raw !== 'yes' && raw !== 'later') throw badRequest('choice must be "yes", "later" or null.')

    await sql()`
      insert into interests (from_id, to_id, choice) values (${me}, ${userId}, ${raw})
      on conflict (from_id, to_id) do update set choice = excluded.choice, created_at = now()
    `
    return loadTeamState(me)
  },
})
