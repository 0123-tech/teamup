import { ME_ID } from '../data/seed'
import type { CampusEvent, Interest, JoinRequest, LoggedNotice, Match, Opportunity, Team, TeamMember, User } from '../types'

/**
 * The notification bell on Home.
 *
 * Almost nothing here is stored as a notification. Most notices are READ OFF
 * rows that already exist (join requests, rosters, swipes, the event catalog)
 * and dated by them, so a notice can never disagree with the thing it's about.
 * Catalog notices (new events and opportunities, deadlines closing within
 * three days) are read off the catalogs the same way.
 *
 * The exception is `logged`: events that DESTROY the row they'd be read from.
 * Leaving deletes your roster seat, disbanding deletes the team, removal from
 * a group deletes the membership, withdrawing an invite deletes the invite.
 * Read-off-rows alone, an owner whose teammate walked out heard nothing, and
 * an invite quietly vanished. Those are written to `notice_log` by the server,
 * in the same transaction as the change.
 *
 * Chat messages are deliberately absent. The Chat tab has its own badge, and
 * an invite already arrives in chat as well as here.
 */

export type NoticeAction =
  /** open the court sheet: an invite to answer, a court that answered you */
  | { kind: 'court'; teamId: string }
  /** MyCourt on that court: someone joined it or wants to */
  | { kind: 'myCourt'; teamId: string }
  | { kind: 'chat'; threadId: string }
  | { kind: 'profile'; userId: string }
  | { kind: 'event'; eventId: string }
  /** Home's Opportunities section, scrolled to that card */
  | { kind: 'opportunity'; id: string }

export interface Notice {
  /** stable across loads, so a list re-render doesn't reshuffle keys */
  id: string
  /** ms, server time */
  ts: number
  /** the person it's about, for the avatar */
  userId?: string
  /** or the event, for its picture */
  eventId?: string
  /** or the opportunity */
  opportunityId?: string
  /** set in bold, first */
  strong: string
  text: string
  action: NoticeAction
}

export interface NoticeInput {
  teams: Team[]
  members: TeamMember[]
  requests: JoinRequest[]
  interests: Interest[]
  events: CampusEvent[]
  matches: Match[]
  /** people who said yes to you that you haven't answered */
  interestedInYou: string[]
  userById: (id: string) => User | undefined
  /** your field; undefined shows every event, like Home does */
  clusterId?: string
  /** stored notices for row-destroying events (server notice_log) */
  logged?: LoggedNotice[]
  /** the opportunities catalog: new listings and closing deadlines */
  opportunities?: Opportunity[]
  now: number
}

/** how long a newly listed event stays on the bell */
const EVENT_WINDOW = 30 * 24 * 60 * 60 * 1000
const LIMIT = 40
/** how long any notice stays on the bell */
export const KEEP_MS = 30 * 24 * 60 * 60 * 1000
/** how far ahead a registration deadline shows in the bell */
const CLOSING_DAYS = 3

const firstName = (u: User | undefined) => u?.name.split(' ')[0] ?? 'Someone'

export function buildNotices(input: NoticeInput): Notice[] {
  const { teams, members, requests, interests, events, matches, userById } = input
  const team = (id: string) => teams.find((t) => t.id === id)
  const out: Notice[] = []
  const add = (n: Notice | null) => {
    if (n && Number.isFinite(n.ts) && n.ts > 0) out.push(n)
  }

  for (const r of requests) {
    const t = team(r.teamId)
    if (!t) continue
    const mineToRun = t.ownerId === ME_ID

    if (r.direction === 'invite' && r.userId === ME_ID && r.status === 'pending') {
      add({
        id: `invite:${r.id}`,
        ts: r.createdAt ?? 0,
        userId: t.ownerId,
        strong: firstName(userById(t.ownerId)),
        text: `invited you to ${t.name}`,
        action: { kind: 'court', teamId: t.id },
      })
    } else if (r.direction === 'invite' && mineToRun && r.status !== 'pending') {
      const accepted = r.status === 'accepted'
      add({
        id: `invite-answer:${r.id}`,
        ts: r.answeredAt ?? 0,
        userId: r.userId,
        strong: firstName(userById(r.userId)),
        text: accepted ? `accepted your invite to ${t.name}` : `declined your invite to ${t.name}`,
        action: accepted ? { kind: 'myCourt', teamId: t.id } : { kind: 'profile', userId: r.userId },
      })
    } else if (r.direction === 'request' && mineToRun && r.status === 'pending') {
      add({
        id: `request:${r.id}`,
        ts: r.createdAt ?? 0,
        userId: r.userId,
        strong: firstName(userById(r.userId)),
        text: `asked to join ${t.name}`,
        action: { kind: 'myCourt', teamId: t.id },
      })
    } else if (r.direction === 'request' && r.userId === ME_ID && (r.status === 'accepted' || r.status === 'declined')) {
      const accepted = r.status === 'accepted'
      add({
        id: `request-answer:${r.id}`,
        ts: r.answeredAt ?? 0,
        userId: t.ownerId,
        strong: accepted ? firstName(userById(t.ownerId)) : t.name,
        text: accepted ? `added you to ${t.name}` : 'passed on your request this time',
        action: accepted ? { kind: 'myCourt', teamId: t.id } : { kind: 'court', teamId: t.id },
      })
    }
  }

  // New teammates on courts you're ON but don't run. An owner already hears
  // about joins through the invite answers above, and accepted the requests
  // themselves, so telling them again would be noise.
  for (const mine of members.filter((m) => m.userId === ME_ID)) {
    const t = team(mine.teamId)
    if (!t || t.ownerId === ME_ID) continue
    for (const m of members) {
      if (m.teamId !== t.id || m.userId === ME_ID) continue
      // only people who arrived after you did; the ones already there aren't news
      if (!m.joinedAt || !mine.joinedAt || m.joinedAt <= mine.joinedAt) continue
      add({
        id: `joined:${t.id}:${m.userId}`,
        ts: m.joinedAt,
        userId: m.userId,
        strong: firstName(userById(m.userId)),
        text: `joined ${t.name}`,
        action: { kind: 'myCourt', teamId: t.id },
      })
    }
  }

  const swipe = (from: string, to: string) =>
    interests.find((i) => i.fromId === from && i.toId === to && i.choice === 'yes')

  for (const m of matches) {
    // a match happens when the SECOND yes lands
    const ts = Math.max(swipe(ME_ID, m.userId)?.ts ?? 0, swipe(m.userId, ME_ID)?.ts ?? 0)
    add({
      id: `match:${m.userId}`,
      ts,
      userId: m.userId,
      strong: firstName(userById(m.userId)),
      text: 'matched with you. Say hi.',
      action: { kind: 'chat', threadId: m.id },
    })
  }

  for (const id of input.interestedInYou) {
    add({
      id: `wants:${id}`,
      ts: swipe(id, ME_ID)?.ts ?? 0,
      userId: id,
      strong: firstName(userById(id)),
      text: 'wants to team up with you',
      action: { kind: 'profile', userId: id },
    })
  }

  for (const n of input.logged ?? []) {
    const who = firstName(n.actorId ? userById(n.actorId) : undefined)
    const toActor: NoticeAction = n.actorId
      ? { kind: 'profile', userId: n.actorId }
      : n.teamId
        ? { kind: 'court', teamId: n.teamId }
        : { kind: 'chat', threadId: n.threadId ?? '' }
    const base = { id: `log:${n.id}`, ts: n.ts, userId: n.actorId, strong: who }
    switch (n.kind) {
      case 'left':
        add({ ...base, text: `left ${n.label}`, action: n.teamId && team(n.teamId) ? { kind: 'myCourt', teamId: n.teamId } : toActor })
        break
      case 'removed':
        add({ ...base, text: `removed you from ${n.label}`, action: toActor })
        break
      case 'disbanded':
        add({ ...base, text: `disbanded ${n.label}`, action: toActor })
        break
      case 'transferred':
        add({
          ...base,
          text:
            n.subjectId === ME_ID
              ? `handed ${n.label} to you. You run it now.`
              : `handed ${n.label} to ${firstName(n.subjectId ? userById(n.subjectId) : undefined)}`,
          action: n.teamId && team(n.teamId) ? { kind: 'myCourt', teamId: n.teamId } : toActor,
        })
        break
      case 'invite-withdrawn':
        add({ ...base, text: `withdrew your invite to ${n.label}`, action: toActor })
        break
      case 'group-added':
        add({ ...base, text: `added you to ${n.label}`, action: n.threadId ? { kind: 'chat', threadId: n.threadId } : toActor })
        break
      case 'group-removed':
        add({ ...base, text: `removed you from ${n.label}`, action: toActor })
        break
      case 'role-changed':
        add({
          ...base,
          text: n.detail ? `made you ${n.detail} on ${n.label}` : `changed your role on ${n.label}`,
          action: n.teamId && team(n.teamId) ? { kind: 'myCourt', teamId: n.teamId } : toActor,
        })
        break
    }
  }

  for (const e of events) {
    if (!e.addedAt || input.now - e.addedAt > EVENT_WINDOW) continue
    // same reach as Home: your field's events plus the all-campus ones
    const domains = e.domains ?? []
    if (input.clusterId && domains.length > 0 && !domains.includes(input.clusterId)) continue
    add({
      id: `event:${e.id}`,
      ts: e.addedAt,
      eventId: e.id,
      strong: 'New event:',
      text: e.name,
      action: { kind: 'event', eventId: e.id },
    })
  }

  // Registration closing within CLOSING_DAYS. Reach is your field's events,
  // all-campus ones, and any event you're on a team for: that one is the
  // deadline you can least afford to miss, whatever its field. Dated at the
  // moment it came into the window, so it surfaces once, not on every load.
  const onTeamAt = new Set(
    teams
      .filter((t) => t.eventId && (t.ownerId === ME_ID || members.some((m) => m.teamId === t.id && m.userId === ME_ID)))
      .map((t) => t.eventId),
  )
  const today = new Date(input.now)
  today.setHours(0, 0, 0, 0)
  for (const e of events) {
    if (!e.registrationClosesOn) continue
    const daysLeft = daysUntil(e.registrationClosesOn, today)
    if (daysLeft < 0 || daysLeft > CLOSING_DAYS) continue
    const domains = e.domains ?? []
    const inReach = !input.clusterId || domains.length === 0 || domains.includes(input.clusterId)
    if (!inReach && !onTeamAt.has(e.id)) continue
    add({
      id: `closing:${e.id}`,
      ts: Math.min(input.now, closingWindowOpens(e.registrationClosesOn)),
      eventId: e.id,
      strong: 'Closing soon:',
      text: `${e.name} registration closes ${whenLeft(daysLeft, e.registrationClosesOn)}`,
      action: { kind: 'event', eventId: e.id },
    })
  }

  // Opportunities, the same two ways: new in the catalog, and closing soon.
  // Same reach as the events above, read off `clusters`.
  for (const o of input.opportunities ?? []) {
    const inReach = !input.clusterId || o.clusters.length === 0 || o.clusters.includes(input.clusterId)
    if (!inReach) continue
    const action: NoticeAction = { kind: 'opportunity', id: o.id }
    if (o.addedAt && input.now - o.addedAt <= EVENT_WINDOW) {
      add({ id: `opp:${o.id}`, ts: o.addedAt, opportunityId: o.id, strong: 'New opportunity:', text: o.title, action })
    }
    const left = o.closesOn ? daysUntil(o.closesOn, today) : undefined
    if (left === undefined || left < 0 || left > CLOSING_DAYS) continue
    add({
      id: `opp-closing:${o.id}`,
      ts: Math.min(input.now, closingWindowOpens(o.closesOn!)),
      opportunityId: o.id,
      strong: 'Closing soon:',
      text: `${o.title} closes ${whenLeft(left, o.closesOn!)}`,
      action,
    })
  }

  // Everything stays on the bell for 30 days, read or not; opening the bell
  // only stops it counting as new. A notice with no known time (ts 0) is
  // kept: it's usually something still waiting on you.
  return out
    .filter((n) => !n.ts || input.now - n.ts <= KEEP_MS)
    .sort((a, b) => b.ts - a.ts)
    .slice(0, LIMIT)
}

/** a local `Date` for an ISO day, at midnight: never parse these as UTC */
const localDay = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}
const daysUntil = (iso: string, today: Date) =>
  Math.round((localDay(iso).getTime() - today.getTime()) / 86400000)
/** the moment a deadline came into the bell's window, so it surfaces once */
const closingWindowOpens = (iso: string) => {
  const d = localDay(iso)
  d.setDate(d.getDate() - CLOSING_DAYS)
  return d.getTime()
}
const whenLeft = (days: number, iso: string) =>
  days === 0 ? 'today' : days === 1 ? 'tomorrow' : localDay(iso).toLocaleDateString(undefined, { weekday: 'long' })

/** "now", "5m", "3h", "2d", then a date: the bell's timestamps */
export function ago(ts: number, now: number): string {
  const s = Math.max(0, Math.round((now - ts) / 1000))
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}
