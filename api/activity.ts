import { sql } from './_lib/db.js'
import { badRequest, bool, readBody, route, str } from './_lib/http.js'
import { requireUserId } from './_lib/session.js'
import { loadTeamState } from './_lib/teams.js'

/**
 * The small per-user writes, behind one function because the Hobby plan caps
 * a deployment at 12 Serverless Functions and these three share every import:
 *
 *   PUT  /api/activity?kind=interest  { userId, choice: 'yes'|'later'|null }
 *   PUT  /api/activity?kind=saved     { userId, saved: boolean }
 *   POST /api/activity?kind=message   { threadId, text }
 *
 * All three are scoped to the signed-in user BY CONSTRUCTION — the row is
 * always written as from them. Nobody can manufacture someone else's interest
 * (which would fake a match into existence), read or write another person's
 * saved list, or post a message as somebody else.
 */
const kindOf = (req: { query: Record<string, unknown> }) => {
  const kind = req.query.kind
  if (kind !== 'interest' && kind !== 'saved' && kind !== 'message') {
    throw badRequest('kind must be "interest", "saved" or "message".')
  }
  return kind
}

export default route({
  PUT: async (req) => {
    const me = await requireUserId(req)
    const kind = kindOf(req)
    const body = readBody(req)
    const userId = str(body, 'userId', { max: 80, required: true })!
    const db = sql()

    if (kind === 'saved') {
      // a private bookmark: no handshake, no signal, nothing sent to them
      if (bool(body, 'saved') ?? true) {
        await db`
          insert into saved_people (user_id, saved_user_id) values (${me}, ${userId})
          on conflict do nothing
        `
      } else {
        await db`delete from saved_people where user_id = ${me} and saved_user_id = ${userId}`
      }
      return loadTeamState(me)
    }

    if (kind !== 'interest') throw badRequest('PUT expects kind=interest or kind=saved.')
    if (userId === me) throw badRequest('You can’t express interest in yourself.')

    const choice = body.choice
    if (choice === null || choice === undefined) {
      await db`delete from interests where from_id = ${me} and to_id = ${userId}`
      return loadTeamState(me)
    }
    if (choice !== 'yes' && choice !== 'later') {
      throw badRequest('choice must be "yes", "later" or null.')
    }
    // 'later' is private by construction: it lives on MY row and the other
    // person is never told. A demote, not a block.
    await db`
      insert into interests (from_id, to_id, choice) values (${me}, ${userId}, ${choice})
      on conflict (from_id, to_id) do update set choice = excluded.choice, created_at = now()
    `
    return loadTeamState(me)
  },

  POST: async (req) => {
    const me = await requireUserId(req)
    if (kindOf(req) !== 'message') throw badRequest('POST expects kind=message.')
    const body = readBody(req)
    const threadId = str(body, 'threadId', { max: 80, required: true })!
    const text = str(body, 'text', { max: 2000, required: true })!

    const id = `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
    await sql()`
      insert into messages (id, thread_id, from_id, body)
      values (${id}, ${threadId}, ${me}, ${text})
    `
    return { id }
  },
})
