/**
 * Behaviour checks for the v2 team model. `npm run check`
 *
 * These encode decisions from docs/team-model.md, not implementation details.
 * If one fails, read the spec before "fixing" the test.
 */
import {
  afterDecline,
  availableTeams,
  canRequest,
  conflictForEvent,
  COOLDOWN_MS,
  deriveMatchesFrom,
  filledCount,
  interestedIn,
  matchThreadId,
  myTeams,
  REQUEST_LIMIT,
  spotsOf,
} from '../src/logic/teams'
import { ME_ID } from '../src/data/seed'
import { buildNotices } from '../src/logic/notices'
import type { CampusEvent, Interest, Opportunity, JoinRequest, Team, TeamMember } from '../src/types'

const team = (id: string, p: Partial<Team> = {}): Team => ({
  id,
  ownerId: 'owner',
  name: id,
  type: 'hackathon',
  size: 4,
  roles: ['Builder', 'Designer', 'Analyst'],
  visibility: 'open',
  ...p,
})
const member = (teamId: string, userId: string, p: Partial<TeamMember> = {}): TeamMember => ({
  teamId,
  userId,
  roleLabel: 'Builder',
  status: 'confirmed',
  ...p,
})
const req = (p: Partial<JoinRequest> = {}): JoinRequest => ({
  id: 'r1',
  teamId: 't1',
  userId: 'me',
  roleLabel: 'Builder',
  direction: 'request',
  status: 'pending',
  attempts: 1,
  ...p,
})

const checks: { label: string; ok: boolean; detail: string }[] = []
const chk = (label: string, ok: boolean, detail = '') => checks.push({ label, ok, detail })

// ------------------------------------------------------------------ spots

const t1 = team('t1')
chk(
  'a team of 4 has 3 non-owner spots — the owner always holds one seat',
  spotsOf(t1, []).length === 3,
)
chk(
  'spot labels come from the team’s own roles, in order',
  spotsOf(t1, []).map((s) => s.roleLabel).join(',') === 'Builder,Designer,Analyst',
)
chk(
  'the owner is never a spot occupant',
  spotsOf(t1, [member('t1', 'owner')]).every((s) => s.member?.userId !== 'owner'),
)
// A member sits in the seat named for THEIR role. Seating by roster order
// meant a drag changed the role and then drew them back in the same seat.
{
  const seated = spotsOf(t1, [member('t1', 'u1', { roleLabel: 'Analyst' })])
  chk(
    'a member sits in the seat for their role, not the first seat',
    seated[2].member?.userId === 'u1' && !seated[0].member,
    seated.map((s) => s.member?.userId ?? '-').join(','),
  )
  const moved = spotsOf(t1, [member('t1', 'u1', { roleLabel: 'Designer' })])
  chk('changing the role moves them to that seat', moved[1].member?.userId === 'u1')
  const stray = spotsOf(t1, [member('t1', 'u1', { roleLabel: 'Not a seat' })])
  chk('a role with no seat takes the first empty one', stray[0].member?.userId === 'u1')
  const swapped = spotsOf(t1, [
    member('t1', 'u1', { roleLabel: 'Designer' }),
    member('t1', 'u2', { roleLabel: 'Builder' }),
  ])
  chk(
    'two members swapped by role swap seats',
    swapped[0].member?.userId === 'u2' && swapped[1].member?.userId === 'u1',
  )
}
chk('filledCount counts the owner', filledCount(t1, []) === 1)
chk('filledCount counts pending members too', filledCount(t1, [member('t1', 'u1', { status: 'pending' })]) === 2)

// -------------------------------------------------------------- availability

const full = team('t2', { size: 2 })
chk(
  'LISTED IS NOT OPEN: a public team with no free seat is not available',
  availableTeams([full], [member('t2', 'u1')], 'me').length === 0,
  'a full team must not be offered and then reject people',
)
chk(
  'an invite-only team is never listed',
  availableTeams([team('t3', { visibility: 'invite' })], [], 'me').length === 0,
)
chk('your own team is not something you can join', availableTeams([team('t4', { ownerId: 'me' })], [], 'me').length === 0)
chk(
  'a team you are already on is not something you can join',
  availableTeams([team('t5')], [member('t5', 'me')], 'me').length === 0,
)
chk('a public team with a free seat IS available', availableTeams([team('t6')], [], 'me').length === 1)
chk(
  'event scope filters the list',
  availableTeams([team('t7', { eventId: 'e1' }), team('t8', { eventId: 'e2' })], [], 'me', {
    eventId: 'e1',
  }).length === 1,
)

// ------------------------------------------------------- one team per event

const owned = team('t9', { ownerId: 'me', eventId: 'e1' })
chk(
  'owning a team at an event conflicts with joining another there',
  !!conflictForEvent([owned], [], 'me', 'e1'),
)
chk(
  'the limit is PER EVENT, not global — a different event is no conflict',
  !conflictForEvent([owned], [], 'me', 'e2'),
  'owning a class team must not block a hackathon invite',
)
chk(
  'sole owner leaving would DISBAND, and the warning must say so',
  conflictForEvent([owned], [], 'me', 'e1')?.wouldDisband === true,
)
chk(
  'owner with members leaving does NOT disband — it needs a new owner',
  conflictForEvent([owned], [member('t9', 'u1')], 'me', 'e1')?.wouldDisband === false,
)
chk(
  'merely being a member also conflicts',
  !!conflictForEvent([team('t10', { eventId: 'e1' })], [member('t10', 'me')], 'me', 'e1'),
)
chk('myTeams covers both owned and joined', myTeams([owned, team('t11')], [member('t11', 'me')], 'me').length === 2)

// -------------------------------------------------------------- throttling

chk('a fresh pair may request', canRequest([], 't1', 'me').allowed)
chk(
  'you cannot stack a second request while one is pending',
  !canRequest([req()], 't1', 'me').allowed,
)
chk(
  `after ${REQUEST_LIMIT} declines a cooldown starts`,
  afterDecline(req({ attempts: REQUEST_LIMIT })).blockedUntil !== undefined,
)
chk(
  'a decline below the limit starts no cooldown',
  afterDecline(req({ attempts: 1 })).blockedUntil === undefined,
)
const cooling = afterDecline(req({ attempts: REQUEST_LIMIT, status: 'declined' }))
chk('a cooldown blocks further requests', !canRequest([cooling], 't1', 'me').allowed)
chk(
  'the cooldown expires',
  canRequest([cooling], 't1', 'me', Date.now() + COOLDOWN_MS + 1000).allowed,
)
chk(
  'the attempt after the cooldown is the last one',
  afterDecline(req({ attempts: REQUEST_LIMIT + 1 })).exhausted === true,
)
chk(
  'an exhausted pair can never request again',
  !canRequest([req({ status: 'declined', exhausted: true })], 't1', 'me').allowed,
)
chk(
  'INVITES are never throttled — an owner can always invite',
  afterDecline(req({ direction: 'invite', attempts: 9 })).exhausted === undefined,
  'otherwise three unlucky declines permanently block a team from recruiting someone it later wants',
)

// ----------------------------------------------------------------- matches

const yes = (fromId: string, toId: string): Interest => ({ fromId, toId, choice: 'yes' })
chk(
  'one-sided interest is NOT a match',
  deriveMatchesFrom([yes('u1', 'me')], 'me').length === 0,
)
chk('mutual interest IS a match', deriveMatchesFrom([yes('u1', 'me'), yes('me', 'u1')], 'me').length === 1)
chk(
  'a match carries no project — it is a person link',
  !('projectId' in (deriveMatchesFrom([yes('u1', 'me'), yes('me', 'u1')], 'me')[0] as object)),
)
chk(
  'a `later` from them never becomes a match',
  deriveMatchesFrom([{ fromId: 'u1', toId: 'me', choice: 'later' }, yes('me', 'u1')], 'me').length === 0,
)
chk(
  'interestedIn lists people waiting on you, not people you already matched',
  interestedIn([yes('u1', 'me'), yes('u2', 'me'), yes('me', 'u3'), yes('me', 'u2')], 'me').join(',') === 'u1',
)

// Direction matters. A delayed reciprocation has to write THEM -> ME; writing
// ME -> THEM again (the original bug) can never complete a mutual pair.
const mutualNeedsBothDirections = deriveMatchesFrom(
  [yes('me', 'u1'), yes('me', 'u1')],
  'me',
).length
chk(
  'two copies of MY interest never make a match',
  mutualNeedsBothDirections === 0,
  'the demo reciprocation bug: it rewrote my own row instead of theirs',
)

// ------------------------------------------------- thread identity
//
// THE bug that only two real accounts could reveal. A match thread id used to
// be `m_<the other person's id>`, so the two people in one conversation
// computed two different ids and each wrote into a thread the other never
// read. Nothing caught it because every reply in the app was a canned string
// the client injected locally.
const aliceId = '11111111-1111-4111-8111-111111111111'
const bobId = '22222222-2222-4222-8222-222222222222'

chk(
  'both sides of a match name the SAME thread',
  matchThreadId(aliceId, bobId) === matchThreadId(bobId, aliceId),
  `${matchThreadId(aliceId, bobId)} vs ${matchThreadId(bobId, aliceId)}`,
)
chk(
  'a thread id contains both people, so it cannot collide with another pair',
  matchThreadId(aliceId, bobId).includes(aliceId) &&
    matchThreadId(aliceId, bobId).includes(bobId),
)
chk(
  "two different pairs never share a thread",
  matchThreadId(aliceId, bobId) !== matchThreadId(aliceId, '33333333-3333-4333-8333-333333333333'),
)
// The client holds interests in ME_ID space but must still produce the id the
// server wrote, which is why deriveMatchesFrom takes a separate real id.
const localMatch = deriveMatchesFrom([yes('me', bobId), yes(bobId, 'me')], 'me', aliceId)
chk(
  'the client derives the server-side thread id, not one built from "me"',
  localMatch[0]?.id === matchThreadId(aliceId, bobId),
  `got ${localMatch[0]?.id ?? 'nothing'}`,
)
chk(
  'a match still carries the other PERSON, not the thread',
  localMatch[0]?.userId === bobId,
)

// ------------------------------------------------ registration closing soon
{
  const now = new Date(2026, 10, 25, 12).getTime()
  const ev = (id: string, closes: string, domains: string[] = []): CampusEvent => ({
    id, name: id, type: 'hackathon', date: '', location: '', teamsForming: 0,
    registrationClosesOn: closes, domains,
  })
  const events = [
    ev('tomorrow', '2026-11-26'),
    ev('in-a-week', '2026-12-02'),
    ev('yesterday', '2026-11-24'),
    ev('other-field', '2026-11-26', ['arts']),
    ev('other-field-my-team', '2026-11-27', ['arts']),
  ]
  const myTeam = { id: 't1', ownerId: ME_ID, eventId: 'other-field-my-team' } as Team
  const closing = buildNotices({
    teams: [myTeam], members: [], requests: [], interests: [], events, matches: [],
    interestedInYou: [], userById: () => undefined, clusterId: 'code', now,
  }).filter((n) => n.id.startsWith('closing:')).map((n) => n.eventId).sort()
  const opp = (id: string, extra: Partial<Opportunity>): Opportunity => ({
    id, title: id, type: 'perk', org: '', description: '', clusters: [], url: 'https://x', cta: 'Claim', ...extra,
  })
  const day = 86400000
  const oppNotices = buildNotices({
    teams: [], members: [], requests: [], interests: [], events: [], matches: [],
    interestedInYou: [], userById: () => undefined, clusterId: 'code', now,
    opportunities: [
      opp('new', { addedAt: now - 2 * day }),
      opp('old', { addedAt: now - 60 * day }),
      opp('new-other-field', { addedAt: now - day, clusters: ['arts'] }),
      opp('closing', { addedAt: now - 60 * day, closesOn: '2026-11-27' }),
      opp('closed', { addedAt: now - 60 * day, closesOn: '2026-11-20' }),
    ],
  }).map((n) => n.id).sort()
  chk(
    'the bell announces new opportunities in your reach, and ones closing within 3 days',
    oppNotices.join() === ['opp-closing:closing', 'opp:new'].join(),
    oppNotices.join(),
  )
  chk(
    'the bell warns about registration closing within 3 days, in reach or on your team',
    closing.join() === ['other-field-my-team', 'tomorrow'].join(),
    closing.join(),
  )

  // 30 days on the bell for everything, read or not: a stored notice (a
  // teammate left) 10 days ago stays, one 40 days ago is gone
  const logged = (id: number, ago: number) => ({
    id: String(id), kind: 'left' as const, label: 'Bots', actorId: 'u2', teamId: 't9', ts: now - ago * day,
  })
  const kept = buildNotices({
    teams: [], members: [], requests: [], interests: [], events: [], matches: [],
    interestedInYou: [], userById: () => undefined, clusterId: 'code', now,
    logged: [logged(1, 10), logged(2, 40)],
  }).map((n) => n.id)
  chk('notices stay on the bell for 30 days, then drop off', kept.join() === 'log:1', kept.join())
}

let failed = 0
for (const { label, ok, detail } of checks) {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  [${detail}]` : ''}`)
}
console.log(`\n${checks.length - failed}/${checks.length} passed`)
process.exit(failed ? 1 : 0)
