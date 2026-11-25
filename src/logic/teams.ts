import { domainFor } from '../data/domains.js'
import type { Team, TeamMember, TeamVisibility } from '../types.js'

/**
 * Rendering-side team helpers. The RULES live in team-rules.ts, which is
 * dependency-free so the API can import and enforce them; this file adds the
 * parts that need the DOMAINS table and therefore can't be shared.
 */
export * from './team-rules.js'

/**
 * The two kinds of court, in the words the screens use. One definition so the
 * creation flow and the edit sheet can't describe the same switch differently.
 */
export const VISIBILITY_OPTIONS: [TeamVisibility, string, string][] = [
  ['open', 'Public', 'Shows in Find. Anyone can ask to join.'],
  ['invite', 'Private', 'Hidden. Only people you invite can join.'],
]

export interface Spot {
  index: number
  roleLabel: string
  member: TeamMember | null
}

/**
 * The non-owner seats, in order. The owner always holds one seat, so a team
 * of 4 has 3 spots. Labels come from the team's own `roles`, falling back to
 * its domain's position names.
 *
 * A member sits in the seat whose label is THEIR role. This used to seat
 * people by roster order and only print the seat's label beside them, so
 * dragging someone to another position changed their role in the database
 * and then drew them right back where they started. Anyone whose role
 * matches no free seat takes the first empty one, in roster order.
 */
export function spotsOf(team: Team, members: TeamMember[]): Spot[] {
  const domain = domainFor(team.type)
  const roster = members.filter((m) => m.teamId === team.id && m.userId !== team.ownerId)
  const seats: Spot[] = Array.from({ length: Math.max(0, team.size - 1) }, (_, index) => ({
    index,
    roleLabel: team.roles[index] ?? domain.positions[index]?.role ?? 'Open role',
    member: null,
  }))
  const unplaced: TeamMember[] = []
  for (const m of roster) {
    const seat = seats.find((s) => !s.member && s.roleLabel === m.roleLabel)
    if (seat) seat.member = m
    else unplaced.push(m)
  }
  for (const m of unplaced) {
    const seat = seats.find((s) => !s.member)
    if (seat) seat.member = m
  }
  return seats
}
