import { hasOpenSpot } from '../src/logic/team-rules.ts'
import { sql } from './_lib/db.js'
import { badRequest, readBody, route, str } from './_lib/http.js'
import { requireUserId } from './_lib/session.js'
import {
  assertCanRequest,
  assertJoinable,
  assertNoEventConflict,
  getTeam,
  loadTeamState,
  membersOf,
} from './_lib/teams.js'

/**
 * POST /api/requests — ask to join a team, or (as its owner) invite someone.
 *
 * Both directions need the other side to accept, which is what makes this a
 * handshake rather than an add. The throttle covers REQUESTS only: an owner
 * may always invite someone who has run out, or three unlucky declines would
 * permanently stop a team recruiting a person it later decides it wants.
 */
export default route({
  POST: async (req) => {
    const me = await requireUserId(req)
    const body = readBody(req)
    const teamId = str(body, 'teamId', { max: 80, required: true })!
    const roleLabel = str(body, 'roleLabel', { max: 40, required: true })!
    const invitee = str(body, 'userId', { max: 80 })

    const team = await getTeam(teamId)
    const db = sql()
    const id = `jr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`

    if (invitee && invitee !== me) {
      // ---- INVITE: the owner asks someone
      if (team.ownerId !== me) throw badRequest('Only the owner can invite to this team.')
      const roster = await membersOf(teamId)
      if (!hasOpenSpot(team, roster)) throw badRequest('Your team is full.')
      if (roster.some((m) => m.userId === invitee)) {
        throw badRequest('They’re already on this team.')
      }
      await db`
        insert into join_requests (id, team_id, user_id, role_label, direction, status, attempts)
        values (${id}, ${teamId}, ${invitee}, ${roleLabel}, 'invite', 'pending', 0)
      `
      return { id, ...(await loadTeamState(me)) }
    }

    // ---- REQUEST: I ask to join
    if (team.ownerId === me) throw badRequest('You already own this team.')
    await assertJoinable(team)
    await assertNoEventConflict(me, team.eventId)
    const attemptsUsed = await assertCanRequest(teamId, me)

    await db`
      insert into join_requests (id, team_id, user_id, role_label, direction, status, attempts)
      values (${id}, ${teamId}, ${me}, ${roleLabel}, 'request', 'pending', ${attemptsUsed + 1})
    `
    return { id, ...(await loadTeamState(me)) }
  },
})
