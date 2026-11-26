import { neon, neonConfig, type NeonQueryFunction } from '@neondatabase/serverless'

/**
 * Retry a query whose DNS lookup failed, and nothing else.
 *
 * The http driver sends every statement as its own fetch, so one request does
 * several lookups. Under load (check:crowd's 50 people, on a laptop) a lookup
 * now and then came back ENOTFOUND, and a request that had ALREADY written its
 * row 500'd on the read after it: the client was told "failed" about a request
 * that was sitting in the database. A failed lookup means the query never left
 * the machine, so sending it again can't apply it twice. Any other error (a
 * reset mid-flight could follow a commit) is not retried.
 */
const DNS_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN'])
const dnsFailed = (err: unknown) => {
  const cause = (err as { cause?: { code?: string } })?.cause
  return !!cause?.code && DNS_CODES.has(cause.code)
}
neonConfig.fetchFunction = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetch(input, init)
    } catch (err) {
      if (attempt >= 3 || !dnsFailed(err)) throw err
      await new Promise((r) => setTimeout(r, 100 * 2 ** attempt))
    }
  }
}

/**
 * Neon connection, created lazily.
 *
 * `neon()` throws when DATABASE_URL is missing, so calling it at module scope
 * would take down every function in the deployment — including the ones that
 * don't touch the database — the moment an env var goes missing. Deferring it
 * to first query keeps the failure local to the request that needs it.
 *
 * Do NOT wrap this in a Proxy: the pattern reads well but breaks libraries
 * that introspect the client object.
 */
let cached: NeonQueryFunction<false, false> | null = null

export function sql(): NeonQueryFunction<false, false> {
  if (!cached) {
    const url = process.env.DATABASE_URL
    if (!url) {
      throw new Error(
        'DATABASE_URL is not set. Provision Neon (vercel integration add neon), ' +
          'then `vercel env pull .env.local`.',
      )
    }
    cached = neon(url)
  }
  return cached
}

/** true when the deployment has a database wired up at all */
export const hasDatabase = () => !!process.env.DATABASE_URL

/** first row or undefined — the shape almost every lookup here wants */
export const one = <T>(rows: T[]): T | undefined => rows[0]
