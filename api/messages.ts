import { sql } from './_lib/db.js'
import { readBody, route, str } from './_lib/http.js'
import { requireUserId } from './_lib/session.js'

/**
 * POST /api/messages — { threadId, text }
 *
 * Threads are keyed by match id or group id; the client owns that naming.
 * Always written as FROM the signed-in user, so nobody can post as someone
 * else. Reads come through /api/state with the rest of the boot payload.
 */
export default route({
  POST: async (req) => {
    const me = await requireUserId(req)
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
