/**
 * Runs the schema check against PRODUCTION. `npm run db:check:prod`
 *
 * Use it after `npm run db:push:prod` and before `vercel --prod`: a deploy
 * carrying new code against an un-migrated production database builds green
 * and 500s at runtime, which is the one failure this project has actually
 * come close to shipping.
 */
import { execFileSync } from 'node:child_process'
import { mainConnectionString } from './prod-db.ts'

const url = mainConnectionString()
console.log('PRODUCTION target\n')

try {
  execFileSync('npx', ['tsx', 'scripts/check-db.ts'], {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL_UNPOOLED: url, DATABASE_URL: url },
  })
} catch {
  process.exit(1)
}
