import { assertNotHidden, block, hiddenFrom, unblock } from './_lib/blocks.js'
import { sql } from './_lib/db.js'
import { send } from './_lib/mail.js'
import { firstName, nameOf, push, pushConfigured } from './_lib/push.js'
import { ApiError, arr, badRequest, bool, int, readBody, route, str, uuid } from './_lib/http.js'
import { assertClean } from './_lib/filter.js'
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
 *   PUT    /api/activity?kind=block     { userId, blocked: boolean }
 *   PUT    /api/activity?kind=push      { token }      this device wants notifications
 *   DELETE /api/activity?kind=push      { token }      signing out: stop sending here
 *   POST   /api/activity?kind=report    { userId, reason, details?, threadId?, block? }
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
const KINDS = ['interest', 'saved', 'message', 'group', 'read', 'notices', 'block', 'report', 'push'] as const
const REASONS = ['spam', 'harassment', 'inappropriate', 'fake', 'other'] as const
/** reports one person may file a day: enough for a bad day, not a flood */
const REPORTS_PER_DAY = 20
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

    if (kind === 'push') {
      // an APNs device token is 64 hex characters; anything else is not one
      const token = str(body, 'token', { max: 200, required: true })!
      if (!/^[0-9a-f]{64,200}$/i.test(token)) throw badRequest('That isn’t a device token.')
      // The upsert MOVES a device to whoever signed in on it last, so a
      // shared or handed-down phone never keeps notifying the previous owner.
      await db`
        insert into push_tokens (token, user_id) values (${token}, ${me})
        on conflict (token) do update set user_id = excluded.user_id, last_seen_at = now()
      `
      return { ok: true }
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

    if (kind === 'block') {
      if (userId === me) throw badRequest('You can’t block yourself.')
      if (bool(body, 'blocked') ?? true) await block(me, userId)
      else await unblock(me, userId)
      return loadTeamState(me)
    }

    if (kind !== 'interest') throw badRequest('PUT expects kind=interest, saved, block, group, read or notices.')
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
    await assertNotHidden(me, userId)
    // a repeat of a yes already standing (a retry, a double tap) buzzes nobody again
    const before = (await db`
      select choice from interests where from_id = ${me} and to_id = ${userId}
    `) as { choice: string }[]
    const repeat = before[0]?.choice === choice
    // 'later' is private by construction: it lives on MY row and the other
    // person is never told. A demote, not a block.
    await db`
      insert into interests (from_id, to_id, choice) values (${me}, ${userId}, ${choice})
      on conflict (from_id, to_id) do update set choice = excluded.choice, created_at = now()
    `

    // A match forms the moment the second 'yes' lands, and either side's
    // swipe can be that one — so the thread is created here rather than in
    // some "accept the match" step, which doesn't exist.
    if (choice === 'yes' && !repeat) {
      const mutual = (await db`
        select 1 from interests
         where from_id = ${userId} and to_id = ${me} and choice = 'yes'
      `) as unknown[]
      const name = await nameOf(me)
      if (mutual.length > 0) {
        const threadId = await ensureMatchThread(me, userId)
        await push([userId], {
          title: 'It’s a match',
          body: `You and ${name} both want to team up. Say hi.`,
          link: { kind: 'chat', threadId },
        })
      } else {
        await push([userId], {
          title: `${firstName(name)} wants to team up`,
          body: `Say yes back and you can start talking.`,
          link: { kind: 'home' },
        })
      }
    }
    return loadTeamState(me)
  },

  POST: async (req) => {
    const me = await requireUserId(req)
    const kind = kindOf(req)
    const body = readBody(req)

    if (kind === 'group') {
      const name = str(body, 'name', { max: 40, required: true })!
      assertClean({ name }, 'public')
      const imageHue = int(body, 'imageHue', 0, 360) ?? 0
      const id = await createGroupThread(me, name, imageHue, memberArg(body))
      return { id, ...(await loadTeamState(me)) }
    }

    if (kind === 'report') return report(me, body)

    if (kind !== 'message') throw badRequest('POST expects kind=message, group or report.')
    const threadId = threadArg(body)
    const text = str(body, 'text', { max: 2000, required: true })!
    // slurs only: a chat is between people who chose to talk (content-filter.ts)
    assertClean({ text }, 'chat')
    await assertThreadMember(threadId, me)
    // a 1:1 across a block is gone for both sides; a shared group isn't
    const other = (await sql()`
      select tm.user_id from thread_members tm join threads t on t.id = tm.thread_id
       where tm.thread_id = ${threadId} and t.kind = 'match' and tm.user_id <> ${me}
    `) as { user_id: string }[]
    for (const o of other) await assertNotHidden(me, o.user_id)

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
    await notifyMessage(me, threadId, text)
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
    const kind = kindOf(req)
    const body = readBody(req)
    if (kind === 'push') {
      const token = str(body, 'token', { max: 200, required: true })!
      await sql()`delete from push_tokens where token = ${token} and user_id = ${me}`
      return { ok: true }
    }
    if (kind !== 'group') throw badRequest('DELETE expects kind=group or push.')
    // one verb for both ways out of a group: with a userId it's the admin
    // removing someone, without one it's you leaving
    const userId = uuid(body, 'userId')
    if (userId && userId !== me) await removeFromGroupThread(threadArg(body), me, userId)
    else await leaveGroupThread(threadArg(body), me)
    return loadTeamState(me)
  },
})

/**
 * File a report, for a person to read. Stored first, so a report is never
 * lost to email trouble, then mailed to REPORTS_TO when that's set.
 *
 * Filed from a chat, it carries the last messages of that thread as
 * evidence, copied: the reported person can delete their account, and with it
 * every message they sent.
 */
async function report(me: string, body: Record<string, unknown>) {
  const db = sql()
  const userId = uuid(body, 'userId', { required: true })!
  if (userId === me) throw badRequest('You can’t report yourself.')
  const reason = str(body, 'reason', { max: 20, required: true })!
  if (!REASONS.includes(reason as (typeof REASONS)[number])) {
    throw badRequest(`reason must be one of: ${REASONS.join(', ')}.`)
  }
  const details = str(body, 'details', { max: 1000 })
  const threadId = str(body, 'threadId', { max: 120 })

  const [recent, named] = (await Promise.all([
    db`select count(*)::int as n from reports where reporter_id = ${me} and created_at > now() - interval '1 day'`,
    db`select name, email from users where id = ${userId}`,
  ])) as [{ n: number }[], { name: string; email: string }[]]
  if (recent[0].n >= REPORTS_PER_DAY) throw new ApiError(429, 'You’ve sent a lot of reports today. Try again tomorrow.')
  const target = named[0]
  if (!target) throw badRequest('That person isn’t on TeamUp any more.')

  let evidence: { from: string; text: string; at: string }[] = []
  if (threadId) {
    await assertThreadMember(threadId, me)
    const rows = (await db`
      select u.name, m.body, m.created_at from messages m join users u on u.id = m.from_id
       where m.thread_id = ${threadId}
       order by m.created_at desc limit 30
    `) as { name: string; body: string; created_at: string }[]
    evidence = rows.reverse().map((r) => ({ from: r.name, text: r.body, at: new Date(r.created_at).toISOString() }))
  }

  const id = `rp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
  await db`
    insert into reports (id, reporter_id, reported_id, reported_name, reason, details, thread_id, evidence)
    values (${id}, ${me}, ${userId}, ${target.name}, ${reason}, ${details ?? null}, ${threadId ?? null},
            ${JSON.stringify(evidence)})
  `
  if (bool(body, 'block')) await block(me, userId)

  const to = process.env.REPORTS_TO
  if (to) {
    const lines = evidence.map((e) => `  [${e.at.slice(0, 16)}] ${e.from}: ${e.text}`)
    await send({
      to,
      subject: `TeamUp report: ${target.name} (${reason})`,
      text: [
        `Report ${id}`,
        `Reported: ${target.name} <${target.email}> (${userId})`,
        `Reason: ${reason}`,
        details ? `Details: ${details}` : '',
        evidence.length ? `\nRecent messages:\n${lines.join('\n')}` : '',
        `\nList open reports: npm run reports`,
      ].filter(Boolean).join('\n'),
    }).catch((err: unknown) => console.error(`[report] ${id} stored, email failed:`, err))
  } else {
    console.warn(`[report] ${id} stored; REPORTS_TO is not set, so nobody was emailed`)
  }
  return { reportId: id, ...(await loadTeamState(me)) }
}

/**
 * Tell everyone else in the thread. A group stacks under its name; a 1:1
 * under the sender. Anyone on the other side of a block with the sender is
 * left out: in a shared group the blocker doesn't see their messages, so
 * they mustn't be buzzed about them either.
 */
async function notifyMessage(me: string, threadId: string, text: string) {
  // every message lands here: don't spend two queries on a push nobody sends
  if (!pushConfigured()) return
  const rows = (await sql()`
    select t.kind, t.name, tm.user_id from threads t join thread_members tm on tm.thread_id = t.id
     where t.id = ${threadId} and tm.user_id <> ${me}
  `) as { kind: string; name: string | null; user_id: string }[]
  if (!rows.length) return
  const [hidden, name] = await Promise.all([hiddenFrom(me), nameOf(me)])
  const to = rows.map((r) => r.user_id).filter((id) => !hidden.has(id))
  const group = rows[0].kind === 'group'
  await push(to, {
    title: group ? (rows[0].name ?? 'Group chat') : name,
    body: group ? `${firstName(name)}: ${text}` : text,
    link: { kind: 'chat', threadId },
    group: threadId,
  })
}
