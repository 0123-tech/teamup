/**
 * Imports the full UCI course catalog into the `courses` table.
 *
 *   npm run db:courses
 *
 * Source: Anteater API (anteaterapi.com) — the community UCI data project
 * formerly published as PeterPortal. It's the same catalog the registrar
 * publishes, maintained by students, and free with no key for this endpoint.
 *
 * Re-runnable: rows are upserted by the API's own course id, so a later run
 * picks up new and renamed courses without disturbing anything referencing
 * them. Courses are NOT deleted when they vanish upstream — someone may have
 * a retired course on their profile, and dropping it out from under them
 * would be worse than keeping a stale row.
 */
import { neon } from '@neondatabase/serverless'

const API = 'https://anteaterapi.com/v2/rest/courses'
const PAGE = 100 // the endpoint's hard maximum

interface ApiCourse {
  id: string
  department: string
  courseNumber: string
  title: string
  school?: string
  minUnits?: number
  maxUnits?: number
}

/** lowercase, letters and digits only: 'I&C SCI 162' → 'icsci162' */
const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

async function fetchPage(skip: number): Promise<ApiCourse[]> {
  const res = await fetch(`${API}?take=${PAGE}&skip=${skip}`, {
    headers: { 'user-agent': 'TeamUp (UCI student project)' },
  })
  if (!res.ok) throw new Error(`Anteater API ${res.status} at skip=${skip}`)
  const body = (await res.json()) as { ok: boolean; data?: ApiCourse[]; message?: string }
  if (!body.ok || !body.data) throw new Error(body.message ?? 'Unexpected response')
  return body.data
}

async function main() {
  const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL
  if (!url) {
    console.error('DATABASE_URL is not set. Copy .env.example to .env.local first.')
    process.exit(1)
  }
  const sql = neon(url)
  console.log(`target: ${new URL(url).host}`)

  const all: ApiCourse[] = []
  for (let skip = 0; ; skip += PAGE) {
    const page = await fetchPage(skip)
    all.push(...page)
    if (page.length < PAGE) break
    if (skip % 2000 === 0) console.log(`  …${all.length} courses`)
  }
  console.log(`fetched ${all.length} courses`)

  // Batched inserts: one round trip per course would be ten thousand of them.
  const BATCH = 250
  for (let i = 0; i < all.length; i += BATCH) {
    const slice = all.slice(i, i + BATCH)
    const values: string[] = []
    const params: unknown[] = []
    slice.forEach((c, n) => {
      const b = n * 9
      values.push(
        `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7},$${b + 8},$${b + 9})`,
      )
      const code = `${c.department} ${c.courseNumber}`
      params.push(
        c.id,
        // 'COMPSCI 161' — the form students write and user_classes stores
        code,
        c.department,
        c.courseNumber,
        c.title,
        c.school ?? null,
        c.minUnits ?? null,
        key(code),
        key(c.department),
      )
    })
    await sql.query(
      `insert into courses (id, code, department, number, title, school, units, code_key, dept_key)
       values ${values.join(',')}
       on conflict (id) do update set
         code = excluded.code, department = excluded.department,
         number = excluded.number, title = excluded.title,
         school = excluded.school, units = excluded.units,
         code_key = excluded.code_key, dept_key = excluded.dept_key,
         updated_at = now()`,
      params,
    )
  }

  const [{ n }] = (await sql`select count(*)::int as n from courses`) as { n: number }[]
  const depts = (await sql`select count(distinct department)::int as n from courses`) as {
    n: number
  }[]
  console.log(`catalog now holds ${n} courses across ${depts[0].n} departments`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
