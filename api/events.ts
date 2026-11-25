import type { CampusEvent, Opportunity } from '../src/types.js'
import { sql } from './_lib/db.js'
import { route } from './_lib/http.js'

/**
 * GET /api/events — the campus event catalog, and the opportunities catalog
 * alongside it (one function, not two: the Hobby plan allows 12).
 *
 * Public: events are the one thing worth seeing before you have an account,
 * and nothing here is personal. Cached briefly at the edge because the
 * catalog is curated and changes a few times a week at most.
 *
 * Only UPCOMING events are returned. `events.date` is a curated display
 * string with no year in it, so until `starts_on` existed nothing here could
 * tell a past event from a future one — and the whole catalog quietly went
 * stale while Home went on advertising it. An event is upcoming until the day
 * it ends is behind us, so a multi-day hackathon stays listed on its last day.
 *
 * Two deliberate choices in that filter:
 *
 *   - an event with NO `starts_on` is SHOWN, not hidden. Undated is unknown,
 *     and hiding rows we cannot date is indistinguishable from "nothing is
 *     happening on campus", which is the worse lie.
 *   - registration closing does NOT hide an event. Several of these admit
 *     walk-ins after signups shut ('submissions closed; attendance open'), so
 *     `registrationClosesOn` is reported for the UI to label and nothing more.
 *
 * Past events stay in the table. `teams.event_id` and `saved_events` point at
 * them, so deleting a stale row would take real teams with it.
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
  starts_on: string | null
  ends_on: string | null
  registration_closes_on: string | null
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
  created_at: string
}

const undef = <T>(v: T | null): T | undefined => v ?? undefined

/**
 * A `date` column as plain `YYYY-MM-DD`.
 *
 * The driver hands back a Date for a `date` column, built at LOCAL midnight —
 * `2026-10-17` arrives as `Oct 17 2026 00:00:00 GMT-0700` on a Pacific box.
 * So `toISOString()` is wrong: east of UTC, local midnight is the previous
 * day in UTC, and `2026-10-17` would be reported as `2026-10-16`. Vercel runs
 * UTC and would get away with it; a developer in Europe would not, which is
 * the kind of bug that only ever reproduces on someone else's machine.
 *
 * Reading the local components is correct at every offset, since local
 * midnight is what the driver built.
 */
const day = (v: string | Date | null): string | undefined => {
  if (!v) return undefined
  if (typeof v === 'string') return v.slice(0, 10)
  const m = `${v.getMonth() + 1}`.padStart(2, '0')
  const d = `${v.getDate()}`.padStart(2, '0')
  return `${v.getFullYear()}-${m}-${d}`
}

export default route({
  GET: async (_req, res) => {
    const rows = (await sql()`
      select e.*, (select count(*) from teams t where t.event_id = e.id)::int as forming
        from events e
       where coalesce(e.ends_on, e.starts_on) >= current_date
          or e.starts_on is null
       order by e.starts_on nulls last, e.id
    `) as (EventRow & { forming: number })[]
    // shorter than the catalog's own staleness: the count moves with real
    // teams, and a stale zero reads as "nobody is doing this"
    res.setHeader('cache-control', 's-maxage=30, stale-while-revalidate=300')
    const events: CampusEvent[] = rows.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      imageUrl: undef(r.image_url),
      addedAt: new Date(r.created_at).getTime(),
      date: r.date,
      startsOn: day(r.starts_on),
      endsOn: day(r.ends_on),
      registrationClosesOn: day(r.registration_closes_on),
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
    // Past its deadline, a listing is gone. Undated ones (perks, rolling
    // programs) stay: they have no deadline to miss.
    const opps = (await sql()`
      select * from opportunities
       where closes_on is null or closes_on >= current_date
       order by closes_on nulls last, created_at desc, id
    `) as {
      id: string
      title: string
      type: Opportunity['type']
      org: string
      description: string
      value: string | null
      when_text: string | null
      closes_on: string | Date | null
      clusters: string[]
      url: string
      cta: Opportunity['cta']
      created_at: string
    }[]
    const opportunities: Opportunity[] = opps.map((o) => ({
      id: o.id,
      title: o.title,
      type: o.type,
      org: o.org,
      description: o.description,
      value: undef(o.value),
      when: undef(o.when_text),
      closesOn: day(o.closes_on),
      addedAt: new Date(o.created_at).getTime(),
      clusters: o.clusters,
      url: o.url,
      cta: o.cta,
    }))
    return { events, opportunities }
  },
})
