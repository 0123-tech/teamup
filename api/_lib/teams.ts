import type { Interest, JoinRequest, Team, TeamMember } from '../../src/types.js'
import {
  afterDecline,
  canRequest,
  conflictForEvent,
  hasOpenSpot,
} from '../../src/logic/team-rules.js'
import { sql } from './db.js'
import { ApiError, badRequest, notFound } from './http.js'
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
  const [teamRows, roleRows, memberRows, requestRows, interestRows, savedRows, messageRows, threads] =
    await Promise.all([
      db`
        select t.* from teams t
        where t.owner_id = ${userId}
           or t.visibility = 'open'
           or exists (select 1 from team_members m where m.team_id = t.id and m.user_id = ${userId})
           -- a private court you've been invited to: you can't answer an
           -- invite to a team you aren't allowed to see
           or exists (
             select 1 from join_requests r
              where r.team_id = t.id and r.user_id = ${userId}
                and r.direction = 'invite' and r.status = 'pending'
           )
      `,
      db`select team_id, idx, role_label from team_roles order by team_id, idx`,
      db`select team_id, user_id, role_label, status from team_members`,
      db`
        select * from join_requests
        where user_id = ${userId}
           or team_id in (select id from teams where owner_id = ${userId})
      `,
      db`select from_id, to_id, choice from interests where from_id = ${userId} or to_id = ${userId}`,
      db`select saved_user_id from saved_people where user_id = ${userId}`,
      db`
        select id, thread_id, from_id, body, created_at, team_id from messages
         where thread_id in (select thread_id from thread_members where user_id = ${userId})
         order by created_at
      `,
      threadsFor(userId),
    ])

  const roles = new Map<string, string[]>()
  for (const r of roleRows as { team_id: string; role_label: string }[]) {
    const list = roles.get(r.team_id) ?? []
    list.push(r.role_label)
    roles.set(r.team_id, list)
  }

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
  }

  const teams: Team[] = (teamRows as TeamRow[]).map((t) => ({
    id: t.id,
    ownerId: t.owner_id,
    name: t.name,
    type: t.type as Team['type'],
    size: t.size,
    roles: roles.get(t.id) ?? [],
    visibility: t.visibility as Team['visibility'],
    eventId: t.event_id ?? undefined,
    classCode: t.class_code ?? undefined,
    deadline: t.deadline ?? undefined,
    blurb: t.blurb ?? undefined,
    ownerRole: t.owner_role ?? undefined,
  }))

  const visible = new Set(teams.map((t) => t.id))

  return {
    teams,
    members: (memberRows as { team_id: string; user_id: string; role_label: string; status: string }[])
      .filter((m) => visible.has(m.team_id))
      .map((m) => ({
        teamId: m.team_id,
        userId: m.user_id,
        roleLabel: m.role_label,
        status: m.status as TeamMember['status'],
      })),
    requests: (requestRows as Record<string, unknown>[]).map(toRequest),
    interests: (interestRows as { from_id: string; to_id: string; choice: string }[]).map((i) => ({
      fromId: i.from_id,
      toId: i.to_id,
      choice: i.choice as Interest['choice'],
    })),
    saved: (savedRows as { saved_user_id: string }[]).map((s) => s.saved_user_id),
    threads,
    messages: (messageRows as {
      id: string
      thread_id: string
      from_id: string
      body: string
      created_at: string
      team_id: string | null
    }[]).map((m) => ({
      id: m.id,
      matchId: m.thread_id,
      fromId: m.from_id,
      text: m.body,
      ts: new Date(m.created_at).getTime(),
      ...(m.team_id ? { teamId: m.team_id } : {}),
    })),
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
export async function assertNoEventConflict(
  userId: string,
  eventId: string | undefined,
  exceptTeamId?: string,
): Promise<void> {
  if (!eventId) return
  const { teams, members } = await myWorld(userId)
  const conflict = conflictForEvent(teams, members, userId, eventId, exceptTeamId)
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
