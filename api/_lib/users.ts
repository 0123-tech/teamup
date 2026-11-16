import type { ClassRef, ProjectType, Skill, SkillLevel, User } from '../../src/types.js'
import { one, sql } from './db.js'

/**
 * Row → client `User` mapping. The client's type is the contract, so it's
 * imported rather than restated here — it's a type-only import, erased at
 * build time, so the bundle never reaches into src/.
 */

interface UserRow {
  id: string
  email: string
  name: string
  photo_url: string
  year: string
  major: string
  major_id: string | null
  bio: string
  looking_for: string | null
  commitment: number
  style: number[] | null
  match_on_year: boolean
  open_to_join: boolean
  totp_enabled: boolean
  last_active_at: string
}

const daysSince = (iso: string) =>
  Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000))

/**
 * Builds the client shape. `skills`/`classes`/`clubs` etc. are loaded in one
 * round trip for the whole batch rather than per user — the candidate list is
 * the hot path and N+1 queries there would be felt immediately.
 */
export async function loadUsers(ids: string[]): Promise<User[]> {
  if (ids.length === 0) return []
  const db = sql()
  const [rowsRaw, skillsRaw, classesRaw, doneRaw, clubsRaw, rolesRaw, interestsRaw, typesRaw, fullRaw] =
    await Promise.all([
    db`
      select id, email, name, photo_url, year, major, major_id, bio, looking_for,
             commitment, style, match_on_year, open_to_join, totp_enabled, last_active_at
      from users where id = any(${ids})
    `,
    db`select user_id, name, level, evidence from user_skills where user_id = any(${ids})`,
    db`select user_id, code, visible from user_classes where user_id = any(${ids})`,
    // Completed coursework. The write path (PATCH /api/profile) landed without
    // this read, which is the openToJoin bug exactly: the rows went in and
    // nothing ever brought them back, so the setup screen reopened empty every
    // time and looked like it had failed to save.
    db`select user_id, code from user_completed_classes where user_id = any(${ids})`,
    db`select user_id, club from user_clubs where user_id = any(${ids})`,
    db`select user_id, role from user_roles where user_id = any(${ids})`,
    db`select user_id, event_id from user_event_interest where user_id = any(${ids})`,
    db`select user_id, type from user_preferred_types where user_id = any(${ids})`,
    // Who is already on a team with no seat left. This is a real query now;
    // it was hardcoded `false` for every user, which quietly removed the
    // availability half of the matcher's activity factor.
    db`
      with fill as (
        select t.id as team_id, t.owner_id, t.size,
               1 + (
                 select count(*) from team_members m
                  where m.team_id = t.id and m.user_id <> t.owner_id
               ) as filled
          from teams t
      ),
      seated as (
        select owner_id as user_id, team_id from fill
        union all
        select m.user_id, m.team_id from team_members m
      )
      select distinct s.user_id from seated s
        join fill f on f.team_id = s.team_id
       where s.user_id = any(${ids}) and f.filled >= f.size
    `,
  ])

  const rows = rowsRaw as UserRow[]
  const skills = skillsRaw as { user_id: string; name: string; level: number; evidence: string | null }[]
  const classes = classesRaw as { user_id: string; code: string; visible: boolean }[]
  const done = doneRaw as { user_id: string; code: string }[]
  const clubs = clubsRaw as { user_id: string; club: string }[]
  const roles = rolesRaw as { user_id: string; role: string }[]
  const interests = interestsRaw as { user_id: string; event_id: string }[]
  const types = typesRaw as { user_id: string; type: string }[]
  const onFullTeam = new Set((fullRaw as { user_id: string }[]).map((r) => r.user_id))

  const group = <T, V>(list: T[], key: (t: T) => string, value: (t: T) => V) => {
    const map = new Map<string, V[]>()
    for (const item of list) {
      const k = key(item)
      const bucket = map.get(k)
      if (bucket) bucket.push(value(item))
      else map.set(k, [value(item)])
    }
    return map
  }

  const skillsBy = group(
    skills,
    (s) => s.user_id,
    (s): Skill => ({
      name: s.name,
      level: s.level as SkillLevel,
      // null and '' both mean "no evidence" to the matcher's discount
      evidence: s.evidence ?? undefined,
    }),
  )
  const classesBy = group(
    classes,
    (c) => c.user_id,
    (c): ClassRef => ({ code: c.code, visible: c.visible }),
  )
  const doneBy = group(done, (c) => c.user_id, (c) => c.code)
  const clubsBy = group(clubs, (c) => c.user_id, (c) => c.club)
  const rolesBy = group(roles, (r) => r.user_id, (r) => r.role)
  const interestsBy = group(interests, (i) => i.user_id, (i) => i.event_id)
  const typesBy = group(types, (t) => t.user_id, (t) => t.type as ProjectType)

  return rows.map((row) =>
    toUser(row, { skillsBy, classesBy, doneBy, clubsBy, rolesBy, interestsBy, typesBy, onFullTeam }),
  )
}

export async function loadUser(id: string): Promise<User | undefined> {
  return one(await loadUsers([id]))
}

interface Lookups {
  skillsBy: Map<string, Skill[]>
  classesBy: Map<string, ClassRef[]>
  doneBy: Map<string, string[]>
  clubsBy: Map<string, string[]>
  rolesBy: Map<string, string[]>
  interestsBy: Map<string, string[]>
  typesBy: Map<string, ProjectType[]>
  onFullTeam: Set<string>
}

function toUser(row: UserRow, l: Lookups): User {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    photoUrl: row.photo_url,
    year: row.year,
    major: row.major,
    majorId: row.major_id ?? undefined,
    bio: row.bio,
    lookingFor: row.looking_for ?? undefined,
    skills: l.skillsBy.get(row.id) ?? [],
    classes: l.classesBy.get(row.id) ?? [],
    completedClasses: l.doneBy.get(row.id) ?? [],
    clubs: l.clubsBy.get(row.id) ?? [],
    desiredRoles: l.rolesBy.get(row.id) ?? [],
    commitment: row.commitment as User['commitment'],
    style: row.style ?? undefined,
    matchOnYear: row.match_on_year,
    openToJoin: row.open_to_join,
    totpEnabled: row.totp_enabled,
    lastActiveDaysAgo: daysSince(row.last_active_at),
    onFullTeam: l.onFullTeam.has(row.id),
    interestedEventIds: l.interestsBy.get(row.id) ?? [],
    preferredTypes: l.typesBy.get(row.id) ?? [],
  }
}

/**
 * Strips everything private before a user is shown to anyone else. Email,
 * TOTP state and hidden classes are the account's business, not the campus's.
 */
export function publicUser(user: User): User {
  const { email: _email, totpEnabled: _totp, totpSecret: _secret, ...rest } = user
  return { ...rest, classes: user.classes.filter((c) => c.visible) }
}
