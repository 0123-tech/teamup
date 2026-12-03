/**
 * Application state, backed entirely by Postgres.
 *
 * Every row below — profiles, teams, rosters, handshakes, swipes, bookmarks,
 * threads, messages — arrives from the API and is written back through it.
 * There is NO seeded cohort and no in-memory fallback: the app starts empty,
 * `GET /api/state` fills it in one round trip at boot, and each mutation
 * returns the server's authoritative copy of everything it touched.
 *
 * That replaced a store that merged real rows with 14 client-side sample
 * students, which cost an "is this a fixture?" branch on every write path and
 * made the server only half-authoritative.
 *
 * v2 model (docs/team-model.md): ONE `Team` type whoever owns it, roster rows
 * in `members`, a two-sided `JoinRequest` handshake, and `Interest` swipes
 * whose mutual 'yes' is a Match between two PEOPLE.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  type ReactNode,
} from 'react'
import * as backend from '../api/client'
import { stopPushForThisDevice } from '../push'
import { BLANK_ME, ICEBREAKERS, ME_ID } from '../data/seed'
import {
  afterDecline,
  availableTeams,
  canRequest,
  conflictForEvent,
  deriveMatchesFrom,
  interestedIn,
  myTeams as myTeamsOf,
  spotsOf,
  type EventConflict,
  type RequestGate,
  type Spot,
} from '../logic/teams'
import type {
  CampusEvent,
  FindScope,
  GroupChat,
  Interest,
  JoinRequest,
  LoggedNotice,
  Match,
  Message,
  Opportunity,
  ProjectType,
  Team,
  TeamMember,
  TeamVisibility,
  Thread,
  User,
} from '../types'

interface State {
  me: User
  /**
   * The signed-in user's REAL id. `me.id` stays ME_ID so every component can
   * keep comparing against it, but match threads are named from both real ids
   * in sorted order, so that name has to be available somewhere.
   */
  myId: string
  users: User[]
  events: CampusEvent[]
  /** the curated opportunities catalog, from the same GET /api/events */
  opportunities: Opportunity[]

  // ------------------------------------------------------------- v2 teams
  /** every team in view, whoever owns it. ONE type for all of them. */
  teams: Team[]
  /** roster rows; the owner is implicit and never stored here */
  members: TeamMember[]
  /** the two-sided handshake, in both directions, plus throttle state */
  requests: JoinRequest[]
  /** which of my teams MyCourt is showing */
  activeTeamId: string

  // --------------------------------------------------------- v2 discovery
  /**
   * Swipes. 'yes' both ways = a match. 'later' is MY demote of someone and
   * never reaches them. Replaces v1's Draft records, which conflated "wants
   * to connect" with "wants you on their roster".
   */
  interests: Interest[]
  /** private bookmark list. Not a signal, not a handshake, nobody sees it. */
  saved: string[]
  /** people I've blocked. The server hides the pair from each other; this
   *  list is what Settings shows to unblock. */
  blocked: string[]

  /** chat threads I belong to, as the server has them */
  threads: Thread[]
  messages: Message[]
  /** group threads, projected from `threads` — see syncState */
  groups: GroupChat[]
  findScope: FindScope
  /** the team-creation overlay; eventId prefills the event beat */
  courtFlow: { open: boolean; eventId?: string }
  seenMatchIds: string[]
  repliedThreads: string[]
  /**
   * ms each thread was last read. Stored server-side (thread_reads) and
   * synced; it used to live here alone, so a reload forgot it and every old
   * message came back as unread.
   */
  readAt: Record<string, number>
  /** ms the notification bell was last opened; server-side, like readAt */
  noticesSeenAt: number
  /** bell notices for departures, disbands, hand-overs (server notice_log) */
  logged: LoggedNotice[]
  profilePromptDismissed: boolean
  /**
   * 'unavailable' is a dead end by design. With no sample cohort there is
   * nothing to show without the API, so the app says so instead of inventing
   * a campus — which is exactly the ambiguity the samples created.
   */
  backend: 'checking' | 'live' | 'unavailable'
  hydrated: boolean
}

/** empty. Everything real arrives from GET /api/state. */
/**
 * "Come back later" on the profile nudge.
 *
 * Per-device, so it lives in localStorage rather than on the user: it is a
 * UI preference about one browser, not a fact about the account, and giving
 * it a column would mean dismissing it on a laptop also dismissed it on a
 * phone. It used to be in memory only, which made "come back later" mean
 * "come back on the next reload".
 */
const DISMISS_KEY = 'teamup.profilePrompt.dismissed'
const readDismissed = (): boolean => {
  // Safari private mode throws on ACCESS, not on use
  try {
    return window.localStorage.getItem(DISMISS_KEY) === '1'
  } catch {
    return false
  }
}
const rememberDismissed = () => {
  try {
    window.localStorage.setItem(DISMISS_KEY, '1')
  } catch {
    // a dismissal we can't store just comes back next load; nothing breaks
  }
}

const initialState: State = {
  me: BLANK_ME,
  myId: '',
  users: [],
  events: [],
  opportunities: [],
  teams: [],
  members: [],
  requests: [],
  activeTeamId: '',
  interests: [],
  saved: [],
  blocked: [],
  threads: [],
  messages: [],
  groups: [],
  findScope: { kind: 'all' },
  courtFlow: { open: false },
  seenMatchIds: [],
  repliedThreads: [],
  readAt: {},
  // Infinity until the server says otherwise: nothing reads as unread before
  // the first sync, rather than everything for a split second
  noticesSeenAt: Number.POSITIVE_INFINITY,
  logged: [],
  profilePromptDismissed: readDismissed(),
  backend: 'checking',
  hydrated: false,
}

export interface NewTeam {
  name: string
  type: ProjectType
  size: number
  roles: string[]
  ownerRole?: string
  visibility: TeamVisibility
  eventId?: string
  classCode?: string
  deadline?: string
  blurb?: string
}

export type TeamPatch = Partial<Omit<Team, 'id' | 'ownerId'>>

type Action =
  | { type: 'updateMe'; patch: Partial<User> }
  | { type: 'setInterest'; userId: string; choice: Interest['choice'] | null }
  | { type: 'toggleSaved'; userId: string }
  | { type: 'setBlocked'; userId: string; blocked: boolean }
  | { type: 'createTeam'; team: Team }
  | { type: 'updateTeam'; id: string; patch: TeamPatch }
  | { type: 'disbandTeam'; id: string }
  | { type: 'transferOwnership'; teamId: string; userId: string }
  | { type: 'leaveTeam'; teamId: string }
  | { type: 'openRequest'; request: JoinRequest }
  | { type: 'answerRequest'; id: string; accept: boolean }
  | { type: 'rescindInvite'; id: string }
  | { type: 'withdrawRequest'; id: string }
  | { type: 'assignSpot'; teamId: string; userId: string; roleLabel: string }
  | { type: 'removeMember'; teamId: string; userId: string }
  | { type: 'setActiveTeam'; id: string }
  | { type: 'setScope'; scope: FindScope }
  | { type: 'openCourtFlow'; eventId?: string }
  | { type: 'closeCourtFlow' }
  | { type: 'send'; message: Message }
  /** swap an optimistic message for the stored one the server returned */
  | { type: 'confirmMessage'; tempId: string; message: Message }
  | { type: 'markReplied'; matchId: string }
  | { type: 'markMatchSeen'; matchId: string }
  | { type: 'markThreadRead'; threadId: string; at?: number }
  | { type: 'markNoticesSeen'; at?: number }
  | { type: 'removeFromGroup'; groupId: string; userId: string }
  | { type: 'messageStatus'; id: string; status: 'sending' | 'failed' }
  | { type: 'mergeUsers'; users: User[] }
  | { type: 'dismissProfilePrompt' }
  | { type: 'setBackend'; backend: State['backend'] }
  | { type: 'hydrate'; me?: User; users?: User[]; events?: CampusEvent[]; opportunities?: Opportunity[] }
  /**
   * Replace all team/discovery rows with the server's copy. Every mutation
   * returns the full state, so the client never has to reconcile a diff — the
   * server is the authority and this is simply what it says.
   */
  | { type: 'syncState'; state: backend.TeamState }

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'updateMe':
      return { ...state, me: { ...state.me, ...action.patch, id: state.me.id } }

    case 'setInterest': {
      // one row per (me → them); choosing again replaces, null clears
      const rest = state.interests.filter(
        (i) => !(i.fromId === ME_ID && i.toId === action.userId),
      )
      return {
        ...state,
        interests: action.choice
          ? [...rest, { fromId: ME_ID, toId: action.userId, choice: action.choice }]
          : rest,
      }
    }

    case 'setBlocked': {
      if (!action.blocked) return { ...state, blocked: state.blocked.filter((id) => id !== action.userId) }
      // Gone from everything at once, ahead of the server: out of discovery
      // (openToJoin is what every discovery screen reads), no swipes either
      // way, no bookmark, no 1:1. syncState then lands the server's version.
      const other = (t: Thread) => t.kind === 'match' && t.memberIds.includes(action.userId)
      const gone = new Set(state.threads.filter(other).map((t) => t.id))
      return {
        ...state,
        blocked: [...new Set([...state.blocked, action.userId])],
        users: state.users.map((u) => (u.id === action.userId ? { ...u, openToJoin: false } : u)),
        interests: state.interests.filter((i) => i.fromId !== action.userId && i.toId !== action.userId),
        saved: state.saved.filter((id) => id !== action.userId),
        threads: state.threads.filter((t) => !gone.has(t.id)),
        messages: state.messages.filter((m) => !gone.has(m.matchId) && m.fromId !== action.userId),
      }
    }

    case 'toggleSaved':
      return {
        ...state,
        saved: state.saved.includes(action.userId)
          ? state.saved.filter((id) => id !== action.userId)
          : [...state.saved, action.userId],
      }

    case 'createTeam':
      return {
        ...state,
        teams: [...state.teams, action.team],
        activeTeamId: action.team.id,
      }

    case 'updateTeam':
      return {
        ...state,
        teams: state.teams.map((t) => (t.id === action.id ? { ...t, ...action.patch } : t)),
      }

    case 'disbandTeam':
      // the team and every trace of it: roster, handshakes, its chat thread
      return {
        ...state,
        teams: state.teams.filter((t) => t.id !== action.id),
        members: state.members.filter((m) => m.teamId !== action.id),
        requests: state.requests.filter((r) => r.teamId !== action.id),
        activeTeamId: state.activeTeamId === action.id ? '' : state.activeTeamId,
      }

    case 'transferOwnership': {
      const team = state.teams.find((t) => t.id === action.teamId)
      if (!team) return state
      // the new owner vacates their seat; the old owner takes it, keeping the
      // roster the same size instead of silently losing a person
      const theirRow = state.members.find(
        (m) => m.teamId === team.id && m.userId === action.userId,
      )
      return {
        ...state,
        teams: state.teams.map((t) =>
          t.id === team.id ? { ...t, ownerId: action.userId } : t,
        ),
        members: [
          ...state.members.filter(
            (m) => !(m.teamId === team.id && m.userId === action.userId),
          ),
          {
            teamId: team.id,
            userId: team.ownerId,
            roleLabel: theirRow?.roleLabel ?? team.ownerRole ?? 'Teammate',
            status: 'confirmed' as const,
          },
        ],
      }
    }

    case 'leaveTeam':
      return {
        ...state,
        members: state.members.filter(
          (m) => !(m.teamId === action.teamId && m.userId === ME_ID),
        ),
        requests: state.requests.filter(
          (r) => !(r.teamId === action.teamId && r.userId === ME_ID),
        ),
      }

    case 'openRequest':
      return { ...state, requests: [...state.requests, action.request] }

    case 'rescindInvite':
      return { ...state, requests: state.requests.filter((r) => r.id !== action.id) }

    case 'withdrawRequest':
      return {
        ...state,
        requests: state.requests.map((r) =>
          r.id === action.id && r.status === 'pending' ? { ...r, status: 'withdrawn' as const } : r,
        ),
      }

    case 'answerRequest': {
      const request = state.requests.find((r) => r.id === action.id)
      if (!request || request.status !== 'pending') return state
      if (!action.accept) {
        return {
          ...state,
          requests: state.requests.map((r) => (r.id === request.id ? afterDecline(r) : r)),
        }
      }
      // accepted by the other side: both have now agreed, so confirmed
      const already = state.members.some(
        (m) => m.teamId === request.teamId && m.userId === request.userId,
      )
      return {
        ...state,
        requests: state.requests.map((r) =>
          r.id === request.id ? { ...r, status: 'accepted' as const } : r,
        ),
        members: already
          ? state.members.map((m) =>
              m.teamId === request.teamId && m.userId === request.userId
                ? { ...m, status: 'confirmed' as const }
                : m,
            )
          : [
              ...state.members,
              {
                teamId: request.teamId,
                userId: request.userId,
                roleLabel: request.roleLabel,
                status: 'confirmed' as const,
              },
            ],
      }
    }

    case 'assignSpot':
      // drag-to-assign among people ALREADY on the roster. Recruiting is
      // formal in v2, so this only ever relabels, never adds.
      return {
        ...state,
        members: state.members.map((m) =>
          m.teamId === action.teamId && m.userId === action.userId
            ? { ...m, roleLabel: action.roleLabel }
            : m,
        ),
      }

    case 'removeMember':
      return {
        ...state,
        members: state.members.filter(
          (m) => !(m.teamId === action.teamId && m.userId === action.userId),
        ),
      }

    case 'setActiveTeam':
      return { ...state, activeTeamId: action.id }
    case 'setScope':
      return { ...state, findScope: action.scope }
    case 'openCourtFlow':
      return { ...state, courtFlow: { open: true, eventId: action.eventId } }
    case 'closeCourtFlow':
      return { ...state, courtFlow: { open: false } }
    case 'send':
      return { ...state, messages: [...state.messages, action.message] }
    case 'confirmMessage':
      return {
        ...state,
        messages: state.messages.map((m) =>
          m.id === action.tempId ? action.message : m,
        ),
      }
    case 'markReplied':
      return { ...state, repliedThreads: [...state.repliedThreads, action.matchId] }
    case 'markMatchSeen':
      return { ...state, seenMatchIds: [...state.seenMatchIds, action.matchId] }
    case 'markThreadRead': {
      // Never earlier than the newest message in the thread: message times
      // are the server's, and a phone clock running behind would otherwise
      // leave the message you're looking at counted as unread.
      const newest = Math.max(
        0,
        ...state.messages.filter((m) => m.matchId === action.threadId).map((m) => m.ts),
      )
      const at = Math.max(action.at ?? Date.now(), newest, state.readAt[action.threadId] ?? 0)
      return { ...state, readAt: { ...state.readAt, [action.threadId]: at } }
    }
    case 'mergeUsers': {
      const fresh = new Map(action.users.map((u) => [u.id, u]))
      return {
        ...state,
        users: [...state.users.map((u) => fresh.get(u.id) ?? u), ...action.users.filter((u) => !state.users.some((x) => x.id === u.id))],
      }
    }
    case 'messageStatus':
      return {
        ...state,
        messages: state.messages.map((m) => (m.id === action.id ? { ...m, status: action.status } : m)),
      }
    case 'removeFromGroup':
      return {
        ...state,
        groups: state.groups.map((g) =>
          g.id === action.groupId ? { ...g, memberIds: g.memberIds.filter((id) => id !== action.userId) } : g,
        ),
        threads: state.threads.map((t) =>
          t.id === action.groupId ? { ...t, memberIds: t.memberIds.filter((id) => id !== action.userId) } : t,
        ),
      }
    case 'markNoticesSeen':
      return {
        ...state,
        noticesSeenAt: Math.max(action.at ?? Date.now(), Number.isFinite(state.noticesSeenAt) ? state.noticesSeenAt : 0),
      }
    case 'dismissProfilePrompt':
      return { ...state, profilePromptDismissed: true }
    case 'setBackend':
      return { ...state, backend: action.backend }
    case 'hydrate':
      return {
        ...state,
        me: action.me ? { ...action.me, id: ME_ID } : state.me,
        myId: action.me?.id ?? state.myId,
        users: action.users ?? state.users,
        events: action.events ?? state.events,
        opportunities: action.opportunities ?? state.opportunities,
        hydrated: true,
      }
    case 'syncState': {
      const next = action.state
      // The server's copy, verbatim. There is nothing local to preserve any
      // more: when sample teams and seeded swipes lived here, this had to
      // merge them back in, and the fallbacks resurrected rows the user had
      // just deleted (an unsaved bookmark, an un-demoted person) the moment
      // the next sync landed.
      return {
        ...state,
        teams: next.teams,
        members: next.members,
        requests: next.requests,
        interests: next.interests,
        saved: next.saved,
        threads: next.threads,
        // Verbatim, plus your own messages the server doesn't have YET
        // (sending, or failed and waiting on a retry). They aren't rows to
        // resurrect, they're in flight, and a sync landing mid-send would
        // otherwise make a message vanish from under your thumb.
        messages: [
          ...next.messages,
          ...state.messages.filter((m) => m.status && !next.messages.some((n) => n.id === m.id)),
        ],
        // The one exception to "verbatim": read marks only move forward, so
        // keep whichever is later. A sync that left before this tab's mark
        // reached the server would otherwise un-read a thread on screen.
        readAt: mergeLater(state.readAt, next.readAt ?? {}),
        noticesSeenAt:
          next.noticesSeenAt === undefined
            ? state.noticesSeenAt
            : Number.isFinite(state.noticesSeenAt)
              ? Math.max(state.noticesSeenAt, next.noticesSeenAt)
              : next.noticesSeenAt,
        logged: next.logged ?? state.logged,
        blocked: next.blocked ?? state.blocked,
        groups: next.threads
          .filter((t) => t.kind === 'group')
          .map((t) => ({
            id: t.id,
            name: t.name ?? 'Group',
            imageHue: t.imageHue ?? 0,
            // the client's shape lists everyone BUT me
            memberIds: t.memberIds.filter((id) => id !== ME_ID),
            createdBy: t.createdBy ?? ME_ID,
          })),
      }
    }
    default:
      return state
  }
}

const mergeLater = (a: Record<string, number>, b: Record<string, number>): Record<string, number> => {
  const out = { ...a }
  for (const [k, v] of Object.entries(b)) out[k] = Math.max(out[k] ?? 0, v)
  return out
}

/**
 * Unread per thread. "Unread" = messages FROM SOMEONE ELSE since the last
 * time the thread was open. A confirmed teammate you've never opened is worth
 * one nudge, which is what the NEW pill shows.
 */
export function deriveUnread(state: State, matches: Match[]): Record<string, number> {
  const counts: Record<string, number> = {}
  const incomingSinceRead = (threadId: string) => {
    const since = state.readAt[threadId] ?? 0
    return state.messages.filter(
      (m) => m.matchId === threadId && m.fromId !== ME_ID && m.ts > since,
    ).length
  }
  for (const match of matches) {
    const unread = incomingSinceRead(match.id)
    if (unread > 0) {
      counts[match.id] = unread
      continue
    }
    const untouched =
      !state.readAt[match.id] && !state.messages.some((m) => m.matchId === match.id)
    if (untouched) counts[match.id] = 1
  }
  for (const group of state.groups) {
    const unread = incomingSinceRead(group.id)
    if (unread > 0) counts[group.id] = unread
  }
  return counts
}

interface StoreApi {
  state: State
  /** mutual-interest connections. People, not roster seats. */
  matches: Match[]
  /**
   * Every 1:1 conversation: your matches, plus the chats an invite starts with
   * someone you never matched. Matches stay their own list because they mean
   * something more (the celebration, group-chat eligibility).
   */
  directs: Match[]
  /** people who said yes to you first — these float to the top of Find */
  interestedInYou: string[]
  /** people you sent to the back of the grid */
  deprioritized: string[]
  /** everyone you share a team with, owners included, across ALL your teams */
  teammateIds: string[]
  userById: (id: string) => User | undefined
  updateMe: (patch: Partial<User>) => void
  /** awaits the server; rejects on failure and changes nothing locally */
  saveProfile: (patch: Partial<User>) => Promise<void>

  // ------------------------------------------------------------- discovery
  /** say yes (connect) or later (demote); null clears the choice */
  setInterest: (userId: string, choice: Interest['choice'] | null) => void
  /** private bookmark. Needs no team and tells nobody. */
  toggleSaved: (userId: string) => void
  /** delete the account for good; needs an authenticator code if enrolled */
  deleteAccount: (totp?: string) => Promise<void>
  /** block or unblock. They're never told. */
  setBlocked: (userId: string, blocked: boolean) => void
  /**
   * Awaits the server, so the sheet can say it was sent or show the error.
   * Resolves to `apply`, which lands the result on screen: called when the
   * sheet closes, because a block removes the very chat the sheet is open
   * over, and applying it at once unmounted the "Report sent" confirmation.
   */
  report: (input: backend.ReportInput) => Promise<() => void>

  // ----------------------------------------------------------------- teams
  /** teams you own or are on */
  myTeams: Team[]
  activeTeam: Team | null
  /** the non-owner seats of the active team, in order */
  activeSpots: Spot[]
  teamById: (id: string) => Team | undefined
  rosterOf: (teamId: string) => TeamMember[]
  /** public teams with a seat free, optionally scoped to an event or class */
  availableTeams: (scope?: { eventId?: string; classCode?: string }) => Team[]
  createTeam: (team: NewTeam) => string
  updateTeam: (id: string, patch: TeamPatch) => void
  disbandTeam: (id: string) => void
  transferOwnership: (teamId: string, userId: string) => void
  leaveTeam: (teamId: string) => void
  setActiveTeam: (id: string) => void
  assignSpot: (teamId: string, userId: string, roleLabel: string) => void
  removeMember: (teamId: string, userId: string) => void

  // ------------------------------------------------------------ handshakes
  /** ask to join someone's public team */
  requestJoin: (teamId: string, roleLabel: string) => void
  /** owner invites someone — allowed even if they're out of requests */
  inviteToTeam: (teamId: string, userId: string, roleLabel: string) => void
  /** `leaveTeamId` confirms moving off your team at the same event */
  answerRequest: (id: string, accept: boolean, leaveTeamId?: string) => void
  /** owner takes back an unanswered invite */
  rescindInvite: (id: string) => void
  /** take back my own pending request to join */
  withdrawRequest: (id: string) => void
  /** may this person ask this team right now, and why not */
  requestGate: (teamId: string) => RequestGate
  /** my outstanding ask for a team, if any */
  myRequestFor: (teamId: string) => JoinRequest | undefined
  /** pending asks from others for a team I own */
  incomingRequests: (teamId: string) => JoinRequest[]
  /**
   * What joining this event would cost me — one team per event, so it names
   * the team I'd leave and whether leaving destroys it.
   */
  eventConflict: (eventId?: string, exceptTeamId?: string) => EventConflict | undefined

  setScope: (scope: FindScope) => void
  toggleOpenToJoin: () => void
  openCourtFlow: (eventId?: string) => void
  closeCourtFlow: () => void
  /**
   * Group chats are server rows, so creating one is a round trip and the id
   * comes back from it. It used to be minted locally and the whole group
   * disappeared on reload.
   *
   * You can only add people you've matched with or share a team with — the
   * picker used to list every account on campus, which meant a stranger
   * could be put in a thread and messaged without ever connecting.
   */
  createGroup: (name: string, memberIds: string[], imageHue: number) => Promise<string | null>
  addToGroup: (groupId: string, userIds: string[]) => void
  leaveGroup: (groupId: string) => void
  /** admin only (groupAdmin); the server refuses anyone else */
  removeFromGroup: (groupId: string, userId: string) => void
  /** @see createGroup — people you may put in a group chat */
  connections: string[]
  sendGroupMessage: (groupId: string, text: string) => void
  sendMessage: (threadId: string, text: string) => void
  /** sends a failed message again, under the same id */
  retryMessage: (id: string) => void
  /** ask for 4s live updates while on (an open chat); balanced on/off */
  setLiveFast: (on: boolean) => void
  /** fetch now instead of at the next 30s tick (opening the Chat tab) */
  catchUp: () => void
  markMatchSeen: (matchId: string) => void
  unreadByThread: Record<string, number>
  unreadTotal: number
  markThreadRead: (threadId: string) => void
  /** stamps the bell seen; the unread count is measured against it */
  markNoticesSeen: () => void
  dismissProfilePrompt: () => void
  /** email a one-time code; call before `signIn` */
  requestCode: (email: string) => Promise<void>
  /**
   * `totp` is only wanted by accounts with an authenticator. The way to find
   * out is to try without it: a rejection where `needsTotp(err)` is true
   * means post again with the code, and the emailed code stays valid.
   */
  signIn: (name: string, email: string, code: string, totp?: string) => Promise<void>
  signOut: () => Promise<void>
  /** enrol an authenticator app — the server generates and holds the secret */
  beginTotp: () => Promise<backend.TotpEnrollment>
  confirmTotp: (code: string) => Promise<void>
  disableTotp: (code: string) => Promise<void>
  icebreakers: (userId: string) => string[]
}

const StoreContext = createContext<StoreApi | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState)
  const stateRef = useRef(state)
  stateRef.current = state

  const probe = useRef<Promise<boolean> | null>(null)
  const backendReady = useCallback(async () => {
    probe.current ??= backend.probeBackend().then((st) => st === 'ready')
    return probe.current
  }, [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const ready = await backendReady()
      if (cancelled) return
      if (!ready) {
        dispatch({ type: 'setBackend', backend: 'unavailable' })
        return
      }
      dispatch({ type: 'setBackend', backend: 'live' })
      try {
        // Always ask, not only when a token is stored: on the web the session
        // is a cookie, and a cleared localStorage used to send a signed-in
        // student back to the sign-in screen (QA audit). GET /api/auth answers
        // `{ user: null }` when there's no session, so asking costs nothing.
        const me = await backend.getSession()
        const [users, catalog, teamState] = await Promise.all([
          me ? backend.fetchUsers() : Promise.resolve([]),
          backend.fetchEvents(),
          me ? backend.fetchState() : Promise.resolve(undefined),
        ])
        if (cancelled) return
        dispatch({ type: 'hydrate', me: me ?? undefined, users, ...catalog })
        // teams, roster, handshakes, swipes, bookmarks, threads and messages
        if (teamState) dispatch({ type: 'syncState', state: teamState })
      } catch (err) {
        // The app has nothing to show without this, so it must not look
        // signed-in-and-empty: that is indistinguishable from "nobody is
        // here", which is a very different thing to tell a student.
        console.error('[teamup] could not load state', err)
        dispatch({ type: 'setBackend', backend: 'unavailable' })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [backendReady])

  const userById = useCallback(
    (id: string) =>
      id === ME_ID ? stateRef.current.me : stateRef.current.users.find((u) => u.id === id),
    [],
  )

  const persistMe = useCallback((patch: Partial<User>) => {
    if (stateRef.current.backend !== 'live') return
    const body = { ...patch }
    // A photo upload is a blob: URL pointing at this tab's memory — storing it
    // would persist a link that's dead on the next load.
    if (body.photoUrl?.startsWith('blob:')) delete body.photoUrl
    backend.saveProfile(body).catch((err: unknown) => {
      console.error('[teamup] profile save failed', err)
    })
  }, [])

  /**
   * Write-through for every team mutation.
   *
   * The reducer updates locally first so the UI never waits on a round trip,
   * then the server's authoritative copy replaces it. The server is the one
   * enforcing the rules, so when the two disagree the server wins — including
   * when it REJECTS the action, in which case we re-sync to undo the
   * optimistic change rather than leave the UI showing something that didn't
   * happen.
   */
  /**
   * Writes in flight, and a counter of writes started. The live poll below
   * reads both: a poll answer that left before a write must not land after
   * it, or it would undo the optimistic change on screen until the next one.
   */
  const writes = useRef({ inFlight: 0, seq: 0 })

  const persist = useCallback(
    async (op: () => Promise<backend.TeamState>, label: string) => {
      if (stateRef.current.backend !== 'live') return
      writes.current.inFlight++
      writes.current.seq++
      try {
        dispatch({ type: 'syncState', state: await op() })
      } catch (err) {
        console.error(`[teamup] ${label} failed`, err)
        try {
          dispatch({ type: 'syncState', state: await backend.fetchState() })
        } catch {
          // offline as well as rejected; the local state stands until reload
        }
        // No rethrow: every caller fires this with `void`, so a rethrow was an
        // unhandled rejection on every refused write (a full team, a throttled
        // request, a deleted account). The re-sync above IS the handling.
      } finally {
        writes.current.inFlight--
      }
    },
    [],
  )

  /**
   * LIVE UPDATES, by polling (QA audit H1).
   *
   * Nothing used to arrive while you sat on a screen: a message, an invite or
   * a new teammate showed up on the next reload. There's no push channel
   * here (Neon's http driver can't LISTEN, and a realtime service is another
   * vendor), so the app asks: every 4s while a conversation is open, every
   * 15s otherwise, at once on coming back to the tab or back online, and
   * never while the tab is hidden. It's the same GET /api/state the app boots
   * from, so there is no new route (the function cap) and nothing new to
   * keep consistent.
   *
   * An answer is thrown away if a write started after it was asked for; an
   * identical answer is dropped without a re-render.
   */
  const liveFast = useRef(0)
  const lastPoll = useRef(0)
  const lastUsers = useRef(0)
  const polling = useRef(false)
  const lastJson = useRef('')
  const refresh = useCallback(async (withUsers: boolean) => {
    const s = stateRef.current
    if (s.backend !== 'live' || !s.me.email || polling.current || writes.current.inFlight > 0) return
    polling.current = true
    const seq = writes.current.seq
    try {
      const [next, users] = await Promise.all([
        backend.fetchState(),
        withUsers ? backend.fetchUsers() : Promise.resolve(null),
      ])
      lastPoll.current = Date.now()
      if (users) lastUsers.current = Date.now()
      if (writes.current.inFlight > 0 || writes.current.seq !== seq) return
      // merged, not replaced: a class scope's extra people would vanish
      if (users) dispatch({ type: 'mergeUsers', users })
      const json = JSON.stringify(next)
      if (json === lastJson.current) return
      lastJson.current = json
      dispatch({ type: 'syncState', state: next })
    } catch {
      // offline or a blip: the next tick tries again
    } finally {
      polling.current = false
    }
  }, [])
  useEffect(() => {
    const tick = () => {
      if (document.hidden) return
      // 30s idle, not 15: the idle poll was over half of all function calls,
      // and Vercel Hobby caps those at 1M a month (scripts/load-test.ts).
      // Chat keeps 4s because a reply arriving late is what people notice.
      const every = liveFast.current > 0 ? 4_000 : 30_000
      // new accounts appear in the people list once a minute
      if (Date.now() - lastPoll.current >= every) void refresh(Date.now() - lastUsers.current >= 60_000)
    }
    const wake = () => {
      if (!document.hidden) void refresh(true)
    }
    const timer = window.setInterval(tick, 2_000)
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('online', wake)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('online', wake)
    }
  }, [refresh])
  /**
   * A class scope fetches that class's own pool (QA audit H5). The people
   * list is the 200 most recently active on campus, so in a big class a
   * quieter classmate fell outside it and Find said the class was empty while
   * GET /api/users?class= had them all along.
   */
  const scopedClass = state.findScope.kind === 'class' ? state.findScope.id : undefined
  useEffect(() => {
    if (!scopedClass || state.backend !== 'live') return
    let cancelled = false
    backend
      .fetchUsers({ classCode: scopedClass })
      .then((users) => {
        if (!cancelled) dispatch({ type: 'mergeUsers', users })
      })
      .catch((err: unknown) => console.error('[teamup] class pool failed', err))
    return () => {
      cancelled = true
    }
  }, [scopedClass, state.backend])

  // Opening the Chat tab used to show what the last 30s poll knew: a message
  // sent just after it arrived up to 30s late, list and badge both
  // (check:trio caught it). One fetch on arrival, not a faster poll.
  const catchUp = useCallback(() => void refresh(false), [refresh])

  /** a screen that wants faster updates while it's open (an open chat) */
  const setLiveFast = useCallback((on: boolean) => {
    liveFast.current = Math.max(0, liveFast.current + (on ? 1 : -1))
    // and catch up right away rather than at the next slow tick
    if (on) void refresh(false)
  }, [refresh])

  /**
   * Step 1 of sign-in. Separate from `signIn` because the emailed code has to
   * exist before there is anything to sign in with, and because asking for a
   * new code must not look like a failed attempt.
   */
  const requestCode = useCallback(async (email: string) => {
    if (!(await backendReady())) {
      dispatch({ type: 'setBackend', backend: 'unavailable' })
      throw new backend.ApiError(0, 'Can’t reach TeamUp right now.')
    }
    await backend.requestEmailCode(email)
  }, [backendReady])

  const signIn = useCallback(
    async (name: string, email: string, code: string, totp?: string) => {
      // No local sign-in. It used to fall back to setting a name on the
      // in-memory profile, which looked like signing in and created no
      // account — there was seeded data behind it, so the difference was
      // invisible until nothing you did survived a refresh.
      if (!(await backendReady())) {
        dispatch({ type: 'setBackend', backend: 'unavailable' })
        throw new backend.ApiError(0, 'Can’t reach TeamUp right now.')
      }
      dispatch({ type: 'setBackend', backend: 'live' })
      const me = await backend.signIn(name, email, code, totp)
      dispatch({ type: 'hydrate', me })
      try {
        const [users, teamState] = await Promise.all([backend.fetchUsers(), backend.fetchState()])
        dispatch({ type: 'hydrate', me, users })
        dispatch({ type: 'syncState', state: teamState })
      } catch {
        // the pool can wait; being signed in is the part that mattered
      }
    },
    [backendReady],
  )

  /** rejects with the server's reason (a wrong code); reloads on success */
  const deleteAccount = useCallback(async (totp?: string) => {
    await backend.deleteAccount(totp)
    window.location.reload()
  }, [])

  const signOut = useCallback(async () => {
    // before the session goes: forgetting the device needs it, and a phone
    // that kept its token would keep showing this account's chats
    await stopPushForThisDevice()
    if (stateRef.current.backend === 'live') await backend.signOut().catch(() => {})
    window.location.reload()
  }, [])

  const setInterest = useCallback(
    (userId: string, choice: Interest['choice'] | null) => {
      dispatch({ type: 'setInterest', userId, choice })
      // The server decides whether this completes a match and creates the
      // thread if it does, so the reply is the authority on both. Nothing
      // simulates the other side any more — a match needs a real second
      // person to say yes.
      void persist(() => backend.setInterest(userId, choice), 'setInterest')
    },
    [persist],
  )

  /**
   * Pure-dispatch callbacks, memoised ONCE.
   *
   * These must have stable identities because components put them in
   * useEffect dependency arrays. Defining them inside the `api` useMemo
   * (which depends on `state`) gave them a new identity on every state
   * change, and Chat's mark-as-read effect then looped forever:
   *
   *   effect → dispatch(readAt = Date.now()) → new state → new api object
   *   → new markThreadRead → effect → …
   *
   * `Date.now()` guarantees the state object differs each time, so nothing
   * ever broke the cycle. It froze the tab whenever a thread was open.
   */
  // Both stay pure-dispatch from the effect's point of view: the network
  // call reads nothing from render scope, so the identity is fixed for good.
  const markThreadRead = useCallback((threadId: string) => {
    dispatch({ type: 'markThreadRead', threadId })
    if (stateRef.current.backend !== 'live') return
    backend
      .markRead(threadId)
      .then(({ readAt }) => dispatch({ type: 'markThreadRead', threadId, at: readAt }))
      .catch((err: unknown) => console.error('[teamup] mark read failed', err))
  }, [])
  const markNoticesSeen = useCallback(() => {
    dispatch({ type: 'markNoticesSeen' })
    if (stateRef.current.backend !== 'live') return
    backend
      .markNoticesSeen()
      .then(({ noticesSeenAt }) => dispatch({ type: 'markNoticesSeen', at: noticesSeenAt }))
      .catch((err: unknown) => console.error('[teamup] mark notices seen failed', err))
  }, [])
  const markMatchSeen = useCallback((matchId: string) => {
    dispatch({ type: 'markMatchSeen', matchId })
  }, [])
  const setScope = useCallback((scope: FindScope) => {
    dispatch({ type: 'setScope', scope })
  }, [])
  const toggleSaved = useCallback(
    (userId: string) => {
      // read the CURRENT value from the ref: this callback is stable, so it
      // must not close over a render-time copy of `saved`
      const nowSaved = !stateRef.current.saved.includes(userId)
      dispatch({ type: 'toggleSaved', userId })
      void persist(() => backend.setSaved(userId, nowSaved), 'toggleSaved')
    },
    [persist],
  )
  const setBlocked = useCallback(
    (userId: string, blocked: boolean) => {
      dispatch({ type: 'setBlocked', userId, blocked })
      void persist(() => backend.setBlocked(userId, blocked), 'setBlocked').then(() => {
        // an unblock brings them back to Find, which the people list (polled
        // once a minute) won't do on its own until then
        if (!blocked) backend.fetchUsers().then((users) => dispatch({ type: 'mergeUsers', users })).catch(() => {})
      })
    },
    [persist],
  )
  const report = useCallback(async (input: backend.ReportInput) => {
    const next = await backend.sendReport(input)
    return () => {
      if (input.block) dispatch({ type: 'setBlocked', userId: input.userId, blocked: true })
      dispatch({ type: 'syncState', state: next })
    }
  }, [])
  const setActiveTeam = useCallback((id: string) => {
    dispatch({ type: 'setActiveTeam', id })
  }, [])
  const dismissProfilePrompt = useCallback(() => {
    rememberDismissed()
    dispatch({ type: 'dismissProfilePrompt' })
  }, [])
  const openCourtFlow = useCallback((eventId?: string) => {
    dispatch({ type: 'openCourtFlow', eventId })
  }, [])
  const closeCourtFlow = useCallback(() => {
    dispatch({ type: 'closeCourtFlow' })
  }, [])

  /**
   * Optimistic insert, then the stored row replaces it.
   *
   * `toUserId` is gone from the signature: it existed so a sample person
   * could "reply" from a canned string after 1.4 seconds, which wrote fiction
   * into the thread as though someone had typed it. Replies come from people
   * now.
   */
  // The message's id is minted here and kept through retries, so the server
  // can tell a retry of a send that actually landed from a new message.
  const deliver = useCallback((id: string, threadId: string, text: string) => {
    backend
      .postMessage(threadId, text, id)
      .then((message) => dispatch({ type: 'confirmMessage', tempId: id, message }))
      .catch((err: unknown) => {
        console.error('[teamup] message send failed', err)
        dispatch({ type: 'messageStatus', id, status: 'failed' })
      })
  }, [])
  const sendMessage = useCallback(
    (threadId: string, text: string) => {
      const id = `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
      dispatch({
        type: 'send',
        message: { id, matchId: threadId, fromId: ME_ID, text, ts: Date.now(), status: 'sending' },
      })
      deliver(id, threadId, text)
    },
    [deliver],
  )
  const retryMessage = useCallback(
    (id: string) => {
      const m = stateRef.current.messages.find((x) => x.id === id)
      if (!m || m.status !== 'failed') return
      dispatch({ type: 'messageStatus', id, status: 'sending' })
      deliver(id, m.matchId, m.text)
    },
    [deliver],
  )

  /**
   * Thread ids are built from both REAL ids (matchThreadId), so the
   * derivation needs `myId` as well as ME_ID: the rows are in 'me' space but
   * the thread name has to be the one the server wrote.
   */
  const matches = useMemo(
    () => deriveMatchesFrom(state.interests, ME_ID, state.myId),
    [state.interests, state.myId],
  )
  const directs = useMemo(() => {
    const list = [...matches]
    for (const t of state.threads) {
      if (t.kind !== 'match' || list.some((m) => m.id === t.id)) continue
      const other = t.memberIds.find((id) => id !== ME_ID)
      if (other) list.push({ id: t.id, userId: other })
    }
    return list
  }, [matches, state.threads])
  const interestedInYou = useMemo(() => interestedIn(state.interests, ME_ID), [state.interests])
  const deprioritized = useMemo(
    () =>
      state.interests
        .filter((i) => i.fromId === ME_ID && i.choice === 'later')
        .map((i) => i.toId),
    [state.interests],
  )
  const mine = useMemo(
    () => myTeamsOf(state.teams, state.members, ME_ID),
    [state.teams, state.members],
  )
  /**
   * People already on a team with you, so Find and Home stop suggesting them.
   * This used to be the ACTIVE team's roster only: the owner of a team you'd
   * joined, or anyone on your other teams, kept showing up as a candidate.
   */
  const teammateIds = useMemo(() => {
    const ids = new Set<string>()
    for (const t of mine) {
      ids.add(t.ownerId)
      for (const m of state.members) if (m.teamId === t.id) ids.add(m.userId)
    }
    ids.delete(ME_ID)
    return [...ids]
  }, [mine, state.members])
  /**
   * People you may put in a group chat: matches and teammates.
   *
   * The server enforces the same rule (connectionsOf), so this exists to keep
   * the picker honest rather than to be the check. Before it, the sheet
   * listed every account on campus under the label "added by your invitation
   * only", and adding a stranger worked.
   */
  const connections = useMemo(() => {
    const ids = new Set(matches.map((m) => m.userId))
    for (const team of mine) {
      if (team.ownerId !== ME_ID) ids.add(team.ownerId)
      for (const m of state.members) {
        if (m.teamId === team.id && m.userId !== ME_ID) ids.add(m.userId)
      }
    }
    return [...ids]
  }, [matches, mine, state.members])
  const activeTeam = useMemo(
    () => mine.find((t) => t.id === state.activeTeamId) ?? mine[0] ?? null,
    [mine, state.activeTeamId],
  )
  const activeSpots = useMemo(
    () => (activeTeam ? spotsOf(activeTeam, state.members) : []),
    [activeTeam, state.members],
  )

  const api = useMemo<StoreApi>(() => {
    const unreadByThread = deriveUnread(state, directs)

    return {
      state,
      matches,
      directs,
      interestedInYou,
      deprioritized,
      teammateIds,
      userById,
      updateMe: (patch) => {
        dispatch({ type: 'updateMe', patch })
        persistMe(patch)
      },
      // Profile setup's Save, awaited: the server first, the screen after.
      // It went through updateMe, which applied the change locally and fired
      // the request without waiting, so the editor closed on success and
      // failure alike and a failed save just quietly lost the draft (QA H4).
      saveProfile: async (patch) => {
        if (stateRef.current.backend === 'live') {
          const body = { ...patch }
          if (body.photoUrl?.startsWith('blob:')) delete body.photoUrl
          await backend.saveProfile(body)
        }
        dispatch({ type: 'updateMe', patch })
      },

      setInterest,
      toggleSaved,
      setBlocked,
      report,
      deleteAccount,

      myTeams: mine,
      activeTeam,
      activeSpots,
      teamById: (id) => state.teams.find((t) => t.id === id),
      rosterOf: (teamId) => state.members.filter((m) => m.teamId === teamId),
      availableTeams: (scope) => availableTeams(state.teams, state.members, ME_ID, scope),

      createTeam: (team) => {
        // optimistic id so the UI can switch to the new court immediately;
        // the server's id replaces it on sync
        const id = `t_${Date.now()}`
        dispatch({ type: 'createTeam', team: { ...team, id, ownerId: ME_ID } })
        void persist(async () => {
          const res = await backend.createTeam({ ...team, type: team.type })
          dispatch({ type: 'setActiveTeam', id: res.id })
          return res
        }, 'createTeam')
        return id
      },
      updateTeam: (id, patch) => {
        dispatch({ type: 'updateTeam', id, patch })
        void persist(() => backend.updateTeam(id, patch), 'updateTeam')
      },
      disbandTeam: (id) => {
        dispatch({ type: 'disbandTeam', id })
        void persist(() => backend.disbandTeam(id), 'disbandTeam')
      },
      transferOwnership: (teamId, userId) => {
        dispatch({ type: 'transferOwnership', teamId, userId })
        void persist(() => backend.transferOwnership(teamId, userId), 'transferOwnership')
      },
      leaveTeam: (teamId) => {
        dispatch({ type: 'leaveTeam', teamId })
        void persist(() => backend.removeMember(teamId, ME_ID), 'leaveTeam')
      },
      setActiveTeam,
      assignSpot: (teamId, userId, roleLabel) => {
        dispatch({ type: 'assignSpot', teamId, userId, roleLabel })
        void persist(() => backend.assignRole(teamId, userId, roleLabel), 'assignSpot')
      },
      removeMember: (teamId, userId) => {
        dispatch({ type: 'removeMember', teamId, userId })
        void persist(() => backend.removeMember(teamId, userId), 'removeMember')
      },

      requestJoin: (teamId, roleLabel) => {
        const gate = canRequest(stateRef.current.requests, teamId, ME_ID)
        if (!gate.allowed) return
        // a local id until the server answers (its ids are jr_<base36>_<rand>);
        // Withdraw is hidden while it has this shape, the server would 404 it
        const id = `jr_${Date.now()}`
        dispatch({
          type: 'openRequest',
          request: {
            id,
            teamId,
            userId: ME_ID,
            roleLabel,
            direction: 'request',
            status: 'pending',
            attempts: gate.attemptsUsed + 1,
          },
        })
        // nobody answers on the owner's behalf; the ask sits pending until a
        // real person accepts or declines it
        void persist(() => backend.openRequest({ teamId, roleLabel }), 'requestJoin')
      },

      inviteToTeam: (teamId, userId, roleLabel) => {
        // ProfileSheet reads this prefix as "not saved yet" and holds the
        // cancel until the server's real id replaces it
        const id = `inv_${Date.now()}`
        dispatch({
          type: 'openRequest',
          request: {
            id,
            teamId,
            userId,
            roleLabel,
            direction: 'invite',
            status: 'pending',
            attempts: 0,
          },
        })
        void persist(() => backend.openRequest({ teamId, roleLabel, userId }), 'inviteToTeam')
      },

      answerRequest: (id, accept, leaveTeamId) => {
        dispatch({ type: 'answerRequest', id, accept })
        void persist(() => backend.answerRequest(id, accept, leaveTeamId), 'answerRequest')
      },
      withdrawRequest: (id) => {
        dispatch({ type: 'withdrawRequest', id })
        void persist(() => backend.withdrawRequest(id), 'withdrawRequest')
      },
      rescindInvite: (id) => {
        dispatch({ type: 'rescindInvite', id })
        void persist(() => backend.rescindInvite(id), 'rescindInvite')
      },
      requestGate: (teamId) => canRequest(state.requests, teamId, ME_ID),
      myRequestFor: (teamId) =>
        [...state.requests]
          .reverse()
          .find((r) => r.teamId === teamId && r.userId === ME_ID && r.direction === 'request'),
      incomingRequests: (teamId) =>
        state.requests.filter(
          (r) => r.teamId === teamId && r.direction === 'request' && r.status === 'pending',
        ),
      eventConflict: (eventId, exceptTeamId) =>
        conflictForEvent(state.teams, state.members, ME_ID, eventId, exceptTeamId),

      setScope,
      // Stored on the user, so it goes through the same dispatch+persist
      // path as every other profile field. The old version kept its own
      // top-level flag AND cast the patch to Partial<User> for a key the
      // type didn't have, so the PATCH went out and nothing ever read the
      // answer back.
      toggleOpenToJoin: () => {
        const next = state.me.openToJoin === false
        dispatch({ type: 'updateMe', patch: { openToJoin: next } })
        persistMe({ openToJoin: next })
      },
      openCourtFlow,
      closeCourtFlow,

      createGroup: async (name, memberIds, imageHue) => {
        try {
          const res = await backend.createGroup(name, imageHue, memberIds)
          dispatch({ type: 'syncState', state: res })
          return res.id
        } catch (err) {
          console.error('[teamup] createGroup failed', err)
          return null
        }
      },
      addToGroup: (groupId, userIds) => {
        void persist(() => backend.addToGroup(groupId, userIds), 'addToGroup')
      },
      removeFromGroup: (groupId, userId) => {
        // drawn gone at once, like the rest of the app's writes; the server's
        // answer replaces it, and a refusal re-syncs them back
        dispatch({ type: 'removeFromGroup', groupId, userId })
        void persist(() => backend.removeFromGroup(groupId, userId), 'removeFromGroup')
      },
      leaveGroup: (groupId) => {
        void persist(() => backend.leaveGroup(groupId), 'leaveGroup')
      },
      connections,
      // a group thread is a thread; nothing about posting to one differs
      sendGroupMessage: (groupId, text) => sendMessage(groupId, text),
      sendMessage,
      retryMessage,
      setLiveFast,
      catchUp,
      markMatchSeen,
      unreadByThread,
      unreadTotal: Object.values(unreadByThread).reduce((sum, n) => sum + n, 0),
      markThreadRead,
      markNoticesSeen,
      dismissProfilePrompt,
      requestCode,
      signIn,
      signOut,
      beginTotp: () => backend.beginTotp(),
      confirmTotp: async (code) => {
        dispatch({ type: 'updateMe', patch: await backend.confirmTotp(code) })
      },
      disableTotp: async (code) => {
        dispatch({ type: 'updateMe', patch: await backend.disableTotp(code) })
      },
      icebreakers: (userId) => {
        const u = state.users.find((x) => x.id === userId)
        // v2: joining is decided in conversation, so the openers ask the
        // questions that actually decide it
        return u ? ICEBREAKERS(u.name, activeTeam?.name ?? 'a project') : []
      },
    }
  }, [
    state,
    userById,
    persistMe,
    setInterest,
    sendMessage,
    retryMessage,
    setLiveFast,
    catchUp,
    connections,
    requestCode,
    signIn,
    signOut,
    persist,
    matches,
    directs,
    interestedInYou,
    deprioritized,
    teammateIds,
    mine,
    activeTeam,
    activeSpots,
    markThreadRead,
    markNoticesSeen,
    markMatchSeen,
    setScope,
    toggleSaved,
    setBlocked,
    report,
    deleteAccount,
    setActiveTeam,
    dismissProfilePrompt,
    openCourtFlow,
    closeCourtFlow,
  ])

  return <StoreContext.Provider value={api}>{children}</StoreContext.Provider>
}

export function useStore(): StoreApi {
  const ctx = useContext(StoreContext)
  if (!ctx) throw new Error('useStore must be used inside StoreProvider')
  return ctx
}

export { ME_ID }
