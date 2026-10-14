/**
 * Applies db/schema.sql to the PRODUCTION Neon branch (`main`).
 *
 *   npm run db:push:prod
 *
 * This exists because deploying does NOT run migrations. `npm run db:push`
 * targets whatever your own dev branch is, so a deploy carrying new code
 * against an un-migrated production database fails at runtime, not at build
 * time — every request touching the missing table 500s while the build goes
 * green. That already nearly happened once with `user_roles`.
 *
 * Run this BEFORE `vercel --prod` whenever db/schema.sql has changed.
 *
 * It resolves main's direct (non-pooled) connection string itself, so nobody
 * has to hand-copy a production credential, and it prints the host it is
 * about to write to before doing anything.
 */
import { execFileSync } from 'node:child_process'

const PROJECT_ID = 'frosty-cake-84198594'

function mainConnectionString(): string {
  const out = execFileSync(
    'npx',
    ['--yes', 'neonctl@latest', 'connection-string', 'main', '--project-id', PROJECT_ID],
    { encoding: 'utf8' },
  )
  const line = out.trim().split('\n').pop()?.trim()
  if (!line?.startsWith('postgres')) {
    throw new Error(
      'Could not read main\'s connection string. Is neonctl authenticated? Run: npx neonctl auth',
    )
  }
  return line
}

const url = mainConnectionString()
console.log(`PRODUCTION target: ${new URL(url).host}\n`)

execFileSync('npx', ['tsx', 'db/migrate.ts'], {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL_UNPOOLED: url, DATABASE_URL: url },
})
