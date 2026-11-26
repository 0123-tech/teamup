/**
 * Read and close reports. `npm run reports`
 *
 *   npm run reports                        open reports, oldest first (dev branch)
 *   npm run reports -- --prod              the same, on PRODUCTION
 *   npm run reports -- --close rp_x actioned   (or dismissed)
 *
 * There is no admin screen on purpose: the people who can read reports are
 * the people with database access, and an admin route would be a 13th
 * function and a new thing to secure. The App Store expects reports to be
 * acted on promptly (guideline 1.2), so whoever runs TeamUp checks this.
 * Acting on one is a block, a conversation, or deleting the account.
 */
import { neon } from '@neondatabase/serverless'
import { mainConnectionString } from './prod-db.ts'

const args = process.argv.slice(2)
const prod = args.includes('--prod')
const url = prod ? mainConnectionString() : process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL is not set (.env.local), or pass --prod.')
const db = neon(url)
console.log(prod ? 'PRODUCTION\n' : 'dev branch\n')

const close = args.indexOf('--close')
if (close >= 0) {
  const [id, status] = [args[close + 1], args[close + 2]]
  if (!id || !['actioned', 'dismissed'].includes(status)) {
    throw new Error('usage: --close <report id> actioned|dismissed')
  }
  const rows = (await db.query(`update reports set status = $2 where id = $1 returning id`, [id, status])) as unknown[]
  console.log(rows.length ? `${id} → ${status}` : `no report ${id}`)
  process.exit(0)
}

const open = (await db.query(`
  select r.*, u.name as reporter_name, t.email as reported_email
    from reports r
    left join users u on u.id = r.reporter_id
    left join users t on t.id = r.reported_id
   where r.status = 'open'
   order by r.created_at
`)) as {
  id: string
  created_at: string
  reporter_name: string | null
  reported_name: string
  reported_email: string | null
  reported_id: string | null
  reason: string
  details: string | null
  evidence: { from: string; text: string; at: string }[]
}[]

if (!open.length) console.log('no open reports')
for (const r of open) {
  console.log(`${r.id}  ${new Date(r.created_at).toISOString().slice(0, 16)}  ${r.reason.toUpperCase()}`)
  console.log(`  about: ${r.reported_name} ${r.reported_email ? `<${r.reported_email}>` : '(account deleted)'} ${r.reported_id ?? ''}`)
  console.log(`  from:  ${r.reporter_name ?? '(account deleted)'}`)
  if (r.details) console.log(`  says:  ${r.details}`)
  for (const e of r.evidence) console.log(`    ${e.at.slice(5, 16)} ${e.from}: ${e.text}`)
  console.log('')
}
