import type { CampusEvent, User } from '../types'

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
  return user
}

/** the signed-in user, or null — a null here is an answer, not an error */
export async function getSession(): Promise<User | null> {
  const { user } = await call<{ user: User | null }>('/auth/session')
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

export async function fetchEvents(): Promise<CampusEvent[]> {
  const { events } = await call<{ events: CampusEvent[] }>('/events')
  return events
}
