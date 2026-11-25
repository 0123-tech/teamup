/**
 * Applies db/schema.sql, then upserts the event catalog.
 *
 *   npm run db:push        your own Neon dev branch
 *   npm run db:push:prod   the `main` branch (deploying does NOT migrate)
 *
 * The schema is idempotent, so this is safe to re-run. It reads DATABASE_URL
 * from the environment — Node doesn't load .env.local on its own, so the npm
 * script sources it first.
 *
 * One part of the schema DELETES rows: converting the user-id columns to real
 * foreign keys requires dropping anything that points at an id which was
 * never an account (the old sample cohort), and messages written under the
 * asymmetric thread-id scheme. Those rows are counted and printed before the
 * schema is applied, so a destructive migration is never silent.
 */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { neon, type NeonQueryFunction } from '@neondatabase/serverless'
import { EVENT_CATALOG } from './events.ts'
import { OPPORTUNITY_CATALOG } from './opportunities.ts'

const here = dirname(fileURLToPath(import.meta.url))

/**
 * Splits schema.sql into individual statements: the Neon http driver sends one
 * per request and rejects a batch ("cannot insert multiple commands into a
 * prepared statement").
 *
 * Comments are stripped BEFORE splitting, because a trailing `-- note` after a
 * semicolon hides the terminator from a naive line-based split and silently
 * glues two statements together. Quote-aware so a `--` inside a string literal
 * isn't mistaken for a comment.
 *
 * Dollar-quoted bodies ($tag$ ... $tag$) are passed through whole: the roster
 * trigger's plpgsql body is full of semicolons that are not statement
 * terminators, and splitting on them produces fragments that each fail.
 */
function splitStatements(sql: string): string[] {
  const statements: string[] = []
  let current = ''
  let inString = false
  /** the opening delimiter while inside a dollar-quoted body, else null */
  let dollarTag: string | null = null

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i]
    if (dollarTag) {
      if (sql.startsWith(dollarTag, i)) {
        current += dollarTag
        i += dollarTag.length - 1
        dollarTag = null
      } else {
        current += ch
      }
      continue
    }
    if (inString) {
      current += ch
      // '' inside a string is an escaped quote, not the end of one
      if (ch === "'") {
        if (sql[i + 1] === "'") current += sql[++i]
        else inString = false
      }
      continue
    }
    if (ch === "'") {
      inString = true
      current += ch
    } else if (ch === '$' && /^\$[A-Za-z_]*\$/.test(sql.slice(i, i + 32))) {
      // $$ or $tag$ opens a body that runs verbatim to the matching delimiter
      dollarTag = /^(\$[A-Za-z_]*\$)/.exec(sql.slice(i))![1]
      current += dollarTag
      i += dollarTag.length - 1
    } else if (ch === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i++
      current += '\n'
    } else if (ch === ';') {
      if (current.trim()) statements.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  if (current.trim()) statements.push(current.trim())
  return statements
}

/**
 * Says what the foreign-key migration is about to delete, before it does.
 *
 * Every count here is rows pointing at an id that was never an account — the
 * sample cohort's leftovers — or a message in a thread nobody could read.
 * Silent on a database that has already been migrated, which is the normal
 * case; the queries are written to work whether the columns are still `text`
 * or already `uuid`. It runs BEFORE schema.sql, so it asks which tables exist
 * first — on a brand-new database most of them don't yet.
 */
async function reportOrphans(sql: NeonQueryFunction<false, false>): Promise<void> {
  const present = new Set(
    (
      (await sql.query(
        `select table_name from information_schema.tables where table_schema = 'public'`,
      )) as { table_name: string }[]
    ).map((r) => r.table_name),
  )
  if (!present.has('users')) return // nothing to orphan from

  // [table, the user-id columns it carries, what a row means]
  const checks: [string, string[], string][] = [
    ['team_members', ['user_id'], 'roster seats'],
    ['join_requests', ['user_id'], 'join requests'],
    ['interests', ['from_id', 'to_id'], 'swipes'],
    ['saved_people', ['user_id', 'saved_user_id'], 'bookmarks'],
    ['teams', ['owner_id'], 'teams'],
  ]
  const lines: string[] = []
  for (const [table, columns, label] of checks) {
    if (!present.has(table)) continue
    const missing = columns
      .map((c) => `not exists (select 1 from users u where u.id::text = x.${c}::text)`)
      .join(' or ')
    const rows = (await sql.query(
      `select count(*)::int as n from ${table} x where ${missing}`,
    )) as { n: number }[]
    if (rows[0].n > 0) lines.push(`  ${rows[0].n} ${label} belonging to no account`)
  }
  if (present.has('messages')) {
    // No `threads` table yet means no message has a thread row to belong to,
    // so every one of them is unroutable — that is the whole point of the
    // delete, and the count has to say so rather than report zero.
    const unrouted = present.has('threads')
      ? 'not exists (select 1 from threads t where t.id = m.thread_id)'
      : 'true'
    const rows = (await sql.query(
      `select count(*)::int as n from messages m
        where ${unrouted}
           or not exists (select 1 from users u where u.id::text = m.from_id::text)`,
    )) as { n: number }[]
    if (rows[0].n > 0) lines.push(`  ${rows[0].n} messages with no readable thread`)
  }


  if (lines.length === 0) return
  console.log('removing rows the foreign keys cannot admit:')
  for (const line of lines) console.log(line)
}

async function main() {
  // Neon's guidance: schema work goes over the DIRECT connection, not the
  // pooled one — PgBouncer runs in transaction mode and drops session state.
  const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL
  if (!url) {
    console.error(
      'DATABASE_URL is not set.\n' +
        '  1. vercel integration add neon\n' +
        '  2. vercel env pull .env.local\n' +
        '  3. npm run db:push',
    )
    process.exit(1)
  }
  const sql = neon(url)
  console.log(`target: ${new URL(url).host}`)

  await reportOrphans(sql)

  const schema = await readFile(join(here, 'schema.sql'), 'utf8')
  const statements = splitStatements(schema)
  for (const statement of statements) {
    await sql.query(statement)
  }
  console.log(`schema applied (${statements.length} statements)`)

  for (const e of EVENT_CATALOG) {
    await sql.query(
      `insert into events (id, name, type, image_url, date, time, location, map_url,
                           hot, description, deadline, cost, team_rules,
                           bring, prizes, organizer, contact, registration_url, domains,
                           starts_on, ends_on, registration_closes_on)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,
               $20,$21,$22)
       on conflict (id) do update set
         name = excluded.name, type = excluded.type, image_url = excluded.image_url,
         date = excluded.date, time = excluded.time, location = excluded.location,
         map_url = excluded.map_url,
         hot = excluded.hot, description = excluded.description,
         deadline = excluded.deadline, cost = excluded.cost,
         team_rules = excluded.team_rules, bring = excluded.bring,
         prizes = excluded.prizes, organizer = excluded.organizer,
         contact = excluded.contact, registration_url = excluded.registration_url,
         domains = excluded.domains,
         starts_on = excluded.starts_on, ends_on = excluded.ends_on,
         registration_closes_on = excluded.registration_closes_on,
         updated_at = now()`,
      [
        e.id, e.name, e.type, e.imageUrl ?? null, e.date, e.time ?? null, e.location,
        e.mapUrl ?? null, e.hot ?? false, e.description ?? null,
        e.deadline ?? null, e.cost ?? null, e.teamRules ?? null, e.bring ?? null,
        e.prizes ?? null, e.organizer ?? null, e.contact ?? null,
        e.registrationUrl ?? null, e.domains ?? [],
        e.startsOn ?? null, e.endsOn ?? null, e.registrationClosesOn ?? null,
      ],
    )
  }
  console.log(`event catalog: ${EVENT_CATALOG.length} rows upserted`)

  for (const o of OPPORTUNITY_CATALOG) {
    await sql.query(
      `insert into opportunities (id, title, type, org, description, value, when_text,
                                  closes_on, clusters, url, cta)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       on conflict (id) do update set
         title = excluded.title, type = excluded.type, org = excluded.org,
         description = excluded.description, value = excluded.value,
         when_text = excluded.when_text, closes_on = excluded.closes_on,
         clusters = excluded.clusters, url = excluded.url, cta = excluded.cta,
         updated_at = now()`,
      [
        o.id, o.title, o.type, o.org, o.description, o.value ?? null, o.when ?? null,
        o.closesOn ?? null, o.clusters, o.url, o.cta,
      ],
    )
  }
  // A listing taken out of the catalog comes out of the table: nothing
  // references an opportunity, unlike an event, which teams point at.
  await sql.query(`delete from opportunities where not (id = any($1::text[]))`, [
    OPPORTUNITY_CATALOG.map((o) => o.id),
  ])
  console.log(`opportunities: ${OPPORTUNITY_CATALOG.length} rows upserted`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
