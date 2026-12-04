import { hasOpenSpot } from '../src/logic/team-rules.js'
import { spotsOf } from '../src/logic/teams.js'
import type { Team, TeamMember } from '../src/types.js'
import { sql } from './_lib/db.js'
import { ApiError, badRequest, bool, readBody, route, str } from './_lib/http.js'
import { logNotice } from './_lib/notices.js'
import { firstName, nameOf, push } from './_lib/push.js'
import { requireUserId } from './_lib/session.js'
import { assertNotHidden } from './_lib/blocks.js'
import { ensureMatchThread } from './_lib/threads.js'
import {
  applyDecline,
  assertCanRequest,
  assertJoinable,
  assertNoEventConflict,
  eventConflict,
  getRequest,
  getTeam,
  loadTeamState,
  membersOf,
} from './_lib/teams.js'

/** join_requests_guard refuses a pending row for someone already on the
 *  roster — the race the roster check above it can't see. Say it as a 400. */
async function alreadyOn<T>(write: Promise<T>, message: string): Promise<T> {
  try {
    return await write
  } catch (err) {
    if (err instanceof Error && /already on team/.test(err.message)) throw badRequest(message)
    throw err
  }
}

/**
 * The seats still free, by role. A request or invite names one of these: the
 * role used to be any string, so a stale tab or a crafted call could ask to
 * join as "CEO", and accepting it seated them under a label no seat has.
 */
const openRoles = (team: Team, roster: TeamMember[]) =>
  spotsOf(team, roster).filter((s) => !s.member).map((s) => s.roleLabel)

/**
 * The seat a request or invite is filed under. A label the team has no seat
 * for is refused. A seat that was taken since the asker's screen last synced
 * is NOT: that's someone one poll behind, not a crafted call, and refusing
 * them ("no open Builder seat" on a court that still needs a Designer) was a
 * dead end check:trio walked into. They're filed under the next free seat,
 * which is also what accepting does when a seat goes in the meantime.
 */
const seatFor = (team: Team, roster: TeamMember[], asked: string) => {
  if (!spotsOf(team, []).some((s) => s.roleLabel === asked)) {
    throw badRequest(`${team.name} has no ${asked} seat.`)
  }
  const open = openRoles(team, roster)
  return open.includes(asked) ? asked : (open[0] ?? asked)
}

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
      await assertNotHidden(me, invitee)
      const roster = await membersOf(teamId)
      if (!hasOpenSpot(team, roster)) throw badRequest('Your team is full.')
      const seat = seatFor(team, roster, roleLabel)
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
      await alreadyOn(
        db.transaction([
          db`
            insert into join_requests (id, team_id, user_id, role_label, direction, status, attempts)
            values (${id}, ${teamId}, ${invitee}, ${seat}, 'invite', 'pending', 0)
          `,
          db`
            insert into messages (id, thread_id, from_id, body, team_id)
            values (${msgId}, ${threadId}, ${me}, ${`Invited you to join ${team.name}`}, ${teamId})
          `,
        ]),
        'They’re already on this team.',
      )
      // to the chat, where the invite card is answered
      await push([invitee], {
        title: `Invite to ${team.name}`,
        body: `${firstName(await nameOf(me))} wants you on the team. Tap to answer.`,
        link: { kind: 'chat', threadId },
        group: threadId,
      })
      return { id, ...(await loadTeamState(me)) }
    }

    // ---- REQUEST: I ask to join
    if (team.ownerId === me) throw badRequest('You already own this team.')
    await assertNotHidden(me, team.ownerId)
    await assertJoinable(team)
    const seat = seatFor(team, await membersOf(teamId), roleLabel)
    await assertNoEventConflict(me, team.eventId)
    const attemptsUsed = await assertCanRequest(teamId, me)

    await alreadyOn(
      db`
        insert into join_requests (id, team_id, user_id, role_label, direction, status, attempts)
        values (${id}, ${teamId}, ${me}, ${seat}, 'request', 'pending', ${attemptsUsed + 1})
      `,
      'You’re already on this team.',
    )
    await push([team.ownerId], {
      title: `${firstName(await nameOf(me))} asked to join ${team.name}`,
      body: `As ${seat}. Tap to answer.`,
      link: { kind: 'myCourt', teamId },
    })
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

    const body = readBody(req)
    const accept = bool(body, 'accept') ?? false
    if (!accept) {
      await applyDecline(request)
      return loadTeamState(me)
    }

    const roster = await membersOf(request.teamId)
    if (!hasOpenSpot(team, roster)) throw badRequest('The team filled up in the meantime.')
    // The seat they asked for (or were invited to) may have gone to someone
    // else since. Seat them in the next free one rather than doubling up a role.
    const free = openRoles(team, roster)
    const seatRole = free.includes(request.roleLabel) ? request.roleLabel : free[0]
    // One team per event still applies at the moment of joining, not just
    // when asking: the joiner may have joined something else since.
    //
    // docs/team-model.md: accepting an invite while you're on another team at
    // that event warns you, and confirming MOVES you. The API used to stop at
    // "Leave it first". Now the invitee confirms by naming the team they're
    // leaving (`leaveTeamId`), and the move is one transaction with the join.
    // Only a team you're ON, never one you run: that needs a hand-over or a
    // disband first, which is its own decision. And only for your own invite:
    // an owner accepting a request can't pull someone off another team.
    const conflict = await eventConflict(request.userId, team.eventId, team.id)
    let leaving: string | undefined
    if (conflict) {
      const theirs = request.direction === 'invite' && conflict.team.ownerId !== request.userId
      if (!theirs) await assertNoEventConflict(request.userId, team.eventId, team.id)
      if (str(body, 'leaveTeamId', { max: 60 }) !== conflict.team.id) {
        throw badRequest(`You're on "${conflict.team.name}" for this event. Accepting moves you off it.`, {
          switchFrom: conflict.team.id,
          switchFromName: conflict.team.name,
        })
      }
      leaving = conflict.team.id
    }

    // One transaction: an accepted request with no roster row (or a seat with
    // no accepted request) is the mutual-accept rule half-applied, and the
    // Neon http driver sends separate statements as separate requests.
    const db = sql()
    try {
      await db.transaction([
        ...(leaving && conflict
          ? [
              db`delete from team_members where team_id = ${leaving} and user_id = ${request.userId}`,
              // moving teams is leaving one: its owner hears it like any other leave
              logNotice(db, {
                kind: 'left',
                label: conflict.team.name,
                actorId: request.userId,
                subjectId: request.userId,
                teamId: leaving,
                recipients: [conflict.team.ownerId],
              }),
            ]
          : []),
        db`update join_requests set status = 'accepted', answered_at = now() where id = ${id}`,
        db`
          insert into team_members (team_id, user_id, role_label, status)
          values (${request.teamId}, ${request.userId}, ${seatRole}, 'confirmed')
          on conflict (team_id, user_id)
            do update set status = 'confirmed', role_label = excluded.role_label
        `,
        // An invite and a request can both be open for the same person — the
        // owner invited someone who had already asked. Seating them through
        // one must close the other, or the new member's chat still says
        // "tap to answer" and the owner sees a teammate asking to join.
        // Accepted, not deleted: the invite card reads its status, and
        // "You joined" is true where "Invite withdrawn" would not be.
        // AFTER the roster insert on purpose: that insert takes the team-row
        // lock, so an invite committed in the meantime is visible here, and
        // one still arriving waits and is refused by join_requests_guard.
        // check:crowd found both orders.
        db`
          update join_requests set status = 'accepted', answered_at = now()
           where team_id = ${request.teamId} and user_id = ${request.userId}
             and status = 'pending' and id <> ${id}
        `,
      ])
    } catch (err) {
      // The check above is read-then-write; the roster trigger is the real
      // gate. When two approvals race for the last seat it lets one through
      // and refuses the other, which must read as "full", not as a 500.
      if (err instanceof Error && /no seat free/.test(err.message)) {
        throw badRequest('The team filled up in the meantime.')
      }
      throw err
    }
    // the other side of the handshake: the owner hears their invite was
    // taken, the asker hears they're in
    const name = firstName(await nameOf(me))
    await push([request.direction === 'invite' ? team.ownerId : request.userId], {
      title: team.name,
      body: request.direction === 'invite' ? `${name} joined the team.` : `${name} accepted you onto the team.`,
      link: { kind: 'myCourt', teamId: team.id },
    })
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
    const db = sql()

    // The asker takes back their own request. Marked, not deleted: the row's
    // `attempts` is what the throttle counts (see the schema note).
    if (request.direction === 'request') {
      if (request.userId !== me) throw new ApiError(403, 'Only the person who asked can withdraw a request.')
      if (request.status !== 'pending') throw badRequest('That request was already answered.')
      await db`
        update join_requests set status = 'withdrawn', answered_at = now()
         where id = ${id} and status = 'pending'
      `
      return loadTeamState(me)
    }

    if (request.status !== 'pending') throw badRequest('They already answered that invite.')
    const team = await getTeam(request.teamId)
    if (team.ownerId !== me) throw new ApiError(403, 'Only the owner can withdraw an invite.')

    // `status = 'pending'` again in the delete itself: an accept landing
    // between the read above and this statement must win, not be erased
    const gone = (await db`delete from join_requests where id = ${id} and status = 'pending' returning id`) as unknown[]
    // The invite's notice was read off this row, so it would just vanish.
    // Say so instead: the chat card already reads "Invite withdrawn".
    if (gone.length) {
      await logNotice(db, {
        kind: 'invite-withdrawn',
        label: team.name,
        actorId: me,
        subjectId: request.userId,
        teamId: team.id,
        recipients: [request.userId],
      })
    }
    return loadTeamState(me)
  },
})
