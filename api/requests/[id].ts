import { hasOpenSpot } from '../../src/logic/team-rules.ts'
import { sql } from '../_lib/db.js'
import { ApiError, badRequest, bool, readBody, route } from '../_lib/http.js'
import { requireUserId } from '../_lib/session.js'
import {
  applyDecline,
  assertNoEventConflict,
  getRequest,
  getTeam,
  loadTeamState,
  membersOf,
} from '../_lib/teams.js'

/**
 * PATCH /api/requests/:id — accept or decline.
 *
 * WHO may answer is the crux of the handshake, and it is the opposite side
 * each way round:
 *   a `request` (they asked to join)  → only the team OWNER answers
 *   an `invite` (owner asked them)    → only the INVITEE answers
 * Accepting is the only thing in the API that seats a member, and it writes
 * the row as 'confirmed' because by then both sides have agreed.
 */
export default route({
  PATCH: async (req) => {
    const me = await requireUserId(req)
    const id = req.query.id
    if (typeof id !== 'string' || !id) throw badRequest('Missing request id.')

    const request = await getRequest(id)
    if (request.status !== 'pending') throw badRequest('That request was already answered.')

    const team = await getTeam(request.teamId)
    const answerer = request.direction === 'request' ? team.ownerId : request.userId
    if (answerer !== me) {
      throw new ApiError(403, 'That request isn’t yours to answer.')
    }

    const accept = bool(readBody(req), 'accept') ?? false
    if (!accept) {
      await applyDecline(request)
      return loadTeamState(me)
    }

    const roster = await membersOf(request.teamId)
    if (!hasOpenSpot(team, roster)) throw badRequest('The team filled up in the meantime.')
    // one team per event still applies at the moment of joining, not just
    // when asking: the joiner may have joined something else since
    await assertNoEventConflict(request.userId, team.eventId, team.id)

    const db = sql()
    await db`update join_requests set status = 'accepted' where id = ${id}`
    await db`
      insert into team_members (team_id, user_id, role_label, status)
      values (${request.teamId}, ${request.userId}, ${request.roleLabel}, 'confirmed')
      on conflict (team_id, user_id)
        do update set status = 'confirmed', role_label = excluded.role_label
    `
    return loadTeamState(me)
  },
})
