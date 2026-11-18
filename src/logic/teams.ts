import { domainFor } from '../data/domains'
import type { Team, TeamMember, TeamVisibility } from '../types'

/**
 * Rendering-side team helpers. The RULES live in team-rules.ts, which is
 * dependency-free so the API can import and enforce them; this file adds the
 * parts that need the DOMAINS table and therefore can't be shared.
 */
export * from './team-rules'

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
 */
export function spotsOf(team: Team, members: TeamMember[]): Spot[] {
  const domain = domainFor(team.type)
  const roster = members.filter((m) => m.teamId === team.id && m.userId !== team.ownerId)
  return Array.from({ length: Math.max(0, team.size - 1) }, (_, index) => {
    const roleLabel = team.roles[index] ?? domain.positions[index]?.role ?? 'Open role'
    return { index, roleLabel, member: roster[index] ?? null }
  })
}

