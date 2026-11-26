import { groupAdmin, matchThreadId } from '../../src/logic/team-rules.js'
import { hiddenFrom } from './blocks.js'
import { sql } from './db.js'
import { ApiError, badRequest } from './http.js'
import { logNotice } from './notices.js'
import { firstName, nameOf, push } from './push.js'

/**
 * Chat threads, and who is allowed in them.
 *
 * A thread is a row with a membership list, which is the only thing standing
 * between a signed-in student and every message in the database. Before this,
 * `GET /api/state` returned the whole `messages` table to anyone with a
 * session and `POST ?kind=message` accepted any thread id at all — both of
 * which were invisible while the only conversations were with sample people.
 *
 * Two kinds:
 *   match  two people, created the moment their `yes` becomes mutual. Its id
 *          is derived from both user ids (matchThreadId) so either side can
 *          name it without a lookup.
 *   group  a named thread someone creates. You can only add people you are
 *          already connected to — see connectionsOf().
 */

export interface Thread {
  id: string
  kind: 'match' | 'group'
  name?: string
  imageHue?: number
  createdBy?: string
  memberIds: string[]
}

interface ThreadRow {
  id: string
  kind: string
  name: string | null
  image_hue: number | null
  created_by: string | null
}

/** every thread the user belongs to, with its roster */
export async function threadsFor(userId: string): Promise<Thread[]> {
  const db = sql()
  const [threadRows, memberRows] = await Promise.all([
    db`
      select t.id, t.kind, t.name, t.image_hue, t.created_by
        from threads t
        join thread_members tm on tm.thread_id = t.id and tm.user_id = ${userId}
       order by t.created_at
    `,
    // join order matters: groupAdmin() falls back to the longest-standing member
    db`
      select thread_id, user_id from thread_members
       where thread_id in (select thread_id from thread_members where user_id = ${userId})
       order by joined_at, user_id
    `,
  ])

  const byThread = new Map<string, string[]>()
  for (const m of memberRows as { thread_id: string; user_id: string }[]) {
    const list = byThread.get(m.thread_id) ?? []
    list.push(m.user_id)
    byThread.set(m.thread_id, list)
  }

  return (threadRows as ThreadRow[]).map((t) => ({
    id: t.id,
    kind: t.kind as Thread['kind'],
    name: t.name ?? undefined,
    imageHue: t.image_hue ?? undefined,
    createdBy: t.created_by ?? undefined,
    memberIds: byThread.get(t.id) ?? [],
  }))
}

/**
 * The thread for a mutual match, created if it isn't there yet.
 *
 * Called whenever a `yes` lands, since either side's swipe can be the one
 * that completes the pair. Idempotent: re-running on an existing match is a
 * no-op, which matters because clearing and re-expressing interest must not
 * lose the conversation.
 */
export async function ensureMatchThread(a: string, b: string): Promise<string> {
  const id = matchThreadId(a, b)
  const db = sql()
  await db.transaction([
    db`
      insert into threads (id, kind) values (${id}, 'match')
      on conflict (id) do nothing
    `,
    db`
      insert into thread_members (thread_id, user_id) values (${id}, ${a})
      on conflict do nothing
    `,
    db`
      insert into thread_members (thread_id, user_id) values (${id}, ${b})
      on conflict do nothing
    `,
  ])
  return id
}

/**
 * People this user may add to a group chat: anyone they have matched with, or
 * anyone they share a team with.
 *
 * Without this, the group picker was "every account on campus" — you could
 * put a stranger in a thread and message them, which the match handshake
 * exists specifically to prevent. The sheet that lists them says "added by
 * your invitation only"; this is what makes that true.
 */
export async function connectionsOf(userId: string): Promise<Set<string>> {
  const db = sql()
  const [matched, teammates] = await Promise.all([
    db`
      select i.to_id as id from interests i
        join interests back on back.from_id = i.to_id and back.to_id = i.from_id
       where i.from_id = ${userId} and i.choice = 'yes' and back.choice = 'yes'
    `,
    db`
      with mine as (
        select id from teams where owner_id = ${userId}
        union
        select team_id from team_members where user_id = ${userId}
      )
      select owner_id as id from teams where id in (select id from mine)
      union
      select user_id as id from team_members where team_id in (select id from mine)
    `,
  ])
  // a block in either direction ends the connection for group-adding, even
  // with a team still shared
  const hidden = await hiddenFrom(userId)
  const ids = new Set<string>()
  for (const row of [...(matched as { id: string }[]), ...(teammates as { id: string }[])]) {
    if (row.id !== userId && !hidden.has(row.id)) ids.add(row.id)
  }
  return ids
}

export async function isThreadMember(threadId: string, userId: string): Promise<boolean> {
  const rows = (await sql()`
    select 1 from thread_members where thread_id = ${threadId} and user_id = ${userId}
  `) as unknown[]
  return rows.length > 0
}

/** 403 rather than 404: whether a thread exists is not this caller's business */
export async function assertThreadMember(threadId: string, userId: string): Promise<void> {
  if (!(await isThreadMember(threadId, userId))) {
    throw new ApiError(403, 'That conversation isn’t yours.')
  }
}

export async function createGroupThread(
  creatorId: string,
  name: string,
  imageHue: number,
  memberIds: string[],
): Promise<string> {
  const allowed = await connectionsOf(creatorId)
  const invited = [...new Set(memberIds)].filter((id) => id !== creatorId)
  if (invited.length === 0) throw badRequest('Add at least one person to the group.')
  const stranger = invited.find((id) => !allowed.has(id))
  if (stranger) {
    throw badRequest('You can only add people you’ve matched with or share a team with.')
  }

  const id = `g_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
  const db = sql()
  await db.transaction([
    db`
      insert into threads (id, kind, name, image_hue, created_by)
      values (${id}, 'group', ${name}, ${imageHue}, ${creatorId})
    `,
    ...[creatorId, ...invited].map(
      (userId) => db`
        insert into thread_members (thread_id, user_id) values (${id}, ${userId})
        on conflict do nothing
      `,
    ),
    // a group appearing in your chats unannounced reads like a mistake
    logNotice(db, { kind: 'group-added', label: name, actorId: creatorId, threadId: id, recipients: invited }),
  ])
  await pushAdded(creatorId, invited, name, id)
  return id
}

/** anyone already in the group may add, and only their own connections */
export async function addToGroupThread(
  threadId: string,
  userId: string,
  memberIds: string[],
): Promise<void> {
  await assertThreadMember(threadId, userId)
  const allowed = await connectionsOf(userId)
  const invited = [...new Set(memberIds)].filter((id) => id !== userId)
  if (invited.some((id) => !allowed.has(id))) {
    throw badRequest('You can only add people you’ve matched with or share a team with.')
  }
  if (invited.length === 0) return
  const db = sql()
  const [threadRows, memberRows] = await Promise.all([
    db`select name from threads where id = ${threadId}`,
    db`select user_id::text as id from thread_members where thread_id = ${threadId}`,
  ])
  const already = new Set((memberRows as { id: string }[]).map((m) => m.id))
  const name = (threadRows as { name: string | null }[])[0]?.name ?? 'a group chat'
  await db.transaction([
    ...invited.map(
      (member) => db`
        insert into thread_members (thread_id, user_id) values (${threadId}, ${member})
        on conflict do nothing
      `,
    ),
    // only the people who weren't in it already
    logNotice(db, {
      kind: 'group-added',
      label: name,
      actorId: userId,
      threadId,
      recipients: invited.filter((id) => !already.has(id)),
    }),
  ])
  await pushAdded(userId, invited.filter((id) => !already.has(id)), name, threadId)
}

async function pushAdded(actorId: string, to: string[], name: string, threadId: string) {
  await push(to, {
    title: name,
    body: `${firstName(await nameOf(actorId))} added you to the group.`,
    link: { kind: 'chat', threadId },
    group: threadId,
  })
}

/**
 * Removing someone from a group: the admin only (groupAdmin), and never
 * yourself, which is leaving. Below two members the thread is deleted by
 * threads_prune_trg, the same as when the second-to-last person leaves.
 */
export async function removeFromGroupThread(threadId: string, actorId: string, memberId: string): Promise<void> {
  await assertThreadMember(threadId, actorId)
  if (memberId === actorId) throw badRequest('To take yourself out, leave the group.')
  const db = sql()
  const [threadRows, memberRows] = await Promise.all([
    db`select kind, created_by, name from threads where id = ${threadId}`,
    db`select user_id from thread_members where thread_id = ${threadId} order by joined_at, user_id`,
  ])
  const thread = (threadRows as { kind: string; created_by: string | null; name: string | null }[])[0]
  if (thread?.kind !== 'group') throw badRequest('Only group chats have members to remove.')
  const members = (memberRows as { user_id: string }[]).map((m) => m.user_id)
  if (groupAdmin(thread.created_by ?? undefined, members) !== actorId) {
    throw new ApiError(403, 'Only the person who made this group can remove people.')
  }
  if (!members.includes(memberId)) throw badRequest('They aren’t in this group.')
  await db.transaction([
    // thread lock first, for the same deadlock as leaveGroupThread
    db`select id from threads where id = ${threadId} for update`,
    db`delete from thread_members where thread_id = ${threadId} and user_id = ${memberId}`,
    logNotice(db, {
      kind: 'group-removed',
      label: thread.name ?? 'a group chat',
      actorId,
      subjectId: memberId,
      threadId,
      recipients: [memberId],
    }),
  ])
}

/**
 * Leaving a group. The last person out takes the thread with them — a group
 * nobody is in can never be reopened, and its messages would otherwise sit
 * there unreachable forever.
 */
export async function leaveGroupThread(threadId: string, userId: string): Promise<void> {
  const db = sql()
  const kind = (await db`select kind from threads where id = ${threadId}`) as { kind: string }[]
  // Already gone: the other last member left at the same moment and took the
  // group with them. You're out either way, so that's a success, not an error.
  if (kind.length === 0) return
  await assertThreadMember(threadId, userId)
  // a match thread is not leavable: the conversation belongs to the match, and
  // ending one is "clear your interest", not "walk out of the room"
  if (kind[0]?.kind !== 'group') throw badRequest('That conversation can’t be left.')
  // Lock the thread FIRST. threads_prune_trg deletes a group that drops below
  // two members, so two people leaving together each saw the other still
  // there, each tried to delete the thread (and cascade into the other's
  // locked row), and Postgres killed one as a deadlock: a 500 on about one
  // simultaneous leave in ten (check:crowd). Taking the thread lock before
  // the member row makes them queue; the second finds nothing left to do.
  await db.transaction([
    db`select id from threads where id = ${threadId} for update`,
    db`delete from thread_members where thread_id = ${threadId} and user_id = ${userId}`,
  ])
  const left = (await db`
    select 1 from thread_members where thread_id = ${threadId} limit 1
  `) as unknown[]
  if (left.length === 0) {
    // cascades to messages
    await db`delete from threads where id = ${threadId} and kind = 'group'`
  }
}
