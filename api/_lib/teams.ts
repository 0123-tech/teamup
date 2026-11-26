import type { Interest, JoinRequest, LoggedNotice, Team, TeamMember } from '../../src/types.js'
import {
  afterDecline,
  canRequest,
  conflictForEvent,
  hasOpenSpot,
} from '../../src/logic/team-rules.js'
import { sql } from './db.js'
import { ApiError, badRequest, notFound } from './http.js'
import { noticesFor } from './notices.js'
import { threadsFor, type Thread } from './threads.js'

/**
 * Team persistence and RULE ENFORCEMENT.
 *
 * The rules are imported from src/logic/team-rules.ts — the same module the
 * client uses. That's deliberate: the client's copy exists for instant
 * feedback, but a rule only actually holds if the server applies it, since
 * anyone can POST whatever they like. One implementation, enforced here.
 */

export interface TeamState {
  teams: Team[]
  members: TeamMember[]
  requests: JoinRequest[]
  interests: Interest[]
  saved: string[]
  /** chat threads this user belongs to, with their rosters */
  threads: Thread[]
  messages: { id: string; matchId: string; fromId: string; text: string; ts: number; teamId?: string }[]
  /** ms the user last read each thread, keyed by thread id */
  readAt: Record<string, number>
  /** ms the user last opened the notification bell */
  noticesSeenAt: number
  /** bell notices for things that left no row behind (notice_log) */
  logged: LoggedNotice[]
  /** people THIS user has blocked, for Settings' unblock list */
  blocked: string[]
}

/**
 * Everything the signed-in user needs, in one round trip. The client hydrates
 * from this on boot; six separate GETs would be six cold starts.
 *
 * Scope: teams they own or are on, PLUS every open team (so browse and event
 * pages work), and only their own interests, saved list and threads.
 *
 * MESSAGES ARE SCOPED BY THREAD MEMBERSHIP. They used to be `select * from
 * messages order by created_at` — every message in the database, handed to
 * anyone with a session. It read as harmless because the only threads were
 * with sample people whose replies the client made up locally.
 */
export async function loadTeamState(userId: string): Promise<TeamState> {
  const db = sql()
  const [
    teamRows,
    requestRows,
    interestRows,
    savedRows,
    messageRows,
    threads,
    readRows,
    seenRows,
    logged,
    blockRows,
  ] = await Promise.all([
      // Roles and roster ride along per team, so only VISIBLE teams' rows are
      // read. They were two separate selects over the whole of team_roles
      // and team_members, filtered in JavaScript afterwards: 10,000 private
      // courts nobody could see cost 30,000 rows on every load (QA audit).
      db`
        select t.*,
               coalesce((select json_agg(r.role_label order by r.idx)
                           from team_roles r where r.team_id = t.id), '[]') as role_list,
               coalesce((select json_agg(json_build_object(
                                  'user_id', m.user_id, 'role_label', m.role_label,
                                  'status', m.status, 'joined_at', m.joined_at))
                           from team_members m where m.team_id = t.id), '[]') as member_list
          from teams t
        where t.owner_id = ${userId}
           -- open to browse, within your own cohort (api/_lib/review.ts)
           or (t.visibility = 'open' and exists (
                 select 1 from users o where o.id = t.owner_id
                    and o.cohort = (select cohort from users where id = ${userId})))
           or exists (select 1 from team_members m where m.team_id = t.id and m.user_id = ${userId})
           -- a private court you've been invited to: you can't answer an
           -- invite to a team you aren't allowed to see
           or exists (
             select 1 from join_requests r
              where r.team_id = t.id and r.user_id = ${userId}
                and r.direction = 'invite' and r.status = 'pending'
           )
      `,
      db`
        select * from join_requests
        where user_id = ${userId}
           or team_id in (select id from teams where owner_id = ${userId})
      `,
      // Your own swipes, and only the YES swipes aimed at you. 'later' is a
      // private demote: it used to ride along in the other person's state,
      // where nothing showed it but anyone could read it (QA audit H6).
      db`
        select from_id, to_id, choice, created_at from interests
         where from_id = ${userId} or (to_id = ${userId} and choice = 'yes')
      `,
      db`select saved_user_id from saved_people where user_id = ${userId}`,
      db`
        select id, thread_id, from_id, body, created_at, team_id from messages
         where thread_id in (select thread_id from thread_members where user_id = ${userId})
         order by created_at
      `,
      threadsFor(userId),
      db`select thread_id, read_at from thread_reads where user_id = ${userId}`,
      db`select notices_seen_at from users where id = ${userId}`,
      noticesFor(userId),
      db`
        select blocker_id, blocked_id from blocks
         where blocker_id = ${userId} or blocked_id = ${userId}
      `,
    ])

  // A block hides the pair from each other in both directions (blocks.ts).
  // Filtered here, at the one place every screen's data comes from, rather
  // than per screen: a screen that forgot would show the person again.
  const blocks = blockRows as { blocker_id: string; blocked_id: string }[]
  const blocked = blocks.filter((b) => b.blocker_id === userId).map((b) => b.blocked_id)
  const hidden = new Set(blocks.map((b) => (b.blocker_id === userId ? b.blocked_id : b.blocker_id)))
  const mine = new Set(blocked)
  // a 1:1 thread goes for both sides; a shared group stays, minus what the
  // people I blocked say in it
  const visibleThreads = threads.filter(
    (t) => t.kind !== 'match' || !t.memberIds.some((id) => id !== userId && hidden.has(id)),
  )
  const threadIds = new Set(visibleThreads.map((t) => t.id))

  interface TeamRow {
    id: string
    owner_id: string
    name: string
    type: string
    size: number
    visibility: string
    event_id: string | null
    class_code: string | null
    deadline: string | null
    blurb: string | null
    owner_role: string | null
    role_list: string[]
    member_list: { user_id: string; role_label: string; status: string; joined_at: string }[]
  }

  // An open team run by someone on the other side of a block isn't offered
  // to browse. One you're already on (or invited to) stays: leaving it is a
  // separate, deliberate step.
  const shownRows = (teamRows as TeamRow[]).filter(
    (t) =>
      !hidden.has(t.owner_id) ||
      t.member_list.some((m) => m.user_id === userId) ||
      (requestRows as { team_id: string; user_id: string }[]).some(
        (r) => r.team_id === t.id && r.user_id === userId,
      ),
  )
  const teams: Team[] = shownRows.map((t) => ({
    id: t.id,
    ownerId: t.owner_id,
    name: t.name,
    type: t.type as Team['type'],
    size: t.size,
    roles: t.role_list,
    visibility: t.visibility as Team['visibility'],
    eventId: t.event_id ?? undefined,
    classCode: t.class_code ?? undefined,
    deadline: t.deadline ?? undefined,
    blurb: t.blurb ?? undefined,
    ownerRole: t.owner_role ?? undefined,
  }))

  return {
    teams,
    members: shownRows.flatMap((t) =>
      t.member_list.map((m) => ({
        teamId: t.id,
        userId: m.user_id,
        roleLabel: m.role_label,
        status: m.status as TeamMember['status'],
        joinedAt: new Date(m.joined_at).getTime(),
      })),
    ),
    requests: (requestRows as Record<string, unknown>[]).map(toRequest),
    interests: (interestRows as { from_id: string; to_id: string; choice: string; created_at: string }[])
      .filter((i) => !hidden.has(i.from_id === userId ? i.to_id : i.from_id))
      .map(
      (i) => ({
        fromId: i.from_id,
        toId: i.to_id,
        choice: i.choice as Interest['choice'],
        ts: new Date(i.created_at).getTime(),
      }),
    ),
    saved: (savedRows as { saved_user_id: string }[]).map((s) => s.saved_user_id).filter((id) => !hidden.has(id)),
    threads: visibleThreads,
    messages: (messageRows as {
      id: string
      thread_id: string
      from_id: string
      body: string
      created_at: string
      team_id: string | null
    }[])
      .filter((m) => threadIds.has(m.thread_id) && !mine.has(m.from_id))
      .map((m) => ({
      id: m.id,
      matchId: m.thread_id,
      fromId: m.from_id,
      text: m.body,
      ts: new Date(m.created_at).getTime(),
      ...(m.team_id ? { teamId: m.team_id } : {}),
    })),
    readAt: Object.fromEntries(
      (readRows as { thread_id: string; read_at: string }[]).map((r) => [r.thread_id, new Date(r.read_at).getTime()]),
    ),
    noticesSeenAt: new Date((seenRows as { notices_seen_at: string }[])[0]?.notices_seen_at ?? 0).getTime(),
    logged,
    blocked,
  }
}

const toRequest = (r: Record<string, unknown>): JoinRequest => ({
  id: r.id as string,
  teamId: r.team_id as string,
  userId: r.user_id as string,
  roleLabel: r.role_label as string,
  direction: r.direction as JoinRequest['direction'],
  status: r.status as JoinRequest['status'],
  attempts: Number(r.attempts),
  blockedUntil: r.blocked_until ? new Date(r.blocked_until as string).getTime() : undefined,
  exhausted: (r.exhausted as boolean) || undefined,
  createdAt: r.created_at ? new Date(r.created_at as string).getTime() : undefined,
  answeredAt: r.answered_at ? new Date(r.answered_at as string).getTime() : undefined,
})

// --------------------------------------------------------------- lookups

export async function getTeam(teamId: string): Promise<Team> {
  const rows = (await sql()`select * from teams where id = ${teamId}`) as Record<string, unknown>[]
  const row = rows[0]
  if (!row) throw notFound('That team no longer exists.')
  const roleRows = (await sql()`
    select role_label from team_roles where team_id = ${teamId} order by idx
  `) as { role_label: string }[]
  return {
    id: row.id as string,
    ownerId: row.owner_id as string,
    name: row.name as string,
    type: row.type as Team['type'],
    size: Number(row.size),
    roles: roleRows.map((r) => r.role_label),
    visibility: row.visibility as Team['visibility'],
    eventId: (row.event_id as string) ?? undefined,
    classCode: (row.class_code as string) ?? undefined,
    deadline: (row.deadline as string) ?? undefined,
    blurb: (row.blurb as string) ?? undefined,
    ownerRole: (row.owner_role as string) ?? undefined,
  }
}

export const membersOf = async (teamId: string): Promise<TeamMember[]> =>
  (
    (await sql()`
      select team_id, user_id, role_label, status from team_members where team_id = ${teamId}
    `) as { team_id: string; user_id: string; role_label: string; status: string }[]
  ).map((m) => ({
    teamId: m.team_id,
    userId: m.user_id,
    roleLabel: m.role_label,
    status: m.status as TeamMember['status'],
  }))

export async function requireOwner(teamId: string, userId: string): Promise<Team> {
  const team = await getTeam(teamId)
  if (team.ownerId !== userId) throw new ApiError(403, 'Only the team owner can do that.')
  return team
}

/** every team + member row the one-per-event check needs for this user */
async function myWorld(userId: string) {
  const db = sql()
  const [teams, members] = await Promise.all([
    db`
      select * from teams
      where owner_id = ${userId}
         or exists (select 1 from team_members m where m.team_id = teams.id and m.user_id = ${userId})
    `,
    db`select team_id, user_id, role_label, status from team_members where user_id = ${userId}`,
  ])
  return {
    teams: (teams as Record<string, unknown>[]).map((t) => ({
      id: t.id as string,
      ownerId: t.owner_id as string,
      name: t.name as string,
      type: t.type as Team['type'],
      size: Number(t.size),
      roles: [],
      visibility: t.visibility as Team['visibility'],
      eventId: (t.event_id as string) ?? undefined,
    })) as Team[],
    members: (members as { team_id: string; user_id: string; role_label: string; status: string }[]).map(
      (m) => ({
        teamId: m.team_id,
        userId: m.user_id,
        roleLabel: m.role_label,
        status: m.status as TeamMember['status'],
      }),
    ),
  }
}

/**
 * One team per EVENT, owned or joined. Enforced here and not merely warned
 * about in the UI — the warning is a courtesy, this is the rule.
 */
/** the team this person is already on (or owns) for this event, if any */
export async function eventConflict(userId: string, eventId: string | undefined, exceptTeamId?: string) {
  if (!eventId) return undefined
  const { teams, members } = await myWorld(userId)
  return conflictForEvent(teams, members, userId, eventId, exceptTeamId)
}

export async function assertNoEventConflict(
  userId: string,
  eventId: string | undefined,
  exceptTeamId?: string,
): Promise<void> {
  const conflict = await eventConflict(userId, eventId, exceptTeamId)
  if (conflict) {
    throw badRequest(
      `You're already on "${conflict.team.name}" for this event. Leave it first` +
        (conflict.wouldDisband ? '. You are its only member, so it would be disbanded.' : '.'),
    )
  }
}

/** a team is joinable only when it is open AND actually has a seat free */
export async function assertJoinable(team: Team): Promise<void> {
  if (team.visibility !== 'open') {
    throw badRequest('That team is invite-only.')
  }
  if (!hasOpenSpot(team, await membersOf(team.id))) {
    throw badRequest('That team is full.')
  }
}

/** the request throttle, applied where it can't be bypassed */
export async function assertCanRequest(teamId: string, userId: string): Promise<number> {
  const rows = (await sql()`
    select * from join_requests where team_id = ${teamId} and user_id = ${userId}
  `) as Record<string, unknown>[]
  const gate = canRequest(rows.map(toRequest), teamId, userId)
  if (!gate.allowed) throw badRequest(gate.reason ?? 'You can’t request this team right now.')
  return gate.attemptsUsed
}

/** writes the decline, applying the cooldown/exhaustion rules */
export async function applyDecline(request: JoinRequest): Promise<void> {
  const next = afterDecline(request)
  await sql()`
    update join_requests set
      status = 'declined',
      answered_at = now(),
      blocked_until = ${next.blockedUntil ? new Date(next.blockedUntil).toISOString() : null},
      exhausted = ${next.exhausted ?? false}
    where id = ${request.id}
  `
}

export async function getRequest(id: string): Promise<JoinRequest> {
  const rows = (await sql()`select * from join_requests where id = ${id}`) as Record<
    string,
    unknown
  >[]
  if (!rows[0]) throw notFound('That request no longer exists.')
  return toRequest(rows[0])
}
