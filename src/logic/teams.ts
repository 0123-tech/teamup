import type { Interest, JoinRequest, Match, Team, TeamMember } from '../types'
import { domainFor } from '../data/domains'

/**
 * Pure team/match logic, kept out of the reducer so it can be tested without
 * React. Everything here is a function of the stored arrays — nothing derives
 * state by mutation. See docs/team-model.md for the rules these encode.
 */

/** Requests allowed before a cooldown, and one final try after it. */
export const REQUEST_LIMIT = 3
export const COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000

export interface Spot {
  index: number
  roleLabel: string
  member: TeamMember | null
}

/**
 * The non-owner seats, in order. The owner always holds one seat, so a team
 * of 4 has 3 spots. Labels come from the team's own `roles`, falling back to
 * its domain's position names.
 */
export function spotsOf(team: Team, members: TeamMember[]): Spot[] {
  const domain = domainFor(team.type)
  const roster = members.filter((m) => m.teamId === team.id && m.userId !== team.ownerId)
  return Array.from({ length: Math.max(0, team.size - 1) }, (_, index) => {
    const roleLabel = team.roles[index] ?? domain.positions[index]?.role ?? 'Open role'
    return { index, roleLabel, member: roster[index] ?? null }
  })
}

export const confirmedMembers = (teamId: string, members: TeamMember[]) =>
  members.filter((m) => m.teamId === teamId && m.status === 'confirmed')

/** seats taken by anyone, pending included — the owner counts as one */
export const filledCount = (team: Team, members: TeamMember[]) =>
  1 + members.filter((m) => m.teamId === team.id && m.userId !== team.ownerId).length

export const hasOpenSpot = (team: Team, members: TeamMember[]) =>
  filledCount(team, members) < team.size

/**
 * Teams a person can see and ask to join.
 *
 * LISTED IS NOT THE SAME AS OPEN. A team shows up only when it is public
 * *and* has a seat free — a full team silently reading as private is exactly
 * the bug that comes from conflating the two. The viewer's own teams and any
 * team they're already on are excluded, since "join" is meaningless there.
 */
export function availableTeams(
  teams: Team[],
  members: TeamMember[],
  viewerId: string,
  scope: { eventId?: string; classCode?: string } = {},
): Team[] {
  return teams.filter((t) => {
    if (t.visibility !== 'open') return false
    if (t.ownerId === viewerId) return false
    if (members.some((m) => m.teamId === t.id && m.userId === viewerId)) return false
    if (!hasOpenSpot(t, members)) return false
    if (scope.eventId && t.eventId !== scope.eventId) return false
    if (scope.classCode && t.classCode !== scope.classCode) return false
    return true
  })
}

/** every team the viewer owns or is on */
export const myTeams = (teams: Team[], members: TeamMember[], viewerId: string): Team[] =>
  teams.filter(
    (t) => t.ownerId === viewerId || members.some((m) => m.teamId === t.id && m.userId === viewerId),
  )

// ----------------------------------------------------------- one per event

/**
 * One team per EVENT, owned or joined. You cannot be on two teams at the same
 * hackathon in any capacity — it makes "whose team is this" unanswerable, and
 * most organisers forbid competing twice. The limit is per-event, never
 * global: a class project, a hackathon team and a film crew at once is fine.
 */
export function teamAtSameEvent(
  teams: Team[],
  members: TeamMember[],
  viewerId: string,
  eventId: string | undefined,
  exceptTeamId?: string,
): Team | undefined {
  if (!eventId) return undefined
  return myTeams(teams, members, viewerId).find(
    (t) => t.eventId === eventId && t.id !== exceptTeamId,
  )
}

export interface EventConflict {
  team: Team
  /** true when leaving would destroy the team rather than just vacate a seat */
  wouldDisband: boolean
}

/**
 * What joining `eventId` would cost, or undefined when it costs nothing.
 *
 * The distinction matters to the warning copy: "you'll be leaving Zot n Go"
 * and "Zot n Go will cease to exist" are very different things to confirm,
 * and the second is what happens when its only member walks away.
 */
export function conflictForEvent(
  teams: Team[],
  members: TeamMember[],
  viewerId: string,
  eventId: string | undefined,
  exceptTeamId?: string,
): EventConflict | undefined {
  const team = teamAtSameEvent(teams, members, viewerId, eventId, exceptTeamId)
  if (!team) return undefined
  const owns = team.ownerId === viewerId
  const others = members.filter((m) => m.teamId === team.id && m.userId !== viewerId)
  return { team, wouldDisband: owns && others.length === 0 }
}

// -------------------------------------------------------------- throttling

export interface RequestGate {
  allowed: boolean
  reason?: string
  attemptsUsed: number
}

/**
 * Whether this person may request this team right now.
 *
 * Applies to REQUESTS ONLY. An owner can always invite someone who has run
 * out — without that escape hatch, three unlucky declines would permanently
 * stop a team recruiting a person it later wants, and a decline often means
 * "we're full this week", not "not you".
 */
export function canRequest(
  requests: JoinRequest[],
  teamId: string,
  userId: string,
  now = Date.now(),
): RequestGate {
  const mine = requests.filter(
    (r) => r.teamId === teamId && r.userId === userId && r.direction === 'request',
  )
  const attemptsUsed = mine.reduce((max, r) => Math.max(max, r.attempts), 0)

  if (mine.some((r) => r.exhausted)) {
    return { allowed: false, reason: 'You’ve used all your requests for this team.', attemptsUsed }
  }
  if (mine.some((r) => r.status === 'pending')) {
    return { allowed: false, reason: 'You already have a request waiting.', attemptsUsed }
  }
  const blockedUntil = mine.reduce((max, r) => Math.max(max, r.blockedUntil ?? 0), 0)
  if (blockedUntil > now) {
    const days = Math.ceil((blockedUntil - now) / 86_400_000)
    return {
      allowed: false,
      reason: `You can ask again in ${days} day${days === 1 ? '' : 's'}.`,
      attemptsUsed,
    }
  }
  return { allowed: true, attemptsUsed }
}

/**
 * Applies a decline: counts the attempt and starts a cooldown at the limit,
 * or exhausts the pair once the post-cooldown attempt is also declined.
 */
export function afterDecline(request: JoinRequest, now = Date.now()): JoinRequest {
  const attempts = request.attempts
  if (request.direction === 'invite') return { ...request, status: 'declined' }
  if (attempts >= REQUEST_LIMIT + 1) {
    return { ...request, status: 'declined', exhausted: true }
  }
  if (attempts >= REQUEST_LIMIT) {
    return { ...request, status: 'declined', blockedUntil: now + COOLDOWN_MS }
  }
  return { ...request, status: 'declined' }
}

// ------------------------------------------------------------------ matches

/**
 * Mutual `yes` only. One-sided interest is not a match — it's a signal that
 * floats someone to the top of the grid, nothing more.
 */
export function deriveMatchesFrom(interests: Interest[], viewerId: string): Match[] {
  const mine = new Set(
    interests.filter((i) => i.fromId === viewerId && i.choice === 'yes').map((i) => i.toId),
  )
  return interests
    .filter((i) => i.toId === viewerId && i.choice === 'yes' && mine.has(i.fromId))
    .map((i) => ({ id: `m_${i.fromId}`, userId: i.fromId }))
}

/** people who said yes to the viewer and are waiting on an answer */
export const interestedIn = (interests: Interest[], viewerId: string): string[] => [
  ...new Set(
    interests.filter((i) => i.toId === viewerId && i.choice === 'yes').map((i) => i.fromId),
  ),
]
