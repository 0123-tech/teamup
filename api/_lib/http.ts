import type { VercelRequest, VercelResponse } from '@vercel/node'

/**
 * Small request/response helpers shared by every endpoint. No framework —
 * Vercel Functions already give us a parsed JSON body and a Node response.
 */

/** an error with an HTTP status, so handlers can just throw */
export class ApiError extends Error {
  status: number
  details?: Record<string, string>
  constructor(status: number, message: string, details?: Record<string, string>) {
    super(message)
    this.status = status
    this.details = details
  }
}

export const badRequest = (message: string, details?: Record<string, string>) =>
  new ApiError(400, message, details)
export const unauthorized = (message = 'Sign in to continue') => new ApiError(401, message)
export const notFound = (message = 'Not found') => new ApiError(404, message)

type Handler = (req: VercelRequest, res: VercelResponse) => Promise<unknown>

/**
 * Wraps a handler with method routing and error translation. Handlers return
 * a value (serialized as JSON) or call res themselves and return undefined.
 *
 * Unexpected errors are logged in full and answered with a generic message —
 * a Postgres error string can name tables and columns, which is not something
 * to hand to the internet.
 */
export function route(handlers: Partial<Record<string, Handler>>) {
  const allowed = Object.keys(handlers)
  return async (req: VercelRequest, res: VercelResponse) => {
    applyCors(req, res)
    if (req.method === 'OPTIONS') {
      res.status(204).end()
      return
    }
    const handler = handlers[req.method ?? 'GET']
    if (!handler) {
      res.setHeader('allow', allowed.join(', '))
      res.status(405).json({ error: `${req.method} not allowed here` })
      return
    }
    try {
      const body = await handler(req, res)
      if (res.writableEnded) return
      res.status(200).json(body ?? {})
    } catch (err) {
      if (err instanceof ApiError) {
        res.status(err.status).json({ error: err.message, details: err.details })
        return
      }
      // 23503 is a foreign-key violation: the row points at a person or team
      // that no longer exists — someone deleted their account between your
      // screen loading and your tap. That's a 404 the client can handle, not
      // our 500. check:monkey found it by bookmarking a deleted account.
      if ((err as { code?: string })?.code === '23503') {
        res.status(404).json({ error: 'That person or team is no longer on TeamUp.' })
        return
      }
      console.error('[api] unhandled error', err)
      res.status(500).json({ error: 'Something went wrong on our end.' })
    }
  }
}

/**
 * The iOS build is a Capacitor webview served from capacitor://localhost, so
 * every API call from the app is cross-origin. Allow the app's own origins
 * and whatever ALLOWED_ORIGINS names; same-origin web requests don't need it.
 */
const STATIC_ORIGINS = ['capacitor://localhost', 'http://localhost:5173', 'http://localhost:3000']

function applyCors(req: VercelRequest, res: VercelResponse) {
  const origin = req.headers.origin
  if (!origin) return
  const extra = (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const allowed = [...STATIC_ORIGINS, ...extra]
  // preview deployments get a rotating hostname, so allow the project's own
  const isVercelPreview = /^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(origin)
  if (allowed.includes(origin) || isVercelPreview) {
    res.setHeader('access-control-allow-origin', origin)
    res.setHeader('access-control-allow-credentials', 'true')
    res.setHeader('access-control-allow-headers', 'content-type, authorization')
    // PUT was missing, and only the iOS app is cross-origin, so only it
    // noticed: every PUT (bell seen, read marks, swipes, saves, blocks, the
    // push token) was refused at preflight while the website worked
    res.setHeader('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
    res.setHeader('vary', 'origin')
  }
}

// ------------------------------------------------------------------ input

const asRecord = (body: unknown): Record<string, unknown> =>
  body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {}

export function readBody(req: VercelRequest): Record<string, unknown> {
  // Vercel parses application/json for us; a string body means a different
  // content-type got through, so try once and fail loudly rather than silently
  // treating a malformed payload as an empty object.
  if (typeof req.body === 'string' && req.body.trim()) {
    try {
      return asRecord(JSON.parse(req.body))
    } catch {
      throw badRequest('Request body must be JSON.')
    }
  }
  return asRecord(req.body)
}

export function str(
  body: Record<string, unknown>,
  key: string,
  opts: { max?: number; required?: boolean } = {},
): string | undefined {
  const raw = body[key]
  if (raw === undefined || raw === null) {
    if (opts.required) throw badRequest(`Missing "${key}".`)
    return undefined
  }
  if (typeof raw !== 'string') throw badRequest(`"${key}" must be text.`)
  const value = raw.trim()
  if (opts.required && !value) throw badRequest(`"${key}" can't be empty.`)
  // truncate rather than reject: a too-long bio is a UI slip, not an attack,
  // and the client already enforces the same caps
  return opts.max ? value.slice(0, opts.max) : value
}

/**
 * A user id from the client. Every user-id column is `uuid` with a foreign key
 * now, so an id that isn't one would reach Postgres and come back as a 500
 * with a type error — a client mistake answered as a server fault. This turns
 * it into the 400 it is, before any query runs.
 */
export function uuid(
  body: Record<string, unknown>,
  key: string,
  opts: { required?: boolean } = {},
): string | undefined {
  const value = str(body, key, { max: 36, required: opts.required })
  if (value === undefined) return undefined
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw badRequest(`"${key}" is not a user id.`)
  }
  return value.toLowerCase()
}

export function int(
  body: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
): number | undefined {
  const raw = body[key]
  if (raw === undefined || raw === null) return undefined
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isInteger(n) || n < min || n > max)
    throw badRequest(`"${key}" must be a whole number from ${min} to ${max}.`)
  return n
}

export function bool(body: Record<string, unknown>, key: string): boolean | undefined {
  const raw = body[key]
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'boolean') throw badRequest(`"${key}" must be true or false.`)
  return raw
}

export function arr(body: Record<string, unknown>, key: string): unknown[] | undefined {
  const raw = body[key]
  if (raw === undefined || raw === null) return undefined
  if (!Array.isArray(raw)) throw badRequest(`"${key}" must be a list.`)
  return raw
}
