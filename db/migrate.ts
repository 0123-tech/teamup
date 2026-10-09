/**
 * Applies db/schema.sql, then seeds the event catalog.
 *
 *   npm run db:push
 *
 * The schema is idempotent, so this is safe to re-run. It reads DATABASE_URL
 * from the environment — Node doesn't load .env.local on its own, so the npm
 * script sources it first.
 */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { neon } from '@neondatabase/serverless'
import { seedEvents } from '../src/data/seed.ts'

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
 * Deliberately does not handle dollar-quoted bodies ($$ ... $$). If schema.sql
 * ever needs a trigger or function, this has to grow first.
 */
function splitStatements(sql: string): string[] {
  const statements: string[] = []
  let current = ''
  let inString = false

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i]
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

  const schema = await readFile(join(here, 'schema.sql'), 'utf8')
  const statements = splitStatements(schema)
  for (const statement of statements) {
    await sql.query(statement)
  }
  console.log(`schema applied (${statements.length} statements)`)

  for (const e of seedEvents) {
    await sql.query(
      `insert into events (id, name, type, image_url, date, time, location, map_url,
                           teams_forming, hot, description, deadline, cost, team_rules,
                           bring, prizes, organizer, contact, registration_url, domains)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
       on conflict (id) do update set
         name = excluded.name, type = excluded.type, image_url = excluded.image_url,
         date = excluded.date, time = excluded.time, location = excluded.location,
         map_url = excluded.map_url, teams_forming = excluded.teams_forming,
         hot = excluded.hot, description = excluded.description,
         deadline = excluded.deadline, cost = excluded.cost,
         team_rules = excluded.team_rules, bring = excluded.bring,
         prizes = excluded.prizes, organizer = excluded.organizer,
         contact = excluded.contact, registration_url = excluded.registration_url,
         domains = excluded.domains, updated_at = now()`,
      [
        e.id, e.name, e.type, e.imageUrl ?? null, e.date, e.time ?? null, e.location,
        e.mapUrl ?? null, e.teamsForming, e.hot ?? false, e.description ?? null,
        e.deadline ?? null, e.cost ?? null, e.teamRules ?? null, e.bring ?? null,
        e.prizes ?? null, e.organizer ?? null, e.contact ?? null,
        e.registrationUrl ?? null, e.domains ?? [],
      ],
    )
  }
  console.log(`seeded ${seedEvents.length} events`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
