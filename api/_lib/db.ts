import { neon, type NeonQueryFunction } from '@neondatabase/serverless'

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
