/**
 * In-memory state behind a thin API so a real backend can slot in later:
 * components only touch `useStore()` — never the seed modules directly.
 *
 * v2 model (docs/team-model.md): ONE `Team` type whoever owns it, roster rows
 * in `members`, a two-sided `JoinRequest` handshake, and `Interest` swipes
 * whose mutual 'yes' is a Match between two PEOPLE. v1's Project/Court +
 * OpenTeam split and the bench are gone.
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
import {
  ICEBREAKERS,
  ME_ID,
  seedEvents,
  seedInterests,
  seedMe,
  seedMembers,
  seedTeams,
  seedUsers,
} from '../data/seed'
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
  Match,
  Message,
  ProjectType,
  Team,
  TeamMember,
  TeamVisibility,
  User,
} from '../types'

interface State {
  me: User
  users: User[]
  events: CampusEvent[]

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

  messages: Message[]
  groups: GroupChat[]
  findScope: FindScope
  openToJoin: boolean
  /** the team-creation overlay; eventId prefills the event beat */
  courtFlow: { open: boolean; eventId?: string }
  seenMatchIds: string[]
  repliedThreads: string[]
  readAt: Record<string, number>
  profilePromptDismissed: boolean
  backend: 'checking' | 'live' | 'seeded'
  hydrated: boolean
  /**
   * true once team state round-trips to Postgres. While false, everything
   * from `teams` down is in-memory only and resets on refresh — Settings says
   * so rather than letting someone build a roster that quietly evaporates.
   */
  persisted: boolean
}

const initialState: State = {
  me: seedMe,
  users: seedUsers,
  events: seedEvents,
  // other students' teams are ordinary Team rows now
  teams: seedTeams,
  members: seedMembers,
  requests: [],
  activeTeamId: '',
  // a few people already said yes to you; say yes back and it's a match
  interests: seedInterests,
  saved: [],
  messages: [],
  groups: [],
  findScope: { kind: 'all' },
  openToJoin: true,
  courtFlow: { open: false },
  seenMatchIds: [],
  repliedThreads: [],
  readAt: {},
  profilePromptDismissed: false,
  backend: 'checking',
  hydrated: false,
  persisted: false,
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
  /** demo only: somebody else expressing interest in ME (them → me) */
  | { type: 'theirInterest'; userId: string }
  | { type: 'toggleSaved'; userId: string }
  | { type: 'createTeam'; team: Team }
  | { type: 'updateTeam'; id: string; patch: TeamPatch }
  | { type: 'disbandTeam'; id: string }
  | { type: 'transferOwnership'; teamId: string; userId: string }
  | { type: 'leaveTeam'; teamId: string }
  | { type: 'openRequest'; request: JoinRequest }
  | { type: 'answerRequest'; id: string; accept: boolean }
  | { type: 'assignSpot'; teamId: string; userId: string; roleLabel: string }
  | { type: 'removeMember'; teamId: string; userId: string }
  | { type: 'setActiveTeam'; id: string }
  | { type: 'setScope'; scope: FindScope }
  | { type: 'toggleOpenToJoin' }
  | { type: 'openCourtFlow'; eventId?: string }
  | { type: 'closeCourtFlow' }
  | { type: 'send'; message: Message }
  | { type: 'createGroup'; group: GroupChat }
  | { type: 'addToGroup'; groupId: string; userIds: string[] }
  | { type: 'leaveGroup'; groupId: string }
  | { type: 'markReplied'; matchId: string }
  | { type: 'markMatchSeen'; matchId: string }
  | { type: 'markThreadRead'; threadId: string }
  | { type: 'dismissProfilePrompt' }
  | { type: 'setBackend'; backend: State['backend'] }
  | { type: 'hydrate'; me?: User; users?: User[]; events?: CampusEvent[] }
  /**
   * Replace all team/discovery rows with the server's copy. Every mutation
   * returns the full state, so the client never has to reconcile a diff — the
   * server is the authority and this is simply what it says.
   */
  | { type: 'syncState'; state: backend.TeamState }

/**
 * How many people Find needs before the sample cohort stops topping it up.
 * Below this, a real pool of two blank accounts makes the app look dead and
 * leaves the matcher with nothing to rank.
 */
const MIN_POOL = 12

/**
 * Real students first, then sample profiles to fill out the grid.
 *
 * Replacing the pool outright (the previous rule) meant that the moment ONE
 * real account existed, the 14-person sample cohort vanished — so early on
 * Find showed a single profile with no skills and matching had nothing to work
 * with. Samples carry `isSample`, which the UI renders as a visible chip, so
 * nobody mistakes one for a classmate.
 */
function mergePool(incoming: User[] | undefined, current: User[]): User[] {
  const real = (incoming ?? []).filter((u) => !u.isSample)
  if (real.length >= MIN_POOL) return real
  const samples = current.filter((u) => u.isSample)
  const realIds = new Set(real.map((u) => u.id))
  return [...real, ...samples.filter((u) => !realIds.has(u.id))]
}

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

    case 'theirInterest': {
      // The OTHER direction (them → me). It needs its own action: reusing
      // 'setInterest' just rewrote my own row, so a delayed reciprocation
      // could never complete a mutual pair and no match ever formed.
      if (
        state.interests.some(
          (i) => i.fromId === action.userId && i.toId === ME_ID && i.choice === 'yes',
        )
      ) {
        return state
      }
      return {
        ...state,
        interests: [
          ...state.interests,
          { fromId: action.userId, toId: ME_ID, choice: 'yes' as const },
        ],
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
    case 'toggleOpenToJoin':
      return { ...state, openToJoin: !state.openToJoin }
    case 'openCourtFlow':
      return { ...state, courtFlow: { open: true, eventId: action.eventId } }
    case 'closeCourtFlow':
      return { ...state, courtFlow: { open: false } }
    case 'send':
      return { ...state, messages: [...state.messages, action.message] }
    case 'createGroup':
      return { ...state, groups: [...state.groups, action.group] }
    case 'addToGroup':
      return {
        ...state,
        groups: state.groups.map((g) =>
          g.id === action.groupId
            ? { ...g, memberIds: [...new Set([...g.memberIds, ...action.userIds])] }
            : g,
        ),
      }
    case 'leaveGroup':
      return {
        ...state,
        groups: state.groups.filter((g) => g.id !== action.groupId),
        messages: state.messages.filter((m) => m.matchId !== action.groupId),
      }
    case 'markReplied':
      return { ...state, repliedThreads: [...state.repliedThreads, action.matchId] }
    case 'markMatchSeen':
      return { ...state, seenMatchIds: [...state.seenMatchIds, action.matchId] }
    case 'markThreadRead':
      return { ...state, readAt: { ...state.readAt, [action.threadId]: Date.now() } }
    case 'dismissProfilePrompt':
      return { ...state, profilePromptDismissed: true }
    case 'setBackend':
      return { ...state, backend: action.backend }
    case 'hydrate':
      return {
        ...state,
        me: action.me ? { ...action.me, id: ME_ID } : state.me,
        users: mergePool(action.users, state.users),
        events: action.events?.length ? action.events : state.events,
        hydrated: true,
      }
    case 'syncState': {
      const next = action.state
      return {
        ...state,
        // Sample teams and interests are CLIENT FIXTURES with no rows of
        // their own, so keep them alongside what the server returns —
        // otherwise hydrating wipes the demo cohort's teams and the people
        // who already said yes to you.
        teams: [...next.teams, ...state.teams.filter((t) => isFixture(t.id))],
        members: [
          ...next.members,
          ...state.members.filter((m) => isFixture(m.teamId)),
        ],
        requests: [...next.requests, ...state.requests.filter((r) => isFixture(r.teamId))],
        // MY OWN rows are now fully server-owned, so take the server's copy
        // verbatim. Keeping a local fallback would resurrect an unsave or an
        // un-demote the moment the next sync landed.
        interests: dedupeInterests([...state.interests.filter(isSeededInterest), ...next.interests]),
        saved: next.saved,
        messages: next.messages.length ? next.messages : state.messages,
        persisted: true,
      }
    }
    default:
      return state
  }
}

/**
 * The seeded fixtures: sample users u1..u14 and sample teams t1..t7.
 *
 * Neither has a database row, and the user-id columns are deliberately `text`
 * with NO foreign key so that relationships WITH a sample person — a swipe, a
 * bookmark, a roster seat — still persist like anything else.
 *
 * A sample TEAM is different: team_members.team_id and join_requests.team_id
 * DO reference teams(id), so anything scoped to t1..t7 has to stay local.
 * That's the only reason to skip a write.
 */
const isSampleId = (id: string) => /^u\d+$/.test(id)
const isFixture = (id: string) => /^t\d+$/.test(id)
/**
 * Interest FROM a sample person toward you. These are seeded fiction — nobody
 * ever wrote them to the database — so a sync has to keep them, while
 * interests you expressed are the server's to own.
 */
const isSeededInterest = (i: Interest) => isSampleId(i.fromId)

/** last write wins per (from, to) pair — server rows come last, so they win */
function dedupeInterests(list: Interest[]): Interest[] {
  const map = new Map<string, Interest>()
  for (const i of list) map.set(`${i.fromId}->${i.toId}`, i)
  return [...map.values()]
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
  /** people who said yes to you first — these float to the top of Find */
  interestedInYou: string[]
  /** people you sent to the back of the grid */
  deprioritized: string[]
  userById: (id: string) => User | undefined
  updateMe: (patch: Partial<User>) => void

  // ------------------------------------------------------------- discovery
  /** say yes (connect) or later (demote); null clears the choice */
  setInterest: (userId: string, choice: Interest['choice'] | null) => void
  /** private bookmark. Needs no team and tells nobody. */
  toggleSaved: (userId: string) => void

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
  answerRequest: (id: string, accept: boolean) => void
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
  createGroup: (name: string, memberIds: string[], imageHue: number) => string
  addToGroup: (groupId: string, userIds: string[]) => void
  leaveGroup: (groupId: string) => void
  sendGroupMessage: (groupId: string, text: string) => void
  sendMessage: (matchId: string, toUserId: string, text: string) => void
  markMatchSeen: (matchId: string) => void
  unreadByThread: Record<string, number>
  unreadTotal: number
  markThreadRead: (threadId: string) => void
  dismissProfilePrompt: () => void
  signIn: (name: string, email: string) => Promise<void>
  signOut: () => Promise<void>
  /** false while team state is in-memory only and will reset on refresh */
  persisted: boolean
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
        dispatch({ type: 'setBackend', backend: 'seeded' })
        return
      }
      dispatch({ type: 'setBackend', backend: 'live' })
      try {
        const me = backend.sessionToken() ? await backend.getSession() : null
        const [users, events, teamState] = await Promise.all([
          me ? backend.fetchUsers() : Promise.resolve(undefined),
          backend.fetchEvents(),
          me ? backend.fetchState() : Promise.resolve(undefined),
        ])
        if (cancelled) return
        dispatch({ type: 'hydrate', me: me ?? undefined, users, events })
        // teams, roster, handshakes, swipes, saved list and chat — the state
        // that used to evaporate on refresh
        if (teamState) dispatch({ type: 'syncState', state: teamState })
      } catch (err) {
        console.warn('[teamup] backend hydrate failed, staying on seed data', err)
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
  const persist = useCallback(
    async (op: () => Promise<backend.TeamState>, label: string) => {
      if (stateRef.current.backend !== 'live') return
      try {
        dispatch({ type: 'syncState', state: await op() })
      } catch (err) {
        console.error(`[teamup] ${label} failed`, err)
        try {
          dispatch({ type: 'syncState', state: await backend.fetchState() })
        } catch {
          // offline as well as rejected; the local state stands until reload
        }
        throw err
      }
    },
    [],
  )

  const signIn = useCallback(
    async (name: string, email: string) => {
      if (!(await backendReady())) {
        dispatch({ type: 'updateMe', patch: { name, email } })
        return
      }
      dispatch({ type: 'setBackend', backend: 'live' })
      const me = await backend.signIn(name, email)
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

  const signOut = useCallback(async () => {
    if (stateRef.current.backend === 'live') await backend.signOut().catch(() => {})
    window.location.reload()
  }, [])

  /**
   * DEMO DYNAMICS — all of this comes out with the real backend.
   * The other side of every handshake is simulated on a timer: seeded people
   * answer invites and requests after a beat, and `willReciprocate` decides
   * who says yes back to an expression of interest.
   */
  const answerLater = useCallback((fn: () => void, min = 1500, spread = 2200) => {
    window.setTimeout(fn, min + Math.random() * spread)
  }, [])

  const setInterest = useCallback(
    (userId: string, choice: Interest['choice'] | null) => {
      dispatch({ type: 'setInterest', userId, choice })
      // Sample ids store fine: interests.from_id/to_id are text with no
      // foreign key, which is exactly why they're text. Skipping them here
      // was self-defeating — most of what you'd swipe on early IS a sample.
      void persist(() => backend.setInterest(userId, choice), 'setInterest')
      if (choice !== 'yes') return
      const them = stateRef.current.users.find((u) => u.id === userId)
      const alreadyMutual = stateRef.current.interests.some(
        (i) => i.fromId === userId && i.toId === ME_ID && i.choice === 'yes',
      )
      // demo: people who'd reciprocate say yes back shortly, which lands as a
      // match. Anyone already on a full team simply never answers.
      if (!alreadyMutual && them?.willReciprocate && !them.onFullTeam) {
        answerLater(() => dispatch({ type: 'theirInterest', userId }))
      }
    },
    [answerLater, persist],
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
  const markThreadRead = useCallback((threadId: string) => {
    dispatch({ type: 'markThreadRead', threadId })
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
      // saved_people has no foreign key, so a bookmark on a sample persists
      void persist(() => backend.setSaved(userId, nowSaved), 'toggleSaved')
    },
    [persist],
  )
  const setActiveTeam = useCallback((id: string) => {
    dispatch({ type: 'setActiveTeam', id })
  }, [])
  const dismissProfilePrompt = useCallback(() => {
    dispatch({ type: 'dismissProfilePrompt' })
  }, [])
  const openCourtFlow = useCallback((eventId?: string) => {
    dispatch({ type: 'openCourtFlow', eventId })
  }, [])
  const closeCourtFlow = useCallback(() => {
    dispatch({ type: 'closeCourtFlow' })
  }, [])

  const sendMessage = useCallback((matchId: string, toUserId: string, text: string) => {
    dispatch({
      type: 'send',
      message: { id: `msg_${Date.now()}`, matchId, fromId: ME_ID, text, ts: Date.now() },
    })
    // Only the user's own messages persist. The canned demo replies are
    // fiction and would be stored as if a real person had written them.
    if (stateRef.current.backend === 'live') {
      backend.postMessage(matchId, text).catch((err: unknown) => {
        console.error('[teamup] message send failed', err)
      })
    }
    if (!stateRef.current.repliedThreads.includes(matchId)) {
      dispatch({ type: 'markReplied', matchId })
      const reply = stateRef.current.users.find((u) => u.id === toUserId)?.cannedReply
      if (reply) {
        window.setTimeout(() => {
          dispatch({
            type: 'send',
            message: {
              id: `msg_${Date.now()}_r`,
              matchId,
              fromId: toUserId,
              text: reply,
              ts: Date.now(),
            },
          })
        }, 1400)
      }
    }
  }, [])

  const matches = useMemo(() => deriveMatchesFrom(state.interests, ME_ID), [state.interests])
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
  const activeTeam = useMemo(
    () => mine.find((t) => t.id === state.activeTeamId) ?? mine[0] ?? null,
    [mine, state.activeTeamId],
  )
  const activeSpots = useMemo(
    () => (activeTeam ? spotsOf(activeTeam, state.members) : []),
    [activeTeam, state.members],
  )

  const api = useMemo<StoreApi>(() => {
    const unreadByThread = deriveUnread(state, matches)

    return {
      state,
      matches,
      interestedInYou,
      deprioritized,
      userById,
      updateMe: (patch) => {
        dispatch({ type: 'updateMe', patch })
        persistMe(patch)
      },

      setInterest,
      toggleSaved,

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
        if (!isFixture(id)) void persist(() => backend.updateTeam(id, patch), 'updateTeam')
      },
      disbandTeam: (id) => {
        dispatch({ type: 'disbandTeam', id })
        if (!isFixture(id)) void persist(() => backend.disbandTeam(id), 'disbandTeam')
      },
      transferOwnership: (teamId, userId) => {
        dispatch({ type: 'transferOwnership', teamId, userId })
        if (!isFixture(teamId)) {
          void persist(() => backend.transferOwnership(teamId, userId), 'transferOwnership')
        }
      },
      leaveTeam: (teamId) => {
        dispatch({ type: 'leaveTeam', teamId })
        if (!isFixture(teamId)) void persist(() => backend.removeMember(teamId, ME_ID), 'leaveTeam')
      },
      setActiveTeam,
      assignSpot: (teamId, userId, roleLabel) => {
        dispatch({ type: 'assignSpot', teamId, userId, roleLabel })
        if (!isFixture(teamId)) {
          void persist(() => backend.assignRole(teamId, userId, roleLabel), 'assignSpot')
        }
      },
      removeMember: (teamId, userId) => {
        dispatch({ type: 'removeMember', teamId, userId })
        if (!isFixture(teamId)) {
          void persist(() => backend.removeMember(teamId, userId), 'removeMember')
        }
      },

      requestJoin: (teamId, roleLabel) => {
        const gate = canRequest(stateRef.current.requests, teamId, ME_ID)
        if (!gate.allowed) return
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
        if (isFixture(teamId)) {
          // a sample team has no owner to answer, so the demo answers for it.
          // Owners already on a full team decline; everyone else accepts.
          const team = stateRef.current.teams.find((t) => t.id === teamId)
          const owner = stateRef.current.users.find((u) => u.id === team?.ownerId)
          answerLater(() => dispatch({ type: 'answerRequest', id, accept: !owner?.onFullTeam }), 2200)
        } else {
          void persist(() => backend.openRequest({ teamId, roleLabel }), 'requestJoin')
        }
      },

      inviteToTeam: (teamId, userId, roleLabel) => {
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
        if (isFixture(teamId)) {
          const them = stateRef.current.users.find((u) => u.id === userId)
          if (!them?.onFullTeam) {
            answerLater(() => dispatch({ type: 'answerRequest', id, accept: true }))
          }
        } else {
          void persist(() => backend.openRequest({ teamId, roleLabel, userId }), 'inviteToTeam')
        }
      },

      answerRequest: (id, accept) => {
        dispatch({ type: 'answerRequest', id, accept })
        const req = state.requests.find((r) => r.id === id)
        if (req && !isFixture(req.teamId)) {
          void persist(() => backend.answerRequest(id, accept), 'answerRequest')
        }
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
      toggleOpenToJoin: () => {
        dispatch({ type: 'toggleOpenToJoin' })
        persistMe({ openToJoin: !state.openToJoin } as Partial<User>)
      },
      openCourtFlow,
      closeCourtFlow,

      createGroup: (name, memberIds, imageHue) => {
        const id = `g_${Date.now()}`
        dispatch({ type: 'createGroup', group: { id, name, imageHue, memberIds, createdBy: ME_ID } })
        return id
      },
      addToGroup: (groupId, userIds) => dispatch({ type: 'addToGroup', groupId, userIds }),
      leaveGroup: (groupId) => dispatch({ type: 'leaveGroup', groupId }),
      sendGroupMessage: (groupId, text) => {
        dispatch({
          type: 'send',
          message: { id: `msg_${Date.now()}`, matchId: groupId, fromId: ME_ID, text, ts: Date.now() },
        })
        if (!stateRef.current.repliedThreads.includes(groupId)) {
          dispatch({ type: 'markReplied', matchId: groupId })
          const group = stateRef.current.groups.find((g) => g.id === groupId)
          const responder = group?.memberIds
            .map((id: string) => stateRef.current.users.find((u) => u.id === id))
            .find((u: User | undefined) => u?.cannedReply)
          if (responder) {
            window.setTimeout(() => {
              dispatch({
                type: 'send',
                message: {
                  id: `msg_${Date.now()}_g`,
                  matchId: groupId,
                  fromId: responder.id,
                  text: responder.cannedReply,
                  ts: Date.now(),
                },
              })
            }, 1400)
          }
        }
      },
      sendMessage,
      markMatchSeen,
      unreadByThread,
      unreadTotal: Object.values(unreadByThread).reduce((sum, n) => sum + n, 0),
      markThreadRead,
      dismissProfilePrompt,
      signIn,
      signOut,
      persisted: state.persisted,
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
    answerLater,
    signIn,
    signOut,
    persist,
    matches,
    interestedInYou,
    deprioritized,
    mine,
    activeTeam,
    activeSpots,
    markThreadRead,
    markMatchSeen,
    setScope,
    toggleSaved,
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
