import { one, sql } from './_lib/db.js'
import { ApiError, arr, badRequest, bool, int, readBody, route, str } from './_lib/http.js'
import { assertClean } from './_lib/filter.js'
import { logNotice } from './_lib/notices.js'
import { clearSessionCookie, requireUserId } from './_lib/session.js'
import { generateSecret, otpauthUri, prettySecret, verifyTotp } from './_lib/totp.js'
import { loadUser } from './_lib/users.js'

/**
 * GET   /api/profile — my full profile (email and 2FA state included)
 * PATCH /api/profile — partial update; only the keys present are touched
 * POST  /api/profile?step=photo — upload a profile photo (JPEG data URL)
 * POST  /api/profile?step=totp-begin|totp-confirm|totp-disable — authenticator
 * DELETE /api/profile { confirm: 'DELETE', totp? } — delete the account
 *
 * Every field here is optional by design. Setup is skippable, so a profile
 * with nothing but a name is valid and must round-trip cleanly — the matcher
 * excludes missing factors rather than penalizing them, so a partial save is
 * never worse than no save.
 *
 * `totpSecret` and `totpEnabled` are NOT patchable and never were — PATCH
 * silently ignored them, which is why the old in-browser enrollment never
 * actually reached the database. They move through the POST steps below,
 * where the server generates the secret and checks the code. `?step=` rather
 * than new routes because the Hobby plan allows 12 functions and `api/` is at
 * exactly 12.
 */

const MAX = { name: 60, major: 40, bio: 160, lookingFor: 80, skills: 40, classes: 12, clubs: 8, roles: 7 }
// club names come from ZotSpot (src/data/clubs.ts) and run to ~110 characters
const CLUB_MAX = 120

/**
 * `photo_url` holds either a URL, a `gen:<hue>` tile, or a small data URL from
 * the upload control, so it needs room for base64 — but not unlimited room:
 * GET /api/users returns photo_url for EVERY user in the grid, so a megabyte
 * each would be a megabyte each on a phone.
 *
 * 8000 characters is about 6 KB, which a 96x96 JPEG fits inside comfortably.
 * ProfileSetup downscales to that before sending.
 */
const PHOTO_MAX = 8000
/** a 512px JPEG upload, base64; ~60-120 KB in practice, so this is generous */
const PHOTO_DATA_MAX = 700_000

export default route({
  GET: async (req) => ({ user: await loadUser(await requireUserId(req)) }),

  /**
   * Delete my account, from inside the app (App Store guideline 5.1.1(v)
   * requires it; the privacy policy promises it).
   *
   * The foreign keys do most of it: profile, swipes, bookmarks, blocks,
   * sessions, devices, roster seats, thread memberships and every message
   * sent all cascade. What they'd do SILENTLY is the part handled here:
   * a team I own would vanish from its members' screens with no word, and a
   * team I'm on would lose a person the owner was never told about. Both get
   * the same bell notice a disband or a leave gets, in the same transaction.
   *
   * Kept on purpose: reports, by me or about me, with the name snapshotted
   * (reports.reported_id is `set null`). A report has to outlive the account
   * it's about, or deleting yourself would delete the evidence.
   *
   * With an authenticator enrolled it needs a current code, as turning the
   * authenticator off does: a stolen session must not be able to do this.
   */
  DELETE: async (req, res) => {
    const userId = await requireUserId(req)
    const body = readBody(req)
    if (str(body, 'confirm', { max: 10 }) !== 'DELETE') throw badRequest('Type DELETE to confirm.')
    const db = sql()
    const [me] = (await db`
      select email, totp_enabled, totp_secret from users where id = ${userId}
    `) as { email: string; totp_enabled: boolean; totp_secret: string | null }[]
    if (me.totp_enabled && me.totp_secret) {
      const code = str(body, 'totp', { max: 10 }) ?? ''
      if (!verifyTotp(me.totp_secret, code)) {
        throw new ApiError(403, 'Enter a current code from your authenticator to delete your account.')
      }
    }

    const [owned, joined] = (await Promise.all([
      db`
        select t.id, t.name,
               coalesce(array(
                 select user_id from team_members where team_id = t.id
                 union
                 select user_id from join_requests where team_id = t.id and status = 'pending'
               ), '{}') as affected
          from teams t where t.owner_id = ${userId}
      `,
      db`
        select t.id, t.name, t.owner_id from team_members m join teams t on t.id = m.team_id
         where m.user_id = ${userId}
      `,
    ])) as [{ id: string; name: string; affected: string[] }[], { id: string; name: string; owner_id: string }[]]

    await db.transaction([
      ...owned.map((t) =>
        logNotice(db, { kind: 'disbanded', label: t.name, actorId: userId, teamId: t.id, recipients: t.affected }),
      ),
      ...joined.map((t) =>
        // no subjectId: it cascades, and would take the notice with the account
        logNotice(db, { kind: 'left', label: t.name, actorId: userId, teamId: t.id, recipients: [t.owner_id] }),
      ),
      // keyed by address, not id, so no cascade reaches them
      db`delete from email_codes where email = ${me.email}`,
      db`delete from auth_attempts where key = ${`email:${me.email}`}`,
      // nobody is told about a notice they can no longer open
      db`update notice_log set recipients = array_remove(recipients, ${userId}::uuid) where ${userId}::uuid = any(recipients)`,
      db`delete from users where id = ${userId}`,
    ])
    clearSessionCookie(res)
    return { deleted: true }
  },

  /**
   * Enrolling an authenticator, in two halves.
   *
   * The secret goes to `totp_pending_secret` first and only becomes the live
   * `totp_secret` once a code generated from it comes back. Writing the live
   * secret at generation time is how you lock someone out of their own
   * account: if they never finish scanning, every future sign-in demands a
   * code from an authenticator they don't have.
   */
  POST: async (req) => {
    const userId = await requireUserId(req)
    const step = req.query.step
    const db = sql()

    if (step === 'totp-begin') {
      // The review account is shared with whoever reviews the next build: an
      // authenticator enrolled by one reviewer would lock out the next.
      const [{ cohort }] = (await db`select cohort from users where id = ${userId}`) as { cohort: string }[]
      if (cohort === 'review') throw badRequest('The App Review account can’t add an authenticator.')
      const secret = generateSecret()
      await db`update users set totp_pending_secret = ${secret} where id = ${userId}`
      const user = await loadUser(userId)
      return {
        secret,
        pretty: prettySecret(secret),
        // Tapping this on a phone opens Duo Mobile (or any authenticator)
        // with the account filled in, which beats a QR code when the app and
        // the authenticator are on the same device.
        uri: otpauthUri(secret, user?.email ?? 'account'),
      }
    }

    if (step === 'totp-confirm') {
      const code = str(readBody(req), 'code', { max: 10, required: true })!
      const row = one(
        (await db`select totp_pending_secret from users where id = ${userId}`) as {
          totp_pending_secret: string | null
        }[],
      )
      const pending = row?.totp_pending_secret
      if (!pending) throw badRequest('Start the setup again. There’s nothing waiting to confirm.')
      if (!verifyTotp(pending, code)) {
        throw badRequest('That code isn’t right. Check the app and try the next one.')
      }
      await db`
        update users set totp_secret = ${pending}, totp_enabled = true,
                         totp_pending_secret = null, updated_at = now()
        where id = ${userId}
      `
      return { user: await loadUser(userId) }
    }

    if (step === 'totp-disable') {
      // A CURRENT CODE IS REQUIRED to turn it off. Without that, a stolen
      // session could strip the second factor and the factor protects
      // nothing it didn't already protect.
      const code = str(readBody(req), 'code', { max: 10, required: true })!
      const row = one(
        (await db`select totp_secret, totp_enabled from users where id = ${userId}`) as {
          totp_secret: string | null
          totp_enabled: boolean
        }[],
      )
      if (!row?.totp_enabled || !row.totp_secret) {
        return { user: await loadUser(userId) } // already off; nothing to do
      }
      if (!verifyTotp(row.totp_secret, code)) {
        throw new ApiError(403, 'Enter a current code from your authenticator to turn this off.')
      }
      await db`
        update users set totp_secret = null, totp_enabled = false,
                         totp_pending_secret = null, updated_at = now()
        where id = ${userId}
      `
      return { user: await loadUser(userId) }
    }

    // A profile photo: a JPEG data URL, already cropped and resized by the
    // app. Stored apart from photo_url so the people list stays small; see
    // the photo_data note in db/schema.sql.
    if (step === 'photo') {
      const raw = readBody(req).photoData
      const m = typeof raw === 'string' ? /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(raw) : null
      if (!m) throw badRequest('Send the photo as a JPEG.')
      if (m[1].length > PHOTO_DATA_MAX) throw badRequest('That photo is too large. Choose a smaller image.')
      const photoUrl = `photo:${userId}:${Date.now().toString(36)}`
      await db`
        update users set photo_data = ${m[1]}, photo_url = ${photoUrl}, updated_at = now()
        where id = ${userId}
      `
      return { photoUrl }
    }

    throw badRequest('step must be "photo", "totp-begin", "totp-confirm" or "totp-disable".')
  },

  PATCH: async (req) => {
    const userId = await requireUserId(req)
    const body = readBody(req)
    // everything on a profile is shown campus-wide
    assertClean(body, 'public')
    const db = sql()

    // ---- scalar columns. coalesce keeps an absent key as "don't touch".
    const name = str(body, 'name', { max: MAX.name })
    // Checked BEFORE str(), which TRUNCATES by design — right for a long bio,
    // silently destructive for an image. A data URL cut mid-base64 is still a
    // 200 and still a stored row, and the only symptom is a broken picture
    // that falls back to initials, so the upload looks like it worked and the
    // photo is simply gone on reload. Reject it and say so instead.
    const rawPhoto = body.photoUrl
    if (typeof rawPhoto === 'string' && rawPhoto.length > PHOTO_MAX) {
      throw badRequest('That photo is too large to store. Choose a smaller image.', {
        photoUrl: `Must be under ${PHOTO_MAX} characters once encoded`,
      })
    }
    const photoUrl = str(body, 'photoUrl', { max: PHOTO_MAX })
    // `photo:<id>:<v>` points at an uploaded image. Only your own: anything
    // else would let you wear someone else's photo.
    if (photoUrl?.startsWith('photo:') && !photoUrl.startsWith(`photo:${userId}:`)) {
      throw badRequest('That photo isn’t yours.')
    }
    const year = str(body, 'year', { max: 20 })
    const major = str(body, 'major', { max: MAX.major })
    const majorId = str(body, 'majorId', { max: 60 })
    const bio = str(body, 'bio', { max: MAX.bio })
    const lookingFor = str(body, 'lookingFor', { max: MAX.lookingFor })
    const commitment = int(body, 'commitment', 1, 4)
    const matchOnYear = bool(body, 'matchOnYear')
    const openToJoin = bool(body, 'openToJoin')
    const style = readStyle(body)

    await db`
      update users set
        name          = coalesce(${name ?? null}, name),
        photo_url     = coalesce(${photoUrl ?? null}, photo_url),
        -- choosing a colour tile (or clearing it) drops the stored image
        photo_data    = case when ${photoUrl ?? null}::text is not null
                              and ${photoUrl ?? null}::text not like 'photo:%'
                             then null else photo_data end,
        year          = coalesce(${year ?? null}, year),
        major         = coalesce(${major ?? null}, major),
        -- clearing the major (major: '') clears its id too; keeping the id
        -- brought the old major's field and events straight back (QA audit)
        major_id      = case when ${major ?? null}::text = '' then null
                             else coalesce(${majorId ?? null}, major_id) end,
        bio           = coalesce(${bio ?? null}, bio),
        looking_for   = coalesce(${lookingFor ?? null}, looking_for),
        commitment    = coalesce(${commitment ?? null}, commitment),
        match_on_year = coalesce(${matchOnYear ?? null}, match_on_year),
        open_to_join  = coalesce(${openToJoin ?? null}, open_to_join),
        style         = coalesce(${style ?? null}, style),
        last_active_at = now(),
        updated_at     = now()
      where id = ${userId}
    `

    // ---- collections: replace-in-full when the key is present. The client
    // always sends the whole list it's showing, so a diff would only add a
    // way for the two to drift apart.
    const skills = arr(body, 'skills')
    if (skills) {
      const parsed = skills.slice(0, MAX.skills).map(parseSkill)
      await db`delete from user_skills where user_id = ${userId}`
      for (const s of parsed) {
        await db`
          insert into user_skills (user_id, name, level, evidence)
          values (${userId}, ${s.name}, ${s.level}, ${s.evidence})
          on conflict (user_id, name) do update
            set level = excluded.level, evidence = excluded.evidence
        `
      }
    }

    const classes = arr(body, 'classes')
    if (classes) {
      const parsed = classes.slice(0, MAX.classes).map(parseClass)
      await db`delete from user_classes where user_id = ${userId}`
      for (const c of parsed) {
        await db`
          insert into user_classes (user_id, code, visible)
          values (${userId}, ${c.code}, ${c.visible})
          on conflict (user_id, code) do update set visible = excluded.visible
        `
      }
    }

    const completed = arr(body, 'completedClasses')
    if (completed) {
      const codes = dedupe(completed.map(c => text(c, 'completedClasses[]', 20).toUpperCase())).slice(0, 40)
      await db`delete from user_completed_classes where user_id = ${userId}`
      for (const code of codes) {
        await db`insert into user_completed_classes (user_id, code) values (${userId}, ${code}) on conflict do nothing`
      }
    }

    const clubs = arr(body, 'clubs')
    if (clubs) {
      const names = dedupe(clubs.map((c) => text(c, 'clubs', CLUB_MAX))).slice(0, MAX.clubs)
      await db`delete from user_clubs where user_id = ${userId}`
      for (const club of names) {
        await db`insert into user_clubs (user_id, club) values (${userId}, ${club})
                 on conflict do nothing`
      }
    }

    const desiredRoles = arr(body, 'desiredRoles')
    if (desiredRoles) {
      const names = dedupe(desiredRoles.map((r) => text(r, 'desiredRoles', 40))).slice(0, MAX.roles)
      await db`delete from user_roles where user_id = ${userId}`
      for (const role of names) {
        await db`insert into user_roles (user_id, role) values (${userId}, ${role})
                 on conflict do nothing`
      }
    }

    const interested = arr(body, 'interestedEventIds')
    if (interested) {
      const ids = dedupe(interested.map((i) => text(i, 'interestedEventIds', 40)))
      await db`delete from user_event_interest where user_id = ${userId}`
      for (const eventId of ids) {
        await db`insert into user_event_interest (user_id, event_id) values (${userId}, ${eventId})
                 on conflict do nothing`
      }
    }

    const preferred = arr(body, 'preferredTypes')
    if (preferred) {
      const types = dedupe(preferred.map((t) => text(t, 'preferredTypes', 40)))
      await db`delete from user_preferred_types where user_id = ${userId}`
      for (const type of types) {
        await db`insert into user_preferred_types (user_id, type) values (${userId}, ${type})
                 on conflict do nothing`
      }
    }

    return { user: await loadUser(userId) }
  },
})

// ------------------------------------------------------------------ parsing

const text = (value: unknown, field: string, max: number): string => {
  if (typeof value !== 'string' || !value.trim()) throw badRequest(`"${field}" holds empty values.`)
  return value.trim().slice(0, max)
}

const dedupe = (list: string[]) => [...new Set(list)]

function parseSkill(raw: unknown) {
  if (!raw || typeof raw !== 'object') throw badRequest('Each skill must be an object.')
  const s = raw as Record<string, unknown>
  const level = Number(s.level)
  if (!Number.isInteger(level) || level < 1 || level > 3)
    throw badRequest('Skill level must be 1, 2, or 3.')
  const evidence = typeof s.evidence === 'string' ? s.evidence.trim().slice(0, 90) : ''
  return {
    name: text(s.name, 'skills[].name', 60),
    level,
    // '' is stored as null so the matcher's "no evidence" discount sees one
    // representation of missing, not two
    evidence: evidence || null,
  }
}

function parseClass(raw: unknown) {
  if (!raw || typeof raw !== 'object') throw badRequest('Each class must be an object.')
  const c = raw as Record<string, unknown>
  return {
    code: text(c.code, 'classes[].code', 20).toUpperCase(),
    visible: c.visible !== false,
  }
}

/** the 5 working-style axes; anything else is rejected rather than padded */
function readStyle(body: Record<string, unknown>): number[] | undefined {
  const raw = body.style
  if (raw === undefined || raw === null) return undefined
  if (!Array.isArray(raw) || raw.length !== 5)
    throw badRequest('"style" must be 5 numbers, one per axis.')
  return raw.map((v) => {
    const n = Number(v)
    if (!Number.isFinite(n) || n < 0 || n > 1) throw badRequest('Style axes must be between 0 and 1.')
    return n
  })
}
