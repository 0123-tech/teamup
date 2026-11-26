import { sql } from './_lib/db.js'
import { ApiError, badRequest, readBody, route, str } from './_lib/http.js'
import { logNotice } from './_lib/notices.js'
import { firstName, nameOf, push } from './_lib/push.js'
import { requireUserId } from './_lib/session.js'
import { getTeam, loadTeamState, membersOf, requireOwner } from './_lib/teams.js'
import { spotsOf } from '../src/logic/teams.js'

/**
 * PATCH  /api/members — reassign a role label (owner only)
 * DELETE /api/members — remove someone, or leave yourself
 * POST   /api/members — transfer ownership (owner only)
 *
 * `teamId` travels in the body rather than the path: a dynamic route segment
 * costs an extra Serverless Function, and the Hobby plan allows 12.
 *
 * Nothing here ADDS a member. Joining only ever happens through an accepted
 * request or invite (api/requests/[id].ts) — that is the handshake, and an
 * endpoint that could seat someone directly would bypass it.
 */
/** the team comes from the body here, not a path segment */
const teamId = (body: Record<string, unknown>) => {
  const id = body.teamId
  if (typeof id !== 'string' || !id) throw badRequest('Missing teamId.')
  return id
}

export default route({
  PATCH: async (req) => {
    const me = await requireUserId(req)
    const body = readBody(req)
    const id = teamId(body)
    await requireOwner(id, me)
    const userId = str(body, 'userId', { max: 80, required: true })!
    const roleLabel = str(body, 'roleLabel', { max: 40, required: true })!
    // A drag on the court swaps two people's roles as two PATCHes, so each
    // hears about their own new role. A no-op drop changes nothing and says
    // nothing.
    const db = sql()
    const before = (await membersOf(id)).find((m) => m.userId === userId)
    if (!before || before.roleLabel === roleLabel) return loadTeamState(me)
    const team = await getTeam(id)
    // a drag can only land on a seat the court has; a stale tab or a
    // hand-written call could otherwise make someone "CEO"
    if (!spotsOf(team, []).some((s) => s.roleLabel === roleLabel)) {
      throw badRequest(`${team.name} has no ${roleLabel} seat.`)
    }
    await db.transaction([
      db`
        update team_members set role_label = ${roleLabel}
        where team_id = ${id} and user_id = ${userId}
      `,
      logNotice(db, {
        kind: 'role-changed',
        label: team.name,
        detail: roleLabel,
        actorId: me,
        subjectId: userId,
        teamId: id,
        recipients: [userId],
      }),
    ])
    return loadTeamState(me)
  },

  DELETE: async (req) => {
    const me = await requireUserId(req)
    const body = readBody(req)
    const id = teamId(body)
    const userId = str(body, 'userId', { max: 80 }) ?? me
    const team = await getTeam(id)

    // you can always remove yourself; removing anyone else is the owner's call
    if (userId !== me && team.ownerId !== me) {
      throw new ApiError(403, 'Only the team owner can remove someone else.')
    }
    if (userId === team.ownerId) {
      throw badRequest('The owner can’t be removed. Transfer ownership, or disband the team.')
    }

    const db = sql()
    const wasOn = (await membersOf(id)).some((m) => m.userId === userId)
    await db.transaction([
      db`delete from team_members where team_id = ${id} and user_id = ${userId}`,
      // drop any live handshake too, so a removed person isn't left "pending"
      db`
        delete from join_requests
        where team_id = ${id} and user_id = ${userId} and status = 'pending'
      `,
      // Leaving tells the owner; being removed tells you. Either way the
      // roster row this would have been read from is gone, so it's logged.
      ...(wasOn
        ? [
            userId === me
              ? logNotice(db, { kind: 'left', label: team.name, actorId: me, subjectId: me, teamId: id, recipients: [team.ownerId] })
              : logNotice(db, { kind: 'removed', label: team.name, actorId: me, subjectId: userId, teamId: id, recipients: [userId] }),
          ]
        : []),
    ])
    if (wasOn) {
      const name = firstName(await nameOf(me))
      if (userId === me) {
        await push([team.ownerId], { title: team.name, body: `${name} left the team.`, link: { kind: 'myCourt', teamId: id } })
      } else {
        await push([userId], { title: team.name, body: `${name} took you off the team.`, link: { kind: 'home' } })
      }
    }
    return loadTeamState(me)
  },

  POST: async (req) => {
    const me = await requireUserId(req)
    const body = readBody(req)
    const id = teamId(body)
    await requireOwner(id, me)
    const userId = str(body, 'userId', { max: 80, required: true })!

    const roster = await membersOf(id)
    const theirRow = roster.find((m) => m.userId === userId)
    if (!theirRow) throw badRequest('You can only hand the team to someone already on it.')

    // The new owner vacates their seat and the old owner takes it, so the
    // roster stays the same size instead of quietly losing a person. All three
    // in one transaction: stopping after the first leaves a team whose owner
    // is also a roster row, which the roster trigger rejects from then on.
    const team = await getTeam(id)
    const db = sql()
    await db.transaction([
      // the new owner, and everyone else on it: their lead just changed
      logNotice(db, {
        kind: 'transferred',
        label: team.name,
        actorId: me,
        subjectId: userId,
        teamId: id,
        recipients: roster.map((m) => m.userId),
      }),
      db`update teams set owner_id = ${userId}, updated_at = now() where id = ${id}`,
      db`delete from team_members where team_id = ${id} and user_id = ${userId}`,
      db`
        insert into team_members (team_id, user_id, role_label, status)
        values (${id}, ${me}, ${theirRow.roleLabel}, 'confirmed')
        on conflict (team_id, user_id) do update set status = 'confirmed'
      `,
    ])
    await push([userId], {
      title: team.name,
      body: `${firstName(await nameOf(me))} handed the team to you. You run it now.`,
      link: { kind: 'myCourt', teamId: id },
    })
    return loadTeamState(me)
  },
})
