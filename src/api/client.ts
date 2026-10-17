import type { CampusEvent, Interest, JoinRequest, Message, Team, TeamMember, User } from '../types'

/**
 * The single seam between the app and the backend.
 *
 * The app has to run in three situations and this file is what makes that
 * possible without branching all over the components:
 *   - deployed with a database        → everything is real and persistent
 *   - `npm run dev` with no `vercel dev` → /api isn't served at all
 *   - a fresh clone with no DATABASE_URL → /api answers but has no storage
 * `probeBackend()` tells them apart once at boot; when the answer isn't
 * "ready" the store keeps its seeded in-memory state and nothing breaks.
 *
 * Auth travels two ways for one reason: the web build gets an httpOnly
 * cookie it can't read, and the Capacitor iOS build runs on a different
 * origin where that cookie won't stick, so it keeps a bearer token instead.
 */

/**
 * Absolute base for the iOS build (set VITE_API_BASE); '' = same origin.
 * `import.meta.env` only exists under Vite, so this guards for anything that
 * loads the module outside the bundler (scripts, tests).
 */
const BASE =
  (import.meta.env?.VITE_API_BASE as string | undefined)?.replace(/\/$/, '') ?? ''
const TOKEN_KEY = 'teamup.session'

export type BackendState = 'ready' | 'no-database' | 'offline'

export class ApiError extends Error {
  status: number
  details?: Record<string, string>
  constructor(status: number, message: string, details?: Record<string, string>) {
    super(message)
    this.status = status
    this.details = details
  }
}

// ------------------------------------------------------------------ token

const storage = (): Storage | null => {
  // Safari private mode and the odd webview throw on access, not on use
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export const sessionToken = (): string | null => storage()?.getItem(TOKEN_KEY) ?? null

const setToken = (token: string | null) => {
  const store = storage()
  if (!store) return
  if (token) store.setItem(TOKEN_KEY, token)
  else store.removeItem(TOKEN_KEY)
}

// ------------------------------------------------------------------ fetch

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = sessionToken()
  let res: Response
  try {
    res = await fetch(`${BASE}/api${path}`, {
      ...init,
      credentials: 'include',
      headers: {
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...init.headers,
      },
    })
  } catch {
    // DNS, offline, CORS — indistinguishable from here and all mean the same
    throw new ApiError(0, 'Can’t reach TeamUp right now.')
  }

  const body = await res.json().catch(() => ({}) as Record<string, unknown>)
  if (!res.ok) {
    const { error, details } = body as { error?: string; details?: Record<string, string> }
    if (res.status === 401) setToken(null) // the session is gone; stop sending it
    throw new ApiError(res.status, error ?? `Request failed (${res.status})`, details)
  }
  return body as T
}

// ------------------------------------------------------------------ calls

/**
 * One call at boot. Vite's dev server doesn't serve /api at all, so a failure
 * here is expected in plain `npm run dev` and is not worth logging loudly.
 */
export async function probeBackend(): Promise<BackendState> {
  try {
    const { database } = await call<{ database: string }>('/health')
    return database === 'ready' ? 'ready' : 'no-database'
  } catch {
    return 'offline'
  }
}

/**
 * Sign in or sign up — same call. Email verification is OFF for now, so the
 * server takes the @uci.edu address on trust; see api/auth/signin.ts for
 * exactly what re-enabling it adds. When that lands, this grows a sibling
 * `requestCode(email)` and a `code` argument, and nothing else changes.
 */
export async function signIn(name: string, email: string): Promise<User> {
  const { user, token } = await call<{ user: User; token: string }>('/auth/signin', {
    method: 'POST',
    body: JSON.stringify({ name, email }),
  })
  setToken(token)
  setMyServerId(user.id)
  return user
}

/** the signed-in user, or null — a null here is an answer, not an error */
export async function getSession(): Promise<User | null> {
  const { user } = await call<{ user: User | null }>('/auth/session')
  if (user) setMyServerId(user.id)
  return user
}

export async function signOut(): Promise<void> {
  try {
    await call('/auth/session', { method: 'DELETE' })
  } finally {
    setToken(null)
  }
}

/** partial update; only the keys you pass are touched */
export async function saveProfile(patch: Partial<User>): Promise<User> {
  const { user } = await call<{ user: User }>('/profile', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  })
  return user
}

export async function fetchUsers(opts: { classCode?: string } = {}): Promise<User[]> {
  const query = opts.classCode ? `?class=${encodeURIComponent(opts.classCode)}` : ''
  const { users } = await call<{ users: User[] }>(`/users${query}`)
  return users
}

export interface CourseHit {
  code: string
  title: string
  department: string
  units?: number
}

/**
 * Typeahead over the full UCI catalog. Returns [] rather than throwing when
 * there's no backend, so the caller can fall back to the bundled sample
 * without wrapping every keystroke in a try/catch.
 */
export async function fetchCourses(q: string, signal?: AbortSignal): Promise<CourseHit[]> {
  if (q.trim().length < 2) return []
  try {
    const { courses } = await call<{ courses: CourseHit[] }>(
      `/courses?q=${encodeURIComponent(q.trim())}`,
      { signal },
    )
    return courses
  } catch {
    return []
  }
}

/**
 * ---------------------------------------------------------------- identity
 *
 * The store works in `ME_ID` ('me') space — every component references the
 * signed-in user that way. The server works in real user ids. Rather than
 * teach the whole app about uuids, this layer translates at the boundary:
 * outbound 'me' becomes the real id, inbound real id becomes 'me'.
 *
 * Without it, a team you own comes back with `ownerId: '<uuid>'` and every
 * `ownerId === ME_ID` check in the UI silently reports false.
 */
let myServerId: string | null = null

export const setMyServerId = (id: string | null) => {
  myServerId = id
}

/** 'me' → real id, for anything we send */
const toServer = (id: string): string => (id === 'me' && myServerId ? myServerId : id)
/** real id → 'me', for anything we receive */
const toLocal = (id: string): string => (myServerId && id === myServerId ? 'me' : id)

export interface TeamState {
  teams: Team[]
  members: TeamMember[]
  requests: JoinRequest[]
  interests: Interest[]
  saved: string[]
  messages: Message[]
}

const localizeState = (s: TeamState): TeamState => ({
  teams: s.teams.map((t) => ({ ...t, ownerId: toLocal(t.ownerId) })),
  members: s.members.map((m) => ({ ...m, userId: toLocal(m.userId) })),
  requests: s.requests.map((r) => ({ ...r, userId: toLocal(r.userId) })),
  interests: s.interests.map((i) => ({
    ...i,
    fromId: toLocal(i.fromId),
    toId: toLocal(i.toId),
  })),
  saved: s.saved.map(toLocal),
  messages: s.messages.map((m) => ({ ...m, fromId: toLocal(m.fromId) })),
})

/** everything the app needs in one round trip */
export async function fetchState(): Promise<TeamState> {
  return localizeState(await call<TeamState>('/state'))
}

// ------------------------------------------------------------------ teams

export interface NewTeamInput {
  name: string
  type: string
  size: number
  roles: string[]
  visibility: 'open' | 'invite'
  ownerRole?: string
  eventId?: string
  classCode?: string
  deadline?: string
  blurb?: string
}

export async function createTeam(input: NewTeamInput): Promise<TeamState & { id: string }> {
  const res = await call<TeamState & { id: string }>('/teams', {
    method: 'POST',
    body: JSON.stringify(input),
  })
  return { ...localizeState(res), id: res.id }
}

export const updateTeam = async (id: string, patch: Record<string, unknown>): Promise<TeamState> =>
  localizeState(
    await call<TeamState>(`/teams/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  )

export const disbandTeam = async (id: string): Promise<TeamState> =>
  localizeState(await call<TeamState>(`/teams/${encodeURIComponent(id)}`, { method: 'DELETE' }))

export const assignRole = async (
  teamId: string,
  userId: string,
  roleLabel: string,
): Promise<TeamState> =>
  localizeState(
    await call<TeamState>(`/teams/${encodeURIComponent(teamId)}/members`, {
      method: 'PATCH',
      body: JSON.stringify({ userId: toServer(userId), roleLabel }),
    }),
  )

export const removeMember = async (teamId: string, userId: string): Promise<TeamState> =>
  localizeState(
    await call<TeamState>(`/teams/${encodeURIComponent(teamId)}/members`, {
      method: 'DELETE',
      body: JSON.stringify({ userId: toServer(userId) }),
    }),
  )

export const transferOwnership = async (teamId: string, userId: string): Promise<TeamState> =>
  localizeState(
    await call<TeamState>(`/teams/${encodeURIComponent(teamId)}/members`, {
      method: 'POST',
      body: JSON.stringify({ userId: toServer(userId) }),
    }),
  )

// ------------------------------------------------------------- handshakes

export async function openRequest(input: {
  teamId: string
  roleLabel: string
  /** omit to ask on your own behalf; set to invite someone (owner only) */
  userId?: string
}): Promise<TeamState & { id: string }> {
  const res = await call<TeamState & { id: string }>('/requests', {
    method: 'POST',
    body: JSON.stringify({ ...input, userId: input.userId ? toServer(input.userId) : undefined }),
  })
  return { ...localizeState(res), id: res.id }
}

export const answerRequest = async (id: string, accept: boolean): Promise<TeamState> =>
  localizeState(
    await call<TeamState>(`/requests/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ accept }),
    }),
  )

// ----------------------------------------------------------- discovery

export const setInterest = async (
  userId: string,
  choice: 'yes' | 'later' | null,
): Promise<TeamState> =>
  localizeState(
    await call<TeamState>('/interests', {
      method: 'PUT',
      body: JSON.stringify({ userId: toServer(userId), choice }),
    }),
  )

export const setSaved = async (userId: string, saved: boolean): Promise<TeamState> =>
  localizeState(
    await call<TeamState>('/saved', {
      method: 'PUT',
      body: JSON.stringify({ userId: toServer(userId), saved }),
    }),
  )

export const postMessage = (threadId: string, text: string): Promise<{ id: string }> =>
  call<{ id: string }>('/messages', {
    method: 'POST',
    body: JSON.stringify({ threadId, text }),
  })

export async function fetchEvents(): Promise<CampusEvent[]> {
  const { events } = await call<{ events: CampusEvent[] }>('/events')
  return events
}
