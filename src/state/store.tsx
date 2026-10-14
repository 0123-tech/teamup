/**
 * In-memory state behind a thin API so a real backend can slot in later:
 * components only touch `useStore()` — never the seed modules directly.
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
import { ICEBREAKERS, ME_ID, OPEN_TEAMS, seedDrafts, seedEvents, seedMe, seedUsers } from '../data/seed'
import { domainFor } from '../data/domains'
import type {
  CampusEvent,
  Court,
  CourtSpot,
  DraftTarget,
  FindScope,
  GroupChat,
  JoinRequest,
  Match,
  Message,
  OpenTeam,
  Project,
  TeamInvite,
  User,
} from '../types'

interface State {
  me: User
  users: User[]
  events: CampusEvent[]
  projects: Project[]
  activeProjectId: string
  courts: Record<string, Court>
  /** the mutual-accept handshake records (invites out, requests in) */
  invites: TeamInvite[]
  /** other students' teams that are recruiting */
  openTeams: OpenTeam[]
  /** my outbound asks to join those teams */
  joinRequests: JoinRequest[]
  messages: Message[]
  /** user-created group chats — invitation only, never auto-generated */
  groups: GroupChat[]
  findScope: FindScope
  openToJoin: boolean
  /** the court-creation experience overlay; eventId prefills the event beat */
  courtFlow: { open: boolean; eventId?: string }
  seenMatchIds: string[]
  repliedThreads: string[]
  /** threadId → when the user last had that thread open, for unread counts */
  readAt: Record<string, number>
  /**
   * People the viewer sent to the back of the Find grid. Deliberately a
   * demote, not a block: the profile stays reachable, it just isn't in front
   * of you. In a 30-person class, passing on someone before they've filled in
   * a bio must not remove them from the only pool there is.
   */
  deprioritized: string[]
  /** the user tapped "Not now" on the finish-your-profile card */
  profilePromptDismissed: boolean
  /**
   * Whether we're talking to a real backend. 'checking' until the boot probe
   * answers; 'seeded' means the app is running on in-memory seed data (plain
   * `npm run dev`, or a deployment with no database yet) and every write
   * stays local. Components read this to be honest about persistence.
   */
  backend: 'checking' | 'live' | 'seeded'
  /** true once the signed-in account has been loaded from the server */
  hydrated: boolean
}

const emptyCourt = (project: Project): Court => {
  const domain = domainFor(project.type)
  return {
    projectId: project.id,
    ownerId: project.ownerId,
    // each spot carries the role it needs: the creator's chosen roles first,
    // domain defaults for the rest
    spots: Array.from({ length: project.teamSize - 1 }, (_, i): CourtSpot => ({
      roleLabel: project.neededRoles[i] ?? domain.positions[i]?.role ?? 'Open role',
      occupantId: null,
      status: 'open',
    })),
    bench: [],
  }
}

const spotOf = (court: Court, userId: string) =>
  court.spots.findIndex((s) => s.occupantId === userId)

const initialState: State = {
  me: seedMe,
  users: seedUsers,
  events: seedEvents,
  // no preset court — the creation flow builds the first one
  projects: [],
  activeProjectId: '',
  courts: {},
  // seed candidates who want in: they've REQUESTED to join your first court
  invites: seedDrafts.map((d, i) => ({
    id: `req_${i}`,
    projectId: '*', // attaches to the user's first-created court
    userId: d.byUserId,
    direction: 'request' as const,
    status: 'pending' as const,
  })),
  openTeams: OPEN_TEAMS,
  joinRequests: [],
  messages: [],
  groups: [],
  findScope: { kind: 'all' },
  openToJoin: true,
  courtFlow: { open: false },
  seenMatchIds: [],
  repliedThreads: [],
  readAt: {},
  deprioritized: [],
  profilePromptDismissed: false,
  backend: 'checking',
  hydrated: false,
}

/**
 * What an edit may change. Partial on purpose: an OMITTED key is left alone,
 * while a key present as `undefined` clears the field. Callers must therefore
 * only include keys their form actually owns — a form that doesn't show the
 * event picker must not send `eventId` at all.
 */
export type ProjectPatch = Partial<
  Pick<
    Project,
    | 'name'
    | 'type'
    | 'teamSize'
    | 'neededRoles'
    | 'eventId'
    | 'classCode'
    | 'deadline'
    | 'blurb'
    | 'ownerRole'
  >
>

type Action =
  | { type: 'updateMe'; patch: Partial<User> }
  | { type: 'draft'; userId: string; target: DraftTarget }
  | { type: 'placeAt'; userId: string; spotIndex: number }
  | { type: 'remove'; userId: string }
  | { type: 'inviteAccepted'; userId: string; projectId: string }
  | { type: 'resolveRequest'; userId: string; accept: boolean }
  | { type: 'requestJoin'; teamId: string; roleLabel: string }
  | { type: 'joinAnswered'; teamId: string; accept: boolean }
  | { type: 'dismissJoin'; teamId: string }
  | { type: 'createProject'; project: Project }
  | { type: 'updateProject'; id: string; patch: ProjectPatch }
  | { type: 'setActiveProject'; id: string }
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
  | { type: 'setDeprioritized'; userId: string; value: boolean }
  | { type: 'dismissProfilePrompt' }
  | { type: 'setBackend'; backend: State['backend'] }
  | { type: 'hydrate'; me?: User; users?: User[]; events?: CampusEvent[] }

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'updateMe':
      return { ...state, me: { ...state.me, ...action.patch, id: state.me.id } }
    case 'draft': {
      const court = state.courts[state.activeProjectId]
      if (!court) return state
      const cleared = removeFromCourt(court, action.userId)
      let next: Court
      let invites = state.invites.filter(
        (v) => !(v.userId === action.userId && v.projectId === state.activeProjectId && v.status === 'pending' && v.direction === 'invite'),
      )
      if (action.target === 'court') {
        const openIdx = cleared.spots.findIndex((s) => !s.occupantId)
        if (openIdx === -1) return state
        // mutual accept: if they already requested to join, the owner drafting
        // them completes the handshake — confirmed. Otherwise it's a pending
        // invite until they accept. NEVER auto-added.
        const theirRequest = state.invites.find(
          (v) => v.userId === action.userId && v.direction === 'request' && v.status === 'pending',
        )
        const spots = [...cleared.spots]
        spots[openIdx] = {
          ...spots[openIdx],
          occupantId: action.userId,
          status: theirRequest ? 'confirmed' : 'pending',
        }
        next = { ...cleared, spots }
        if (theirRequest) {
          invites = invites.map((v) => (v.id === theirRequest.id ? { ...v, status: 'accepted' as const } : v))
        } else {
          invites = [
            ...invites,
            {
              id: `inv_${Date.now()}`,
              projectId: state.activeProjectId,
              userId: action.userId,
              direction: 'invite' as const,
              status: 'pending' as const,
            },
          ]
        }
      } else {
        // bench is the owner's private shortlist — no handshake involved
        next = { ...cleared, bench: [...cleared.bench, action.userId] }
      }
      return { ...state, courts: { ...state.courts, [state.activeProjectId]: next }, invites }
    }
    case 'placeAt': {
      const court = state.courts[state.activeProjectId]
      if (!court || action.spotIndex < 0 || action.spotIndex >= court.spots.length) return state
      const spots = court.spots.map((s) => ({ ...s }))
      let bench = court.bench.filter((b) => b !== action.userId)
      const fromIdx = spotOf(court, action.userId)
      const occupant = spots[action.spotIndex].occupantId
      if (occupant === action.userId) return state
      const movingStatus =
        fromIdx >= 0
          ? court.spots[fromIdx].status
          : state.invites.some(
                (v) => v.userId === action.userId && v.direction === 'request' && v.status === 'pending',
              )
            ? 'confirmed'
            : 'pending'
      let invites = state.invites
      if (fromIdx < 0) {
        // arriving from the bench/outside: same handshake rules as draft
        const theirRequest = state.invites.find(
          (v) => v.userId === action.userId && v.direction === 'request' && v.status === 'pending',
        )
        if (theirRequest) {
          invites = invites.map((v) => (v.id === theirRequest.id ? { ...v, status: 'accepted' as const } : v))
        } else if (
          !invites.some(
            (v) => v.userId === action.userId && v.direction === 'invite' && v.status === 'pending',
          )
        ) {
          invites = [
            ...invites,
            {
              id: `inv_${Date.now()}`,
              projectId: state.activeProjectId,
              userId: action.userId,
              direction: 'invite' as const,
              status: 'pending' as const,
            },
          ]
        }
      }
      if (fromIdx >= 0) {
        // swap: statuses travel with their occupants; roleLabels stay put
        spots[fromIdx] = {
          ...spots[fromIdx],
          occupantId: occupant,
          status: occupant ? spots[action.spotIndex].status : 'open',
        }
      } else if (occupant) {
        bench = [...bench, occupant] // displaced player subs to the bench
      }
      spots[action.spotIndex] = {
        ...spots[action.spotIndex],
        occupantId: action.userId,
        status: movingStatus === 'open' ? 'pending' : movingStatus,
      }
      return {
        ...state,
        courts: { ...state.courts, [state.activeProjectId]: { ...court, spots, bench } },
        invites,
      }
    }
    case 'remove': {
      const court = state.courts[state.activeProjectId]
      if (!court) return state
      return {
        ...state,
        courts: { ...state.courts, [state.activeProjectId]: removeFromCourt(court, action.userId) },
        invites: state.invites.filter(
          (v) => !(v.userId === action.userId && v.status === 'pending' && v.direction === 'invite'),
        ),
      }
    }
    case 'inviteAccepted': {
      // the candidate said yes: their pending spot becomes confirmed
      const court = state.courts[action.projectId]
      if (!court) return state
      const idx = spotOf(court, action.userId)
      if (idx < 0 || court.spots[idx].status !== 'pending') return state
      const spots = court.spots.map((s, i) => (i === idx ? { ...s, status: 'confirmed' as const } : s))
      return {
        ...state,
        courts: { ...state.courts, [action.projectId]: { ...court, spots } },
        invites: state.invites.map((v) =>
          v.userId === action.userId && v.projectId === action.projectId && v.status === 'pending'
            ? { ...v, status: 'accepted' as const }
            : v,
        ),
      }
    }
    case 'resolveRequest': {
      const request = state.invites.find(
        (v) => v.userId === action.userId && v.direction === 'request' && v.status === 'pending',
      )
      if (!request) return state
      const invites = state.invites.map((v) =>
        v.id === request.id ? { ...v, status: action.accept ? ('accepted' as const) : ('declined' as const) } : v,
      )
      if (!action.accept) return { ...state, invites }
      const court = state.courts[state.activeProjectId]
      if (!court) return { ...state, invites }
      const openIdx = court.spots.findIndex((s) => !s.occupantId)
      if (openIdx === -1) return { ...state, invites }
      // they asked, the owner accepted: mutual — confirmed immediately
      const spots = court.spots.map((s, i) =>
        i === openIdx ? { ...s, occupantId: action.userId, status: 'confirmed' as const } : s,
      )
      return {
        ...state,
        invites,
        courts: {
          ...state.courts,
          [state.activeProjectId]: { ...court, spots, bench: court.bench.filter((b) => b !== action.userId) },
        },
      }
    }
    case 'requestJoin': {
      // one live ask per team; asking again after a decline starts fresh
      if (state.joinRequests.some((r) => r.teamId === action.teamId && r.status === 'pending'))
        return state
      return {
        ...state,
        joinRequests: [
          ...state.joinRequests.filter((r) => r.teamId !== action.teamId),
          {
            id: `jr_${Date.now()}`,
            teamId: action.teamId,
            roleLabel: action.roleLabel,
            status: 'pending' as const,
          },
        ],
      }
    }
    case 'joinAnswered': {
      const req = state.joinRequests.find(
        (r) => r.teamId === action.teamId && r.status === 'pending',
      )
      if (!req) return state
      const joinRequests = state.joinRequests.map((r) =>
        r.id === req.id
          ? { ...r, status: action.accept ? ('accepted' as const) : ('declined' as const) }
          : r,
      )
      if (!action.accept) return { ...state, joinRequests }
      // accepted: the team fills that role
      const openTeams = state.openTeams.map((t) =>
        t.id === action.teamId
          ? {
              ...t,
              filled: t.filled + 1,
              openRoles: t.openRoles.filter((r) => r !== req.roleLabel),
            }
          : t,
      )
      return { ...state, joinRequests, openTeams }
    }
    case 'dismissJoin':
      return {
        ...state,
        joinRequests: state.joinRequests.filter((r) => r.teamId !== action.teamId),
      }
    case 'createProject': {
      const invites = state.invites.map((v) =>
        v.projectId === '*' ? { ...v, projectId: action.project.id } : v,
      )
      return {
        ...state,
        invites,
        projects: [...state.projects, action.project],
        courts: { ...state.courts, [action.project.id]: emptyCourt(action.project) },
        activeProjectId: action.project.id,
      }
    }
    case 'updateProject': {
      const court = state.courts[action.id]
      const project = state.projects.find((p) => p.id === action.id)
      if (!court || !project) return state
      // merge first, then read: a patch that omits teamSize or type must
      // resize against the project's own values, not undefined
      const next = { ...project, ...action.patch }
      const size = next.teamSize - 1
      const domain = domainFor(next.type)
      // resize: keep spot objects; overflow occupants sub to the bench
      const spots = court.spots.slice(0, size).map((s, i) => ({
        ...s,
        roleLabel: next.neededRoles[i] ?? s.roleLabel,
      }))
      const overflow = court.spots
        .slice(size)
        .map((s) => s.occupantId)
        .filter((id): id is string => !!id)
      while (spots.length < size)
        spots.push({
          roleLabel:
            next.neededRoles[spots.length] ?? domain.positions[spots.length]?.role ?? 'Open role',
          occupantId: null,
          status: 'open',
        })
      const bench = [...court.bench, ...overflow]
      return {
        ...state,
        projects: state.projects.map((p) => (p.id === action.id ? next : p)),
        courts: { ...state.courts, [action.id]: { ...court, spots, bench } },
      }
    }
    case 'setActiveProject':
      return { ...state, activeProjectId: action.id }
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
    case 'setDeprioritized':
      return {
        ...state,
        deprioritized: action.value
          ? [...new Set([...state.deprioritized, action.userId])]
          : state.deprioritized.filter((id) => id !== action.userId),
      }
    case 'dismissProfilePrompt':
      return { ...state, profilePromptDismissed: true }
    case 'setBackend':
      return { ...state, backend: action.backend }
    case 'hydrate':
      return {
        ...state,
        // the server's copy wins on hydrate, but keep the local id so every
        // ME_ID reference in the tree stays valid
        me: action.me ? { ...action.me, id: ME_ID } : state.me,
        // An EMPTY list is treated as "nothing to show yet", not as "the
        // campus is empty". The pool excludes you, so a brand-new database
        // always answers [] to its first user — blanking Find on their very
        // first screen is the worst possible read of that. Once real people
        // sign up this stops mattering; until then the sample cohort stands
        // in, and Settings says the app is running partly on sample data.
        users: action.users?.length ? action.users : state.users,
        events: action.events?.length ? action.events : state.events,
        hydrated: true,
      }
    default:
      return state
  }
}

function removeFromCourt(court: Court, userId: string): Court {
  return {
    ...court,
    spots: court.spots.map((s) =>
      s.occupantId === userId ? { ...s, occupantId: null, status: 'open' as const } : s,
    ),
    bench: court.bench.filter((b) => b !== userId),
  }
}

/** A "match" = a CONFIRMED teammate: both sides said yes (owner invited and
 * they accepted, or they requested and the owner accepted). One-sided is
 * only ever a pending spot, never a match. */
export function deriveMatches(state: State): Match[] {
  const matches: Match[] = []
  for (const project of state.projects) {
    const court = state.courts[project.id]
    if (!court) continue
    for (const s of court.spots) {
      if (s.occupantId && s.status === 'confirmed') {
        matches.push({
          id: `m_${s.occupantId}_${project.id}`,
          userId: s.occupantId,
          projectId: project.id,
          strength: 'starter',
        })
      }
    }
  }
  // joining someone ELSE's team is also a mutual accept — an accepted
  // outbound request is a match with that team's owner
  for (const r of state.joinRequests) {
    if (r.status !== 'accepted') continue
    const team = state.openTeams.find((t) => t.id === r.teamId)
    if (team) {
      matches.push({
        id: `m_join_${team.id}`,
        userId: team.ownerId,
        projectId: team.id,
        strength: 'starter',
      })
    }
  }
  return matches
}

/**
 * Unread counts per thread (1:1 matches and groups alike).
 *
 * "Unread" means messages FROM SOMEONE ELSE that arrived after the last time
 * the user had that thread open. The previous rule — "this match has no
 * messages at all" — meant a thread went quiet forever the moment you sent
 * the first message, so replies never badged.
 *
 * The one non-message case kept on purpose: a confirmed teammate you have
 * never opened is worth a single nudge, which is what the NEW pill shows.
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
  matches: Match[]
  /** null until the user builds a court via the creation flow */
  activeProject: Project | null
  activeCourt: Court | null
  userById: (id: string) => User | undefined
  updateMe: (patch: Partial<User>) => void
  draft: (userId: string, target: DraftTarget) => void
  placeAt: (userId: string, spotIndex: number) => void
  remove: (userId: string) => void
  createProject: (p: Omit<Project, 'id' | 'ownerId'>) => void
  updateProject: (id: string, patch: ProjectPatch) => void
  setActiveProject: (id: string) => void
  setScope: (scope: FindScope) => void
  toggleOpenToJoin: () => void
  openCourtFlow: (eventId?: string) => void
  closeCourtFlow: () => void
  /** pending join-requests for the active court */
  pendingRequests: () => TeamInvite[]
  /**
   * Ids of people who have expressed interest in the viewer. These float to
   * the top of the Find grid — it's the strongest signal available and it
   * costs nothing to surface.
   */
  interestedInYou: string[]
  resolveRequest: (userId: string, accept: boolean) => void
  /** ask to join someone else's team; the demo owner answers after a beat */
  requestJoin: (teamId: string, roleLabel: string) => void
  /** clear a declined (or stuck) outbound request from the list */
  dismissJoin: (teamId: string) => void
  /** my outbound request for a team, if any */
  joinRequestFor: (teamId: string) => JoinRequest | undefined
  createGroup: (name: string, memberIds: string[], imageHue: number) => string
  addToGroup: (groupId: string, userIds: string[]) => void
  leaveGroup: (groupId: string) => void
  sendGroupMessage: (groupId: string, text: string) => void
  sendMessage: (matchId: string, toUserId: string, text: string) => void
  markMatchSeen: (matchId: string) => void
  /** threadId → count of messages from others since you last looked */
  unreadByThread: Record<string, number>
  unreadTotal: number
  /** call when a thread is on screen; also call as new messages land in it */
  markThreadRead: (threadId: string) => void
  /** send someone to the back of the grid, or bring them back */
  setDeprioritized: (userId: string, value: boolean) => void
  /** hide the finish-your-profile card for this session */
  dismissProfilePrompt: () => void
  /**
   * Sign in (or sign up — same call). Resolves once the account exists;
   * rejects with the server's message so the gate can show it. With no
   * backend it just records the name locally so the tester still works.
   */
  signIn: (name: string, email: string) => Promise<void>
  signOut: () => Promise<void>
  icebreakers: (userId: string) => string[]
}

const StoreContext = createContext<StoreApi | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState)
  const stateRef = useRef(state)
  stateRef.current = state

  // The boot probe, kept as a promise so anything that needs the answer can
  // await it instead of racing it — signing in within the first few hundred
  // milliseconds would otherwise silently take the offline path.
  const probe = useRef<Promise<boolean> | null>(null)
  const backendReady = useCallback(async () => {
    probe.current ??= backend.probeBackend().then((state) => state === 'ready')
    return probe.current
  }, [])

  // Boot: find out whether there's a backend, and if there is, pick up any
  // session this device already has. Everything stays on seed data until and
  // unless this succeeds, so a failure here degrades rather than blocks.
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
        const [users, events] = await Promise.all([
          me ? backend.fetchUsers() : Promise.resolve(undefined),
          backend.fetchEvents(),
        ])
        if (cancelled) return
        dispatch({ type: 'hydrate', me: me ?? undefined, users, events })
      } catch (err) {
        console.warn('[teamup] backend hydrate failed, staying on seed data', err)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [backendReady])

  /** persist a profile patch; local state has already been updated */
  const persistMe = useCallback((patch: Partial<User>) => {
    if (stateRef.current.backend !== 'live') return
    const body = { ...patch }
    // A photo upload is a blob: URL pointing at this tab's memory — storing it
    // would persist a link that's dead on the next load. Real uploads need a
    // file store (Vercel Blob); until then the photo stays session-local and
    // the generated initials tile is what everyone else sees.
    if (body.photoUrl?.startsWith('blob:')) delete body.photoUrl
    backend.saveProfile(body).catch((err: unknown) => {
      console.error('[teamup] profile save failed', err)
    })
  }, [])

  const signIn = useCallback(async (name: string, email: string) => {
    if (!(await backendReady())) {
      dispatch({ type: 'updateMe', patch: { name, email } })
      return
    }
    // mark live here too: the boot effect gets there on its own, but a profile
    // save that lands first would otherwise be dropped as "offline"
    dispatch({ type: 'setBackend', backend: 'live' })
    const me = await backend.signIn(name, email)
    dispatch({ type: 'hydrate', me })
    try {
      dispatch({ type: 'hydrate', me, users: await backend.fetchUsers() })
    } catch {
      // the pool can wait; being signed in is the part that mattered
    }
  }, [backendReady])

  const signOut = useCallback(async () => {
    if (stateRef.current.backend === 'live') await backend.signOut().catch(() => {})
    window.location.reload()
  }, [])

  const userById = useCallback(
    (id: string) => (id === ME_ID ? stateRef.current.me : stateRef.current.users.find((u) => u.id === id)),
    [],
  )

  const answerInvite = useCallback((userId: string) => {
    // Demo dynamics: seed candidates answer a pending invite after a beat.
    // Almost everyone accepts; someone already on a full team declines by
    // never confirming (their spot stays visibly pending).
    const candidate = stateRef.current.users.find((u) => u.id === userId)
    if (!candidate || candidate.onFullTeam) return
    const delay = candidate.willReciprocate ? 1500 : 3200 + Math.random() * 2500
    const projectId = stateRef.current.activeProjectId
    window.setTimeout(() => dispatch({ type: 'inviteAccepted', userId, projectId }), delay)
  }, [])

  const draft = useCallback(
    (userId: string, target: DraftTarget) => {
      const hadRequest = stateRef.current.invites.some(
        (v) => v.userId === userId && v.direction === 'request' && v.status === 'pending',
      )
      dispatch({ type: 'draft', userId, target })
      if (target === 'court' && !hadRequest) answerInvite(userId)
    },
    [answerInvite],
  )

  const sendMessage = useCallback((matchId: string, toUserId: string, text: string) => {
    dispatch({
      type: 'send',
      message: { id: `msg_${Date.now()}`, matchId, fromId: ME_ID, text, ts: Date.now() },
    })
    if (!stateRef.current.repliedThreads.includes(matchId)) {
      dispatch({ type: 'markReplied', matchId })
      const reply = stateRef.current.users.find((u) => u.id === toUserId)?.cannedReply
      if (reply) {
        window.setTimeout(() => {
          dispatch({
            type: 'send',
            message: { id: `msg_${Date.now()}_r`, matchId, fromId: toUserId, text: reply, ts: Date.now() },
          })
        }, 1400)
      }
    }
  }, [])

  const api = useMemo<StoreApi>(() => {
    const activeProject = state.projects.find((p) => p.id === state.activeProjectId) ?? null
    const matches = deriveMatches(state)
    const unreadByThread = deriveUnread(state, matches)
    // anyone with a live request to join one of your courts has, by any
    // reasonable reading, expressed interest in you
    const interestedInYou = [
      ...new Set(
        state.invites
          .filter((v) => v.direction === 'request' && v.status !== 'declined')
          .map((v) => v.userId),
      ),
    ]
    return {
      state,
      matches,
      unreadByThread,
      unreadTotal: Object.values(unreadByThread).reduce((sum, n) => sum + n, 0),
      interestedInYou,
      activeProject,
      activeCourt: state.courts[state.activeProjectId] ?? null,
      userById,
      updateMe: (patch) => {
        dispatch({ type: 'updateMe', patch })
        persistMe(patch)
      },
      draft,
      placeAt: (userId, spotIndex) => {
        const court = state.courts[state.activeProjectId]
        const wasOnCourt = court?.spots.some((s) => s.occupantId === userId)
        const hadRequest = state.invites.some(
          (v) => v.userId === userId && v.direction === 'request' && v.status === 'pending',
        )
        dispatch({ type: 'placeAt', userId, spotIndex })
        if (!wasOnCourt && !hadRequest) answerInvite(userId)
      },
      remove: (userId) => dispatch({ type: 'remove', userId }),
      createProject: (p) =>
        dispatch({ type: 'createProject', project: { ...p, id: `p_${Date.now()}`, ownerId: ME_ID } }),
      updateProject: (id, patch) => dispatch({ type: 'updateProject', id, patch }),
      setActiveProject: (id) => dispatch({ type: 'setActiveProject', id }),
      setScope: (scope) => dispatch({ type: 'setScope', scope }),
      toggleOpenToJoin: () => {
        dispatch({ type: 'toggleOpenToJoin' })
        persistMe({ openToJoin: !state.openToJoin } as Partial<User>)
      },
      openCourtFlow: (eventId) => dispatch({ type: 'openCourtFlow', eventId }),
      closeCourtFlow: () => dispatch({ type: 'closeCourtFlow' }),
      pendingRequests: () =>
        state.invites.filter(
          (v) =>
            v.direction === 'request' &&
            v.status === 'pending' &&
            (v.projectId === state.activeProjectId || v.projectId === '*'),
        ),
      resolveRequest: (userId, accept) => dispatch({ type: 'resolveRequest', userId, accept }),
      requestJoin: (teamId, roleLabel) => {
        const team = stateRef.current.openTeams.find((t) => t.id === teamId)
        if (!team || stateRef.current.joinRequests.some((r) => r.teamId === teamId && r.status === 'pending'))
          return
        dispatch({ type: 'requestJoin', teamId, roleLabel })
        // demo dynamics: owners already on a full team decline, everyone
        // else accepts. A real backend replaces this with the owner's call.
        const owner = stateRef.current.users.find((u) => u.id === team.ownerId)
        const accept = !owner?.onFullTeam
        window.setTimeout(
          () => dispatch({ type: 'joinAnswered', teamId, accept }),
          2200 + Math.random() * 2600,
        )
      },
      dismissJoin: (teamId) => dispatch({ type: 'dismissJoin', teamId }),
      joinRequestFor: (teamId) => state.joinRequests.find((r) => r.teamId === teamId),
      createGroup: (name, memberIds, imageHue) => {
        const id = `g_${Date.now()}`
        dispatch({
          type: 'createGroup',
          group: { id, name, imageHue, memberIds, createdBy: ME_ID },
        })
        return id
      },
      addToGroup: (groupId, userIds) => dispatch({ type: 'addToGroup', groupId, userIds }),
      leaveGroup: (groupId) => dispatch({ type: 'leaveGroup', groupId }),
      sendGroupMessage: (groupId, text) => {
        dispatch({
          type: 'send',
          message: { id: `msg_${Date.now()}`, matchId: groupId, fromId: ME_ID, text, ts: Date.now() },
        })
        // demo dynamics: one member replies once per thread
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
      markMatchSeen: (matchId) => dispatch({ type: 'markMatchSeen', matchId }),
      markThreadRead: (threadId) => dispatch({ type: 'markThreadRead', threadId }),
      setDeprioritized: (userId, value) =>
        dispatch({ type: 'setDeprioritized', userId, value }),
      dismissProfilePrompt: () => dispatch({ type: 'dismissProfilePrompt' }),
      signIn,
      signOut,
      icebreakers: (userId) => {
        const u = state.users.find((x) => x.id === userId)
        return u ? ICEBREAKERS(u.name, activeProject?.name ?? 'a project') : []
      },
    }
  }, [state, userById, draft, sendMessage, answerInvite, persistMe, signIn, signOut])

  return <StoreContext.Provider value={api}>{children}</StoreContext.Provider>
}

export function useStore(): StoreApi {
  const ctx = useContext(StoreContext)
  if (!ctx) throw new Error('useStore must be used inside StoreProvider')
  return ctx
}

export { ME_ID }
