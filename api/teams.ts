import { sql } from './_lib/db.js'
import { arr, badRequest, int, readBody, route, str } from './_lib/http.js'
import { requireUserId } from './_lib/session.js'
import { assertNoEventConflict, loadTeamState } from './_lib/teams.js'

/**
 * POST /api/teams — create a team. The creator is the owner, always.
 *
 * Enforces one-team-per-event here rather than trusting the client's warning.
 */
export default route({
  POST: async (req) => {
    const userId = await requireUserId(req)
    const body = readBody(req)

    const name = str(body, 'name', { max: 60, required: true })!
    const type = str(body, 'type', { max: 30, required: true })!
    const size = int(body, 'size', 2, 6) ?? 4
    const visibility = str(body, 'visibility', { max: 10 }) === 'invite' ? 'invite' : 'open'
    const eventId = str(body, 'eventId', { max: 40 })
    const classCode = str(body, 'classCode', { max: 20 })?.toUpperCase()
    const deadline = str(body, 'deadline', { max: 40 })
    const blurb = str(body, 'blurb', { max: 120 })
    const ownerRole = str(body, 'ownerRole', { max: 40 })
    const roles = (arr(body, 'roles') ?? []).map((r) => {
      if (typeof r !== 'string' || !r.trim()) throw badRequest('Role labels must be text.')
      return r.trim().slice(0, 40)
    })
    // the owner holds one seat, so there can't be more labels than the rest
    if (roles.length > size - 1) roles.length = size - 1

    await assertNoEventConflict(userId, eventId)

    const id = `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
    const db = sql()
    await db`
      insert into teams (id, owner_id, name, type, size, visibility, event_id, class_code,
                         deadline, blurb, owner_role)
      values (${id}, ${userId}, ${name}, ${type}, ${size}, ${visibility}, ${eventId ?? null},
              ${classCode ?? null}, ${deadline ?? null}, ${blurb ?? null}, ${ownerRole ?? null})
    `
    for (const [idx, label] of roles.entries()) {
      await db`insert into team_roles (team_id, idx, role_label) values (${id}, ${idx}, ${label})`
    }

    return { id, ...(await loadTeamState(userId)) }
  },
})
