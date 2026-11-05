import type { CampusEvent } from '../src/types.js'
import { sql } from './_lib/db.js'
import { route } from './_lib/http.js'

/**
 * GET /api/events — the campus event catalog.
 *
 * Public: events are the one thing worth seeing before you have an account,
 * and nothing here is personal. Cached briefly at the edge because the
 * catalog is curated and changes a few times a week at most.
 *
 * `teamsForming` is COUNTED, not stored. It used to be a hand-written number
 * per event, which Home summed into "97 teams forming" while the database
 * held none — an invented engagement figure, which is the one kind of number
 * an empty app must not show. An aggregate reveals nothing about who, so it
 * stays public like the rest of the row.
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
    const rows = (await sql()`
      select e.*, (select count(*) from teams t where t.event_id = e.id)::int as forming
        from events e
       order by e.id
    `) as (EventRow & { forming: number })[]
    // shorter than the catalog's own staleness: the count moves with real
    // teams, and a stale zero reads as "nobody is doing this"
    res.setHeader('cache-control', 's-maxage=30, stale-while-revalidate=300')
    const events: CampusEvent[] = rows.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      imageUrl: undef(r.image_url),
      date: r.date,
      time: undef(r.time),
      location: r.location,
      mapUrl: undef(r.map_url),
      teamsForming: r.forming,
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
