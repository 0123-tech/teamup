import { sql } from './_lib/db.js'
import { ApiError, arr, badRequest, bool, int, readBody, route, str, uuid } from './_lib/http.js'
import { requireUserId } from './_lib/session.js'
import { loadTeamState } from './_lib/teams.js'
import {
  addToGroupThread,
  assertThreadMember,
  createGroupThread,
  ensureMatchThread,
  leaveGroupThread,
  removeFromGroupThread,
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
 *   DELETE /api/activity?kind=group     { threadId }            leave
 *   DELETE /api/activity?kind=group     { threadId, userId }    remove them (admin)
 *   PUT    /api/activity?kind=read      { threadId }   marks a chat read
 *   PUT    /api/activity?kind=notices   {}             marks the bell seen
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
const KINDS = ['interest', 'saved', 'message', 'group', 'read', 'notices'] as const
type Kind = (typeof KINDS)[number]

const kindOf = (req: { query: Record<string, unknown> }): Kind => {
  const kind = req.query.kind
  if (!KINDS.includes(kind as Kind)) throw badRequest(`kind must be one of: ${KINDS.join(', ')}.`)
  return kind as Kind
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

    // Read marks and the bell are written at SERVER time, the same clock as
    // messages.created_at, and answered with just the stamp: these fire on
    // every thread open, and a whole state reload each time would be waste.
    if (kind === 'read') {
      const threadId = threadArg(body)
      // a thread you're in, or the derived id of a match that has no thread
      // row yet (matchThreadId: m_<id>_<id>, sorted) with you as one side
      const ownMatch = /^m_[0-9a-f-]{36}_[0-9a-f-]{36}$/.test(threadId) && threadId.includes(me)
      if (!ownMatch) await assertThreadMember(threadId, me)
      const rows = (await db`
        insert into thread_reads (user_id, thread_id) values (${me}, ${threadId})
        on conflict (user_id, thread_id) do update set read_at = now()
        returning read_at
      `) as { read_at: string }[]
      return { threadId, readAt: new Date(rows[0].read_at).getTime() }
    }
    if (kind === 'notices') {
      const rows = (await db`
        update users set notices_seen_at = now() where id = ${me} returning notices_seen_at
      `) as { notices_seen_at: string }[]
      return { noticesSeenAt: new Date(rows[0].notices_seen_at).getTime() }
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

    if (kind !== 'interest') throw badRequest('PUT expects kind=interest, saved, group, read or notices.')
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

    // The client names the message, so a retry is idempotent: if the first
    // attempt was stored but its answer never arrived, sending again finds the
    // same row instead of posting it twice.
    const given = str(body, 'id', { max: 40 })
    if (given && !/^msg_[a-z0-9]+_[a-z0-9]+$/.test(given)) throw badRequest('Bad message id.')
    const id = given ?? `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
    const db = sql()
    await db`
      insert into messages (id, thread_id, from_id, body)
      values (${id}, ${threadId}, ${me}, ${text})
      on conflict (id) do nothing
    `
    const rows = (await db`
      select id, thread_id, from_id, body, created_at from messages
       where id = ${id} and from_id = ${me} and thread_id = ${threadId}
    `) as {
      id: string
      thread_id: string
      from_id: string
      body: string
      created_at: string
    }[]
    const row = rows[0]
    // the id belonged to someone else's message: never hand that back
    if (!row) throw new ApiError(409, 'That message could not be sent. Try again.')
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
    const body = readBody(req)
    // one verb for both ways out of a group: with a userId it's the admin
    // removing someone, without one it's you leaving
    const userId = uuid(body, 'userId')
    if (userId && userId !== me) await removeFromGroupThread(threadArg(body), me, userId)
    else await leaveGroupThread(threadArg(body), me)
    return loadTeamState(me)
  },
})
