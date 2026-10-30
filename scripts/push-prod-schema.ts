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
 * It resolves main's direct (non-pooled) connection string itself (see
 * prod-db.ts), so nobody has to hand-copy a production credential, and it
 * prints the host it is about to write to before doing anything.
 *
 * Follow it with `npm run db:check:prod`.
 */
import { execFileSync } from 'node:child_process'
import { mainConnectionString } from './prod-db.ts'

const url = mainConnectionString()
console.log(`PRODUCTION target: ${new URL(url).host}\n`)

execFileSync('npx', ['tsx', 'db/migrate.ts'], {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL_UNPOOLED: url, DATABASE_URL: url },
})
