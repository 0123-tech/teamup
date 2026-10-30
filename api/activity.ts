import { sql } from './_lib/db.js'
import { arr, badRequest, bool, int, readBody, route, str, uuid } from './_lib/http.js'
import { requireUserId } from './_lib/session.js'
import { loadTeamState } from './_lib/teams.js'
import {
  addToGroupThread,
  assertThreadMember,
  createGroupThread,
  ensureMatchThread,
  leaveGroupThread,
} from './_lib/threads.js'

/**
 * The small per-user writes, behind one function because the Hobby plan caps
 * a deployment at 12 Serverless Functions and these share every import:
 *
 *   PUT    /api/activity?kind=interest  { userId, choice: 'yes'|'later'|null }
 *   PUT    /api/activity?kind=saved     { userId, saved: boolean }
 *   POST   /api/activity?kind=message   { threadId, text }
 *   POST   /api/activity?kind=group     { name, imageHue, memberIds[] }
 *   PUT    /api/activity?kind=group     { threadId, memberIds[] }
 *   DELETE /api/activity?kind=group     { threadId }
 *
 * Interest and saved are scoped to the signed-in user BY CONSTRUCTION — the
 * row is always written as from them, so nobody can manufacture someone
 * else's interest (which would fake a match into existence) or read and write
 * another person's bookmarks.
 *
 * Chat is scoped by THREAD MEMBERSHIP, which has to be checked rather than
 * constructed: a thread id is a parameter. Posting to a thread you aren't in
 * used to be accepted.
 */
type Kind = 'interest' | 'saved' | 'message' | 'group'

const kindOf = (req: { query: Record<string, unknown> }): Kind => {
  const kind = req.query.kind
  if (kind !== 'interest' && kind !== 'saved' && kind !== 'message' && kind !== 'group') {
    throw badRequest('kind must be "interest", "saved", "message" or "group".')
  }
  return kind
}

const threadArg = (body: Record<string, unknown>) =>
  str(body, 'threadId', { max: 120, required: true })!

const memberArg = (body: Record<string, unknown>) =>
  (arr(body, 'memberIds') ?? []).map((id) => {
    if (typeof id !== 'string') throw badRequest('memberIds must be user ids.')
    return uuid({ id }, 'id', { required: true })!
  })

export default route({
  PUT: async (req) => {
    const me = await requireUserId(req)
    const kind = kindOf(req)
    const body = readBody(req)
    const db = sql()

    if (kind === 'group') {
      await addToGroupThread(threadArg(body), me, memberArg(body))
      return loadTeamState(me)
    }

    const userId = uuid(body, 'userId', { required: true })!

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

    if (kind !== 'interest') throw badRequest('PUT expects kind=interest, saved or group.')
    if (userId === me) throw badRequest('You can’t express interest in yourself.')

    const choice = body.choice
    if (choice === null || choice === undefined) {
      // The match thread is deliberately LEFT BEHIND. Clearing interest drops
      // the match, but deleting the conversation would destroy a history both
      // people wrote; re-matching reopens exactly where it stopped.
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

    // A match forms the moment the second 'yes' lands, and either side's
    // swipe can be that one — so the thread is created here rather than in
    // some "accept the match" step, which doesn't exist.
    if (choice === 'yes') {
      const mutual = (await db`
        select 1 from interests
         where from_id = ${userId} and to_id = ${me} and choice = 'yes'
      `) as unknown[]
      if (mutual.length > 0) await ensureMatchThread(me, userId)
    }
    return loadTeamState(me)
  },

  POST: async (req) => {
    const me = await requireUserId(req)
    const kind = kindOf(req)
    const body = readBody(req)

    if (kind === 'group') {
      const name = str(body, 'name', { max: 40, required: true })!
      const imageHue = int(body, 'imageHue', 0, 360) ?? 0
      const id = await createGroupThread(me, name, imageHue, memberArg(body))
      return { id, ...(await loadTeamState(me)) }
    }

    if (kind !== 'message') throw badRequest('POST expects kind=message or kind=group.')
    const threadId = threadArg(body)
    const text = str(body, 'text', { max: 2000, required: true })!
    await assertThreadMember(threadId, me)

    const id = `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
    const rows = (await sql()`
      insert into messages (id, thread_id, from_id, body)
      values (${id}, ${threadId}, ${me}, ${text})
      returning id, thread_id, from_id, body, created_at
    `) as {
      id: string
      thread_id: string
      from_id: string
      body: string
      created_at: string
    }[]
    const row = rows[0]
    // the stored row, so the client can swap out its optimistic copy rather
    // than keeping a second one with a locally minted id
    return {
      message: {
        id: row.id,
        matchId: row.thread_id,
        fromId: row.from_id,
        text: row.body,
        ts: new Date(row.created_at).getTime(),
      },
    }
  },

  DELETE: async (req) => {
    const me = await requireUserId(req)
    if (kindOf(req) !== 'group') throw badRequest('DELETE expects kind=group.')
    await leaveGroupThread(threadArg(readBody(req)), me)
    return loadTeamState(me)
  },
})
