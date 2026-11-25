import { sql } from './_lib/db.js'
import { route } from './_lib/http.js'

/**
 * GET /api/courses?q=162 — typeahead over the full UCI catalog (~9,300
 * courses). Public: it's the registrar's course list, not user data.
 *
 * Searched over the wire rather than bundled, because the whole catalog is
 * larger than the app itself. It is also the ONLY course catalog: the client
 * used to carry a 20-course offline sample, which made every department
 * outside it look as though the app had never heard of it.
 *
 * Ranking matters more than it looks: "ics 162" must put I&C SCI 162 first,
 * not the hundreds of other courses numbered 162, so an exact department +
 * number hit outranks a prefix hit, which outranks a substring, which
 * outranks a title match.
 */
interface CourseRow {
  code: string
  title: string
  department: string
  units: number | null
}

export default route({
  GET: async (req, res) => {
    const raw = typeof req.query.q === 'string' ? req.query.q.replace(/\+/g, ' ').trim() : ''
    const limit = Math.min(25, Math.max(1, Number(req.query.limit) || 8))
    if (raw.length < 2) return { courses: [] }

    const q = raw.toLowerCase()
    const squashed = q.replace(/[^a-z0-9]/g, '')
    // "!!" squashes to '', and `code_key like '%'` matches the whole catalog
    // (QA audit). Under two real characters there's nothing to search for.
    if (squashed.length < 2) return { courses: [] }

    // Split "ics 162" into a department part and a number part. This is what
    // makes student shorthand work without an alias table: the registrar calls
    // it 'I&C SCI 162' (dept_key 'icsci'), and 'ics' is a prefix of that. Same
    // trick covers "bio 94" → BIO SCI 94 and "pol sci 21a" → POL SCI 21A.
    const split = /^([a-z&\s]+?)\s*(\d[a-z0-9]*)$/.exec(q)
    const letters = split ? split[1].replace(/[^a-z]/g, '') : ''
    const number = split ? split[2] : ''

    const rows = (await sql()`
      select code, title, department, units
      from courses
      where (${letters} <> '' and dept_key like ${letters + '%'} and lower(number) like ${number + '%'})
         or code_key like ${squashed + '%'}
         or code_key like ${'%' + squashed + '%'}
         or lower(title) like ${'%' + q + '%'}
      order by
        case
          when code_key = ${squashed} then 0
          when ${letters} <> '' and dept_key = ${letters} and lower(number) = ${number} then 1
          when ${letters} <> '' and dept_key like ${letters + '%'} and lower(number) like ${number + '%'} then 2
          when code_key like ${squashed + '%'} then 3
          when code_key like ${'%' + squashed + '%'} then 4
          else 5
        end,
        length(code),
        code
      limit ${limit}
    `) as CourseRow[]

    res.setHeader('cache-control', 's-maxage=86400, stale-while-revalidate=604800')
    return {
      courses: rows.map((r) => ({
        code: r.code,
        title: r.title,
        department: r.department,
        units: r.units ?? undefined,
      })),
    }
  },
})
