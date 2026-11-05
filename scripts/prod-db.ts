/**
 * Resolves the PRODUCTION Neon branch's direct connection string.
 *
 * Shared by db:push:prod and db:check:prod so nobody has to hand-copy a
 * production credential, and so the project id lives in exactly one place.
 * Direct (non-pooled) because schema work needs session state that Neon's
 * transaction-mode pooler drops.
 */
import { execFileSync } from 'node:child_process'

const PROJECT_ID = 'frosty-cake-84198594'

export function mainConnectionString(): string {
  const out = execFileSync(
    'npx',
    ['--yes', 'neonctl@latest', 'connection-string', 'main', '--project-id', PROJECT_ID],
    { encoding: 'utf8' },
  )
  const line = out.trim().split('\n').pop()?.trim()
  if (!line?.startsWith('postgres')) {
    throw new Error(
      "Could not read main's connection string. Is neonctl authenticated? Run: npx neonctl auth",
    )
  }
  return line
}
