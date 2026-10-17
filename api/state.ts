import { route } from './_lib/http.js'
import { requireUserId } from './_lib/session.js'
import { loadTeamState } from './_lib/teams.js'

/**
 * GET /api/state — everything the signed-in user's app needs, in one call.
 *
 * The client hydrates from this on boot. Six separate GETs would be six cold
 * starts before the first paint; this is one.
 */
export default route({
  GET: async (req) => loadTeamState(await requireUserId(req)),
})
