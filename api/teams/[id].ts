import { sql } from '../_lib/db.js'
import { arr, badRequest, int, readBody, route, str } from '../_lib/http.js'
import { requireUserId } from '../_lib/session.js'
import { assertNoEventConflict, loadTeamState, requireOwner } from '../_lib/teams.js'

/**
 * PATCH  /api/teams/:id — edit (owner only)
 * DELETE /api/teams/:id — disband (owner only), taking the roster, the
 *                         handshakes and the role labels with it
 */
const teamId = (req: { query: Record<string, unknown> }) => {
  const id = req.query.id
  if (typeof id !== 'string' || !id) throw badRequest('Missing team id.')
  return id
}

export default route({
  PATCH: async (req) => {
    const userId = await requireUserId(req)
    const id = teamId(req)
    await requireOwner(id, userId)
    const body = readBody(req)
    const db = sql()

    const name = str(body, 'name', { max: 60 })
    const size = int(body, 'size', 2, 6)
    const visibility = str(body, 'visibility', { max: 10 })
    if (visibility && visibility !== 'open' && visibility !== 'invite') {
      throw badRequest('visibility must be "open" or "invite".')
    }
    // an absent key means "leave it alone"; a key present as null clears it
    const has = (k: string) => Object.prototype.hasOwnProperty.call(body, k)
    const eventId = has('eventId') ? (str(body, 'eventId', { max: 40 }) ?? null) : undefined
    const classCode = has('classCode')
      ? (str(body, 'classCode', { max: 20 })?.toUpperCase() ?? null)
      : undefined
    const deadline = has('deadline') ? (str(body, 'deadline', { max: 40 }) ?? null) : undefined
    const blurb = has('blurb') ? (str(body, 'blurb', { max: 120 }) ?? null) : undefined

    // changing the event has to respect one-team-per-event too
    if (eventId) await assertNoEventConflict(userId, eventId, id)

    await db`
      update teams set
        name       = coalesce(${name ?? null}, name),
        size       = coalesce(${size ?? null}, size),
        visibility = coalesce(${visibility ?? null}, visibility),
        updated_at = now()
      where id = ${id}
    `
    // These four are separately CLEARABLE, so coalesce can't express them:
    // absent means "leave alone", present-but-empty means "unset". A nested
    // tagged template as a parameter would be sent as a value, not SQL, so
    // each gets its own statement when the key is actually present.
    if (eventId !== undefined) {
      await db`update teams set event_id = ${eventId} where id = ${id}`
    }
    if (classCode !== undefined) {
      await db`update teams set class_code = ${classCode} where id = ${id}`
    }
    if (deadline !== undefined) {
      await db`update teams set deadline = ${deadline} where id = ${id}`
    }
    if (blurb !== undefined) {
      await db`update teams set blurb = ${blurb} where id = ${id}`
    }

    const roles = arr(body, 'roles')
    if (roles) {
      const labels = roles.map((r) => {
        if (typeof r !== 'string' || !r.trim()) throw badRequest('Role labels must be text.')
        return r.trim().slice(0, 40)
      })
      await db`delete from team_roles where team_id = ${id}`
      for (const [idx, label] of labels.entries()) {
        await db`insert into team_roles (team_id, idx, role_label) values (${id}, ${idx}, ${label})`
      }
    }

    return loadTeamState(userId)
  },

  DELETE: async (req) => {
    const userId = await requireUserId(req)
    const id = teamId(req)
    await requireOwner(id, userId)
    // the cascades on team_roles / team_members / join_requests do the rest
    await sql()`delete from teams where id = ${id}`
    return loadTeamState(userId)
  },
})
