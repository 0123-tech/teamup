import { sql } from './_lib/db.js'
import { arr, badRequest, int, readBody, route, str } from './_lib/http.js'
import { assertClean } from './_lib/filter.js'
import { logNotice } from './_lib/notices.js'
import { firstName, nameOf, push } from './_lib/push.js'
import { requireUserId } from './_lib/session.js'
import { assertNoEventConflict, getTeam, loadTeamState, requireOwner } from './_lib/teams.js'

/**
 * POST   /api/teams          — create a team; the creator is always the owner
 * PATCH  /api/teams?id=...   — edit (owner only)
 * DELETE /api/teams?id=...   — disband (owner only)
 *
 * One function with the id as a query parameter instead of a `[id].ts` route:
 * the Hobby plan caps a deployment at 12 Serverless Functions, and a dynamic
 * path segment costs a whole extra one for no benefit here.
 *
 * Every rule these touch — one team per event especially — is enforced in
 * this file rather than trusted from the client's warning.
 */
const teamId = (req: { query: Record<string, unknown> }) => {
  const id = req.query.id
  if (typeof id !== 'string' || !id) throw badRequest('Missing team id.')
  return id
}

export default route({
  POST: async (req) => {
    const userId = await requireUserId(req)
    const body = readBody(req)
    assertClean(body, 'public')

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
    // one transaction, which is also one round trip instead of 1 + roles
    const db = sql()
    await db.transaction([
      db`
        insert into teams (id, owner_id, name, type, size, visibility, event_id, class_code,
                           deadline, blurb, owner_role)
        values (${id}, ${userId}, ${name}, ${type}, ${size}, ${visibility}, ${eventId ?? null},
                ${classCode ?? null}, ${deadline ?? null}, ${blurb ?? null}, ${ownerRole ?? null})
      `,
      ...roles.map(
        (label, idx) =>
          db`insert into team_roles (team_id, idx, role_label) values (${id}, ${idx}, ${label})`,
      ),
    ])

    return { id, ...(await loadTeamState(userId)) }
  },
  PATCH: async (req) => {
    const userId = await requireUserId(req)
    const id = teamId(req)
    await requireOwner(id, userId)
    const body = readBody(req)
    assertClean(body, 'public')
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

    // A court can't shrink below the people already on it (QA audit): the
    // API took 3 → 2 on a three-person team. The roster trigger only guards
    // seating someone, so the size gets its own check, in the same statement
    // as the write so a join landing in between can't slip past it.
    const updated = (await db`
      update teams set
        name       = coalesce(${name ?? null}, name),
        size       = coalesce(${size ?? null}, size),
        visibility = coalesce(${visibility ?? null}, visibility),
        updated_at = now()
      where id = ${id}
        and (${size ?? null}::int is null
             or ${size ?? null}::int >= 1 + (select count(*) from team_members m where m.team_id = ${id}))
      returning id
    `) as unknown[]
    if (updated.length === 0) {
      const [{ n }] = (await db`select count(*)::int as n from team_members where team_id = ${id}`) as { n: number }[]
      throw badRequest(
        `${n + 1} people are on this court, so it can't have fewer than ${n + 1} seats. Remove someone first.`,
      )
    }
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
      // atomic: a cleared label list with the inserts missing would leave the
      // team with no seats at all
      await db.transaction([
        db`delete from team_roles where team_id = ${id}`,
        ...labels.map(
          (label, idx) =>
            db`insert into team_roles (team_id, idx, role_label) values (${id}, ${idx}, ${label})`,
        ),
      ])
    }

    return loadTeamState(userId)
  },

  DELETE: async (req) => {
    const userId = await requireUserId(req)
    const id = teamId(req)
    await requireOwner(id, userId)
    const team = await getTeam(id)
    const db = sql()
    // Everyone with a stake hears about it: the roster, plus anyone holding a
    // live invite or request, whose card would otherwise just stop existing.
    // Read before the delete; the cascade takes the rows this is built from.
    const affected = (await db`
      select user_id::text as id from team_members where team_id = ${id}
      union
      select user_id::text from join_requests where team_id = ${id} and status = 'pending'
    `) as { id: string }[]
    await db.transaction([
      logNotice(db, { kind: 'disbanded', label: team.name, actorId: userId, teamId: id, recipients: affected.map((r) => r.id) }),
      // the cascades on team_roles / team_members / join_requests do the rest
      db`delete from teams where id = ${id}`,
    ])
    await push(
      affected.map((r) => r.id).filter((id) => id !== userId),
      { title: team.name, body: `${firstName(await nameOf(userId))} disbanded the team.`, link: { kind: 'home' } },
    )
    return loadTeamState(userId)
  },
})
