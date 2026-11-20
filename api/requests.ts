import { hasOpenSpot } from '../src/logic/team-rules.js'
import { sql } from './_lib/db.js'
import { ApiError, badRequest, bool, readBody, route, str } from './_lib/http.js'
import { requireUserId } from './_lib/session.js'
import { ensureMatchThread } from './_lib/threads.js'
import {
  applyDecline,
  assertCanRequest,
  assertJoinable,
  assertNoEventConflict,
  getRequest,
  getTeam,
  loadTeamState,
  membersOf,
} from './_lib/teams.js'

/**
 * POST  /api/requests        — ask to join a team, or (as owner) invite someone
 * PATCH /api/requests?id=... — accept or decline
 *
 * Both directions need the OTHER side to accept, which is what makes this a
 * handshake rather than an add. Accepting is the only thing in the whole API
 * that seats a member.
 *
 * The throttle covers REQUESTS only: an owner may always invite someone who
 * has run out, or three unlucky declines would permanently stop a team
 * recruiting a person it later decides it wants.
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
      // a second invite would post a second card into their chat
      const already = await db`
        select 1 from join_requests
         where team_id = ${teamId} and user_id = ${invitee}
           and direction = 'invite' and status = 'pending'
      `
      if ((already as unknown[]).length) throw badRequest('They already have an invite to this team.')
      // The invite also lands in your 1:1 conversation (started here if you
      // never matched) as a card that opens the court. Before this, nothing
      // showed the invitee their invite at all.
      const threadId = await ensureMatchThread(me, invitee)
      const msgId = `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
      await db.transaction([
        db`
          insert into join_requests (id, team_id, user_id, role_label, direction, status, attempts)
          values (${id}, ${teamId}, ${invitee}, ${roleLabel}, 'invite', 'pending', 0)
        `,
        db`
          insert into messages (id, thread_id, from_id, body, team_id)
          values (${msgId}, ${threadId}, ${me}, ${`Invited you to join ${team.name}`}, ${teamId})
        `,
      ])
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

    // One transaction: an accepted request with no roster row (or a seat with
    // no accepted request) is the mutual-accept rule half-applied, and the
    // Neon http driver sends separate statements as separate requests.
    const db = sql()
    await db.transaction([
      db`update join_requests set status = 'accepted' where id = ${id}`,
      db`
        insert into team_members (team_id, user_id, role_label, status)
        values (${request.teamId}, ${request.userId}, ${request.roleLabel}, 'confirmed')
        on conflict (team_id, user_id)
          do update set status = 'confirmed', role_label = excluded.role_label
      `,
    ])
    return loadTeamState(me)
  },
  /**
   * The owner takes back an invite that hasn't been answered.
   *
   * The row is DELETED, not marked declined: invites carry no attempt count
   * (the throttle is for requests only), so there is nothing to keep, and a
   * declined invite would read to the invitee as "you said no". Inviting the
   * same person again afterwards is an ordinary new invite.
   *
   * Requests are not withdrawn here. Those belong to the asker, and an owner
   * who doesn't want one declines it.
   */
  DELETE: async (req) => {
    const me = await requireUserId(req)
    const id = req.query.id
    if (typeof id !== 'string' || !id) throw badRequest('Missing request id.')

    const request = await getRequest(id)
    if (request.direction !== 'invite') throw badRequest('Only an invite can be withdrawn.')
    if (request.status !== 'pending') throw badRequest('They already answered that invite.')
    const team = await getTeam(request.teamId)
    if (team.ownerId !== me) throw new ApiError(403, 'Only the owner can withdraw an invite.')

    // `status = 'pending'` again in the delete itself: an accept landing
    // between the read above and this statement must win, not be erased
    await sql()`delete from join_requests where id = ${id} and status = 'pending'`
    return loadTeamState(me)
  },
})
