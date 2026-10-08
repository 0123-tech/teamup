import { hasDatabase, sql } from './_lib/db.js'
import { route } from './_lib/http.js'

/**
 * GET /api/health — is the backend actually wired up?
 *
 * The client hits this once at boot to decide whether to run against the API
 * or fall back to seeded state, so it has to answer even when the database is
 * missing or unreachable: a 200 saying "no database" is useful, a 500 is not.
 */
export default route({
  GET: async () => {
    if (!hasDatabase()) return { ok: true, database: 'unconfigured' }
    try {
      const rows = (await sql()`select count(*)::int as n from users`) as { n: number }[]
      return { ok: true, database: 'ready', users: rows[0]?.n ?? 0 }
    } catch (err) {
      console.error('[api] health check failed', err)
      return { ok: true, database: 'unreachable' }
    }
  },
})
