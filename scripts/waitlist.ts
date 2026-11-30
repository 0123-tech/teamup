/**
 * The launch waitlist from the poster QR page. `npm run waitlist`
 *
 *   npm run waitlist                 count, by source (dev branch)
 *   npm run waitlist -- --prod       the same on PRODUCTION
 *   npm run waitlist -- --prod --csv   name,email,source,joined for the launch email
 */
import { neon } from '@neondatabase/serverless'
import { mainConnectionString } from './prod-db.ts'

const args = process.argv.slice(2)
const prod = args.includes('--prod')
const url = prod ? mainConnectionString() : process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL is not set (.env.local), or pass --prod.')
const db = neon(url)

if (args.includes('--csv')) {
  const rows = (await db`select name, email, source, created_at from waitlist order by created_at`) as {
    name: string
    email: string
    source: string | null
    created_at: string
  }[]
  const q = (v: string) => `"${v.replace(/"/g, '""')}"`
  console.log('name,email,source,joined')
  for (const r of rows) console.log([q(r.name), r.email, r.source ?? '', new Date(r.created_at).toISOString()].join(','))
} else {
  const [total] = (await db`select count(*)::int as n from waitlist`) as { n: number }[]
  const bySource = (await db`
    select coalesce(source, '(direct)') as source, count(*)::int as n from waitlist group by 1 order by 2 desc
  `) as { source: string; n: number }[]
  console.log(`${prod ? 'PRODUCTION' : 'dev branch'}: ${total.n} on the waitlist\n`)
  for (const s of bySource) console.log(`  ${String(s.n).padStart(4)}  ${s.source}`)
}
