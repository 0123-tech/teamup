import { route } from '../_lib/http.js'
import { clearSessionCookie, currentUserId, destroySession } from '../_lib/session.js'
import { loadUser } from '../_lib/users.js'

/**
 * GET    /api/auth/session — who am I? { user } or { user: null }
 * DELETE /api/auth/session — sign out (revokes the row, not just the cookie)
 *
 * GET answers 200 with a null user rather than 401: "not signed in" is a
 * normal answer to this question, and the client shouldn't have to treat its
 * own boot-up check as an error.
 */
export default route({
  GET: async (req) => {
    const userId = await currentUserId(req)
    if (!userId) return { user: null }
    return { user: await loadUser(userId) }
  },

  DELETE: async (req, res) => {
    await destroySession(req)
    clearSessionCookie(res)
    return { signedOut: true }
  },
})
