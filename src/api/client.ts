import type { CampusEvent, Interest, JoinRequest, LoggedNotice, Message, Opportunity, Team, TeamMember, Thread, User } from '../types'

/**
 * The single seam between the app and the backend.
 *
 * THE DATABASE IS NOT OPTIONAL. Every profile, team, roster, swipe and
 * message comes from here; there is no seeded cohort to fall back to, so
 * `probeBackend()` returning anything but 'ready' means the app says it can't
 * reach TeamUp rather than quietly showing a different, invented campus.
 * That is the point of removing the samples: one source of truth.
 *
 * (`npm run dev` serves no /api at all. Use `npm run dev:api`.)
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
export const API_BASE =
  (import.meta.env?.VITE_API_BASE as string | undefined)?.replace(/\/$/, '') ?? ''
const BASE = API_BASE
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
 * Step 1 of sign-in: ask the server to email a one-time code.
 *
 * Resolves the same way whether or not that address has an account — the
 * server refuses to say, because saying would make this a way to enumerate
 * who is on TeamUp.
 */
export const requestEmailCode = (email: string): Promise<{ sent: boolean }> =>
  call<{ sent: boolean }>('/auth?step=request-code', {
    method: 'POST',
    body: JSON.stringify({ email }),
  })

/**
 * Step 2: sign in or sign up with the emailed code — same call, since the
 * first one creates the account.
 *
 * `totp` is only needed by accounts with an authenticator enrolled, and the
 * only way to find that out is to be told: a 401 carrying
 * `details.needsTotp` means "post this again with the 6-digit code". The
 * emailed code SURVIVES that rejection, so it costs no second email.
 */
export async function signIn(
  name: string,
  email: string,
  code: string,
  totp?: string,
): Promise<User> {
  const { user, token } = await call<{ user: User; token: string }>('/auth', {
    method: 'POST',
    body: JSON.stringify({ name, email, code, ...(totp ? { totp } : {}) }),
  })
  setToken(token)
  setMyServerId(user.id)
  return user
}

/** true when a failed sign-in is asking for the authenticator, not a retry */
export const needsTotp = (err: unknown): boolean =>
  err instanceof ApiError && err.details?.needsTotp === 'true'

// ------------------------------------------------------- authenticator app

export interface TotpEnrollment {
  /** base32, for an app that can't take the URI */
  secret: string
  /** the same secret in 4-char groups, for typing in by hand */
  pretty: string
  /** otpauth:// — tapping it on a phone opens the authenticator directly */
  uri: string
}

/**
 * Starts enrollment. The SERVER generates the secret and holds it aside as
 * pending until a code proves the app has it — the previous version did all
 * of this in the browser, where a second factor the client decides about
 * isn't one, and `PATCH /api/profile` didn't accept the fields anyway so it
 * never persisted at all.
 */
export const beginTotp = (): Promise<TotpEnrollment> =>
  call<TotpEnrollment>('/profile?step=totp-begin', { method: 'POST' })

export const confirmTotp = async (code: string): Promise<User> =>
  (
    await call<{ user: User }>('/profile?step=totp-confirm', {
      method: 'POST',
      body: JSON.stringify({ code }),
    })
  ).user

/** needs a current code: otherwise a stolen session could strip the factor */
export const disableTotp = async (code: string): Promise<User> =>
  (
    await call<{ user: User }>('/profile?step=totp-disable', {
      method: 'POST',
      body: JSON.stringify({ code }),
    })
  ).user

/** the signed-in user, or null — a null here is an answer, not an error */
export async function getSession(): Promise<User | null> {
  const { user } = await call<{ user: User | null }>('/auth')
  if (user) setMyServerId(user.id)
  return user
}

export async function signOut(): Promise<void> {
  try {
    await call('/auth', { method: 'DELETE' })
  } finally {
    setToken(null)
  }
}

/** permanent. `totp` is required when an authenticator is enrolled */
export async function deleteAccount(totp?: string): Promise<void> {
  await call('/profile', { method: 'DELETE', body: JSON.stringify({ confirm: 'DELETE', totp }) })
  setToken(null)
}

/** partial update; only the keys you pass are touched */
/** upload a profile photo; returns the `photo:` reference now on your profile */
export const uploadPhoto = (photoData: string): Promise<{ photoUrl: string }> =>
  call<{ photoUrl: string }>('/profile?step=photo', {
    method: 'POST',
    body: JSON.stringify({ photoData }),
  })

/**
 * What to put in an <img src> for a stored photoUrl. `photo:<id>:<v>` is an
 * uploaded image served by the API; anything else (a data URL from before
 * uploads, an external URL) is used as is. Needs BASE for the iOS build,
 * where a relative /api path would resolve against the app bundle.
 */
export function photoSrc(photoUrl: string): string {
  if (!photoUrl.startsWith('photo:')) return photoUrl
  const [, id, v] = photoUrl.split(':')
  return `${BASE}/api/users?photo=${encodeURIComponent(id)}&v=${encodeURIComponent(v ?? '')}`
}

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
 * Typeahead over the full UCI catalog. Returns [] rather than throwing on a
 * failed request, so the picker doesn't need a try/catch per keystroke — an
 * empty result and an unreachable server look the same to a typeahead, and
 * the picker lets you add a code as typed either way.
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

/**
 * The signed-in user's REAL id. The store needs it to name match threads —
 * matchThreadId() sorts the two ids, so feeding it ME_ID produces an id the
 * server never wrote.
 */
export const myServerIdOrNull = (): string | null => myServerId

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
  threads: Thread[]
  messages: Message[]
  /** ms each thread was last read, by thread id (opaque, like thread ids) */
  readAt?: Record<string, number>
  /** ms the bell was last opened */
  noticesSeenAt?: number
  /** bell notices for things that left no row behind */
  logged?: LoggedNotice[]
  /** people I've blocked */
  blocked?: string[]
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
  // thread ids are opaque here on purpose: a match thread's id is built from
  // both REAL ids in sorted order, so rewriting one to 'me' would produce a
  // name the server has never heard of
  // createdBy too: left as a real id, "did I make this group?" compared it
  // to 'me' and was never true
  threads: s.threads.map((t) => ({
    ...t,
    memberIds: t.memberIds.map(toLocal),
    createdBy: t.createdBy ? toLocal(t.createdBy) : undefined,
  })),
  messages: s.messages.map((m) => ({ ...m, fromId: toLocal(m.fromId) })),
  // Keyed by thread id and plain times: nothing to translate, but they have
  // to be carried. This object is rebuilt field by field, and leaving these
  // two out made read marks and the bell's seen time vanish on every load
  // while the server stored them correctly.
  readAt: s.readAt,
  noticesSeenAt: s.noticesSeenAt,
  // people in ME_ID space like everything else, or "did I leave?" never matches
  logged: (s.logged ?? []).map((n) => ({
    ...n,
    actorId: n.actorId ? toLocal(n.actorId) : undefined,
    subjectId: n.subjectId ? toLocal(n.subjectId) : undefined,
  })),
  // carried like readAt above: left out, Settings' blocked list would come
  // back empty on every load while the server still blocked them
  blocked: (s.blocked ?? []).map(toLocal),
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
    await call<TeamState>(`/teams?id=${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  )

export const disbandTeam = async (id: string): Promise<TeamState> =>
  localizeState(await call<TeamState>(`/teams?id=${encodeURIComponent(id)}`, { method: 'DELETE' }))

export const assignRole = async (
  teamId: string,
  userId: string,
  roleLabel: string,
): Promise<TeamState> =>
  localizeState(
    await call<TeamState>('/members', {
      method: 'PATCH',
      body: JSON.stringify({ teamId, userId: toServer(userId), roleLabel }),
    }),
  )

export const removeMember = async (teamId: string, userId: string): Promise<TeamState> =>
  localizeState(
    await call<TeamState>('/members', {
      method: 'DELETE',
      body: JSON.stringify({ teamId, userId: toServer(userId) }),
    }),
  )

export const transferOwnership = async (teamId: string, userId: string): Promise<TeamState> =>
  localizeState(
    await call<TeamState>('/members', {
      method: 'POST',
      body: JSON.stringify({ teamId, userId: toServer(userId) }),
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

/** `leaveTeamId`: the team at the same event you confirmed moving off */
export const answerRequest = async (id: string, accept: boolean, leaveTeamId?: string): Promise<TeamState> =>
  localizeState(
    await call<TeamState>(`/requests?id=${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ accept, ...(leaveTeamId ? { leaveTeamId } : {}) }),
    }),
  )

/** the asker takes back their own pending request (same route as rescinding an invite) */
export const withdrawRequest = async (id: string): Promise<TeamState> => rescindInvite(id)

/** owner withdraws an unanswered invite; inviting again later is a new invite */
export const rescindInvite = async (id: string): Promise<TeamState> =>
  localizeState(
    await call<TeamState>(`/requests?id=${encodeURIComponent(id)}`, { method: 'DELETE' }),
  )

// ----------------------------------------------------------- discovery

export const setInterest = async (
  userId: string,
  choice: 'yes' | 'later' | null,
): Promise<TeamState> =>
  localizeState(
    await call<TeamState>('/activity?kind=interest', {
      method: 'PUT',
      body: JSON.stringify({ userId: toServer(userId), choice }),
    }),
  )

/** stamps a conversation read, at server time; answers with that time */
export const markRead = async (threadId: string): Promise<{ threadId: string; readAt: number }> =>
  call('/activity?kind=read', { method: 'PUT', body: JSON.stringify({ threadId }) })

/** stamps the notification bell seen, at server time */
export const markNoticesSeen = async (): Promise<{ noticesSeenAt: number }> =>
  call('/activity?kind=notices', { method: 'PUT', body: JSON.stringify({}) })

export const setSaved = async (userId: string, saved: boolean): Promise<TeamState> =>
  localizeState(
    await call<TeamState>('/activity?kind=saved', {
      method: 'PUT',
      body: JSON.stringify({ userId: toServer(userId), saved }),
    }),
  )

/** this device wants the signed-in account's notifications (src/push.ts) */
export const savePushToken = async (token: string): Promise<void> => {
  await call('/activity?kind=push', { method: 'PUT', body: JSON.stringify({ token }) })
}

/** signing out on this device: stop sending here */
export const forgetPushToken = async (token: string): Promise<void> => {
  await call('/activity?kind=push', { method: 'DELETE', body: JSON.stringify({ token }) })
}

export const setBlocked = async (userId: string, blocked: boolean): Promise<TeamState> =>
  localizeState(
    await call<TeamState>('/activity?kind=block', {
      method: 'PUT',
      body: JSON.stringify({ userId: toServer(userId), blocked }),
    }),
  )

export type ReportReason = 'spam' | 'harassment' | 'inappropriate' | 'fake' | 'other'

export interface ReportInput {
  userId: string
  reason: ReportReason
  details?: string
  /** the chat it was filed from: its recent messages go along as evidence */
  threadId?: string
  /** block them in the same step */
  block?: boolean
}

export const sendReport = async (input: ReportInput): Promise<TeamState> =>
  localizeState(
    await call<TeamState>('/activity?kind=report', {
      method: 'POST',
      body: JSON.stringify({ ...input, userId: toServer(input.userId) }),
    }),
  )

/**
 * Returns the STORED message, so the caller can replace its optimistic copy
 * instead of holding a second one with a locally minted id until the next
 * full sync.
 */
/** `id` is the client's own (msg_…), so a retry can't post the message twice */
export async function postMessage(threadId: string, text: string, id: string): Promise<Message> {
  const { message } = await call<{ message: Message }>('/activity?kind=message', {
    method: 'POST',
    body: JSON.stringify({ threadId, text, id }),
  })
  return { ...message, fromId: toLocal(message.fromId) }
}

// ------------------------------------------------------------ group chats

export async function createGroup(
  name: string,
  imageHue: number,
  memberIds: string[],
): Promise<TeamState & { id: string }> {
  const res = await call<TeamState & { id: string }>('/activity?kind=group', {
    method: 'POST',
    body: JSON.stringify({ name, imageHue, memberIds: memberIds.map(toServer) }),
  })
  return { ...localizeState(res), id: res.id }
}

export const addToGroup = async (threadId: string, memberIds: string[]): Promise<TeamState> =>
  localizeState(
    await call<TeamState>('/activity?kind=group', {
      method: 'PUT',
      body: JSON.stringify({ threadId, memberIds: memberIds.map(toServer) }),
    }),
  )

/** the group's admin takes someone out; everyone else can only leave */
export const removeFromGroup = async (threadId: string, userId: string): Promise<TeamState> =>
  localizeState(
    await call<TeamState>('/activity?kind=group', {
      method: 'DELETE',
      body: JSON.stringify({ threadId, userId: toServer(userId) }),
    }),
  )

export const leaveGroup = async (threadId: string): Promise<TeamState> =>
  localizeState(
    await call<TeamState>('/activity?kind=group', {
      method: 'DELETE',
      body: JSON.stringify({ threadId }),
    }),
  )

/** both curated catalogs, in one round trip */
export async function fetchEvents(): Promise<{ events: CampusEvent[]; opportunities: Opportunity[] }> {
  const { events, opportunities } = await call<{ events: CampusEvent[]; opportunities?: Opportunity[] }>('/events')
  return { events, opportunities: opportunities ?? [] }
}
