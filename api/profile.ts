import { sql } from './_lib/db.js'
import { arr, badRequest, bool, int, readBody, route, str } from './_lib/http.js'
import { requireUserId } from './_lib/session.js'
import { loadUser } from './_lib/users.js'

/**
 * GET   /api/profile — my full profile (email and 2FA state included)
 * PATCH /api/profile — partial update; only the keys present are touched
 *
 * Every field here is optional by design. Setup is skippable, so a profile
 * with nothing but a name is valid and must round-trip cleanly — the matcher
 * excludes missing factors rather than penalizing them, so a partial save is
 * never worse than no save.
 */

const MAX = { name: 60, major: 40, bio: 160, lookingFor: 80, skills: 40, classes: 12, clubs: 8, roles: 7 }

export default route({
  GET: async (req) => ({ user: await loadUser(await requireUserId(req)) }),

  PATCH: async (req) => {
    const userId = await requireUserId(req)
    const body = readBody(req)
    const db = sql()

    // ---- scalar columns. coalesce keeps an absent key as "don't touch".
    const name = str(body, 'name', { max: MAX.name })
    const photoUrl = str(body, 'photoUrl', { max: 2000 })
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
        year          = coalesce(${year ?? null}, year),
        major         = coalesce(${major ?? null}, major),
        major_id      = coalesce(${majorId ?? null}, major_id),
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

    const clubs = arr(body, 'clubs')
    if (clubs) {
      const names = dedupe(clubs.map((c) => text(c, 'clubs', 60))).slice(0, MAX.clubs)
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
