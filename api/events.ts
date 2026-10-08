import type { CampusEvent } from '../src/types.ts'
import { sql } from './_lib/db.js'
import { route } from './_lib/http.js'

/**
 * GET /api/events — the campus event catalog.
 *
 * Public: events are the one thing worth seeing before you have an account,
 * and nothing here is personal. Cached at the edge because the catalog is
 * curated and changes a few times a week at most.
 */
interface EventRow {
  id: string
  name: string
  type: string
  image_url: string | null
  date: string
  time: string | null
  location: string
  map_url: string | null
  teams_forming: number
  hot: boolean
  description: string | null
  deadline: string | null
  cost: string | null
  team_rules: string | null
  bring: string | null
  prizes: string | null
  organizer: string | null
  contact: string | null
  registration_url: string | null
  domains: string[]
}

const undef = <T>(v: T | null): T | undefined => v ?? undefined

export default route({
  GET: async (_req, res) => {
    const rows = (await sql()`select * from events order by id`) as EventRow[]
    res.setHeader('cache-control', 's-maxage=300, stale-while-revalidate=3600')
    const events: CampusEvent[] = rows.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      imageUrl: undef(r.image_url),
      date: r.date,
      time: undef(r.time),
      location: r.location,
      mapUrl: undef(r.map_url),
      teamsForming: r.teams_forming,
      hot: r.hot,
      description: undef(r.description),
      deadline: undef(r.deadline),
      cost: undef(r.cost),
      teamRules: undef(r.team_rules),
      bring: undef(r.bring),
      prizes: undef(r.prizes),
      organizer: undef(r.organizer),
      contact: undef(r.contact),
      registrationUrl: undef(r.registration_url),
      domains: r.domains,
    }))
    return { events }
  },
})
