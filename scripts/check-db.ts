/**
 * Asserts a database actually matches what the code expects.
 *
 *   npm run db:check         your own Neon dev branch (reads .env.local)
 *   npm run db:check:prod    the `main` branch
 *
 * This exists because of the one failure mode deploying has: the build goes
 * green and every request touching a missing table or column 500s at
 * runtime. A typecheck can't see it — only the database can answer — and it
 * has already nearly shipped once, when `user_roles` existed on the dev
 * branch and not on main.
 *
 * It checks STRUCTURE, not data: tables, the user-id columns being real uuid
 * foreign keys, the roster trigger, and the indexes the hot paths need. Run
 * it after `db:push` and before `vercel --prod`.
 */
import { neon } from '@neondatabase/serverless'

const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL
if (!url) {
  console.error('DATABASE_URL is not set. For production: npm run db:check:prod')
  process.exit(1)
}
const sql = neon(url)
console.log(`target: ${new URL(url).host}\n`)

const checks: { label: string; ok: boolean; detail: string }[] = []
const chk = (label: string, ok: boolean, detail = '') => checks.push({ label, ok, detail })

const rows = async <T>(text: string): Promise<T[]> => (await sql.query(text)) as T[]

// ------------------------------------------------------------------ tables

const TABLES = [
  'users',
  'sessions',
  'auth_attempts',
  'email_codes',
  'user_skills',
  'user_classes',
  'user_completed_classes',
  'user_roles',
  'user_clubs',
  'user_event_interest',
  'user_preferred_types',
  'events',
  'opportunities',
  'courses',
  'teams',
  'team_roles',
  'team_members',
  'join_requests',
  'interests',
  'saved_people',
  'threads',
  'thread_members',
  'messages',
  // chat read marks; every team-state read selects from it
  'thread_reads',
  // the bell's record of departures, disbands and hand-overs; read on every sync
  'notice_log',
  // blocking is read on every sync, Find and chat send
  'blocks',
  'reports',
  // every chat message, match and invite looks its recipients' devices up here
  'push_tokens',
  // the poster QR page writes here
  'waitlist',
]

const present = new Set(
  (await rows<{ table_name: string }>(
    `select table_name from information_schema.tables where table_schema = 'public'`,
  )).map((r) => r.table_name),
)
for (const table of TABLES) {
  chk(`table ${table}`, present.has(table))
}

// ------------------------------------------------- real ids, real references

/**
 * Every user-id column. These were `text` with no reference while the sample
 * cohort lived in the client; if any one of them is still text, that
 * database predates the conversion and the app will happily write ids that
 * point at nothing.
 */
const ID_COLUMNS: [string, string][] = [
  ['teams', 'owner_id'],
  ['team_members', 'user_id'],
  ['join_requests', 'user_id'],
  ['interests', 'from_id'],
  ['interests', 'to_id'],
  ['saved_people', 'user_id'],
  ['saved_people', 'saved_user_id'],
  ['messages', 'from_id'],
  ['thread_members', 'user_id'],
  ['blocks', 'blocker_id'],
  ['blocks', 'blocked_id'],
  ['push_tokens', 'user_id'],
]

const columnTypes = new Map(
  (await rows<{ table_name: string; column_name: string; data_type: string }>(
    `select table_name, column_name, data_type from information_schema.columns
      where table_schema = 'public'`,
  )).map((r) => [`${r.table_name}.${r.column_name}`, r.data_type]),
)

// read by discovery, browse and every person-to-person action: without it
// every one of those queries fails, and App Review's sandbox isn't sealed
chk('users.cohort exists (App Review sandbox)', columnTypes.has('users.cohort'))

for (const [table, column] of ID_COLUMNS) {
  const type = columnTypes.get(`${table}.${column}`)
  chk(`${table}.${column} is uuid`, type === 'uuid', type ?? 'column missing')
}

const foreignKeys = new Set(
  (await rows<{ table_name: string; column_name: string }>(
    `select tc.table_name, kcu.column_name
       from information_schema.table_constraints tc
       join information_schema.key_column_usage kcu
         on kcu.constraint_name = tc.constraint_name
      where tc.constraint_type = 'FOREIGN KEY' and tc.table_schema = 'public'`,
  )).map((r) => `${r.table_name}.${r.column_name}`),
)

for (const [table, column] of [...ID_COLUMNS, ['messages', 'thread_id'] as [string, string]]) {
  chk(`${table}.${column} references a real row`, foreignKeys.has(`${table}.${column}`))
}

// --------------------------------------------------------------- invariants

const triggers = new Set(
  (await rows<{ trigger_name: string }>(
    `select trigger_name from information_schema.triggers where trigger_schema = 'public'`,
  )).map((r) => r.trigger_name),
)
chk(
  'the roster trigger is installed',
  triggers.has('team_members_guard_trg'),
  'without it, two accepts arriving together can both take the last seat',
)
chk(
  'the join-request trigger is installed',
  triggers.has('join_requests_guard_trg'),
  'without it, an invite racing an accept leaves a member invited to their own team',
)
chk(
  'the thread-pruning trigger is installed',
  triggers.has('threads_prune_trg'),
  'without it, deleting an account leaves threads and messages nobody can reach',
)

const indexes = new Set(
  (await rows<{ indexname: string }>(
    `select indexname from pg_indexes where schemaname = 'public'`,
  )).map((r) => r.indexname),
)
// Columns added after their table shipped, so they only exist if the
// migrations section ran. A deploy against a database missing these 500s on
// every sign-in, which is the exact failure db:check exists to catch.
for (const [table, column] of [
  ['users', 'email_verified_at'],
  ['users', 'totp_pending_secret'],
  ['users', 'totp_secret'],
  // Without these, GET /api/events cannot tell a past event from an upcoming
  // one, and the whole catalog goes on being advertised after it has happened.
  ['events', 'starts_on'],
  ['events', 'ends_on'],
  ['events', 'registration_closes_on'],
  // Court invites are posted into chat with this set; without it, every
  // invite 500s and every team-state read (it selects the column) fails.
  ['messages', 'team_id'],
  // Profile photos are stored here; PATCH /api/profile writes it on every save.
  ['users', 'photo_data'],
  // The bell. Team state selects notices_seen_at and every request row's
  // answered_at, and GET /api/events selects created_at: missing any of them
  // 500s Home on load.
  ['users', 'notices_seen_at'],
  ['join_requests', 'answered_at'],
  ['events', 'created_at'],
] as [string, string][]) {
  chk(`${table}.${column} exists`, columnTypes.has(`${table}.${column}`))
}

for (const index of [
  'users_email_key',
  'email_codes_expiry_idx',
  'courses_code_key_idx',
  'courses_dept_key_idx',
  'thread_members_user_idx',
  'messages_thread_idx',
  'team_members_user_idx',
  'events_upcoming_idx',
]) {
  chk(`index ${index}`, indexes.has(index))
}

// The catalogs are reference data, so emptiness is a real (recoverable)
// problem rather than a schema fault — named separately for that reason.
const [{ n: events }] = await rows<{ n: number }>(`select count(*)::int as n from events`)
const [{ n: courses }] = await rows<{ n: number }>(`select count(*)::int as n from courses`)
chk('the event catalog is seeded', events > 0, `${events} events — run npm run db:push`)
chk('the course catalog is imported', courses > 1000, `${courses} courses — run npm run db:courses`)

let failed = 0
for (const { label, ok, detail } of checks) {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  [${detail}]` : ''}`)
}
console.log(`\n${checks.length - failed}/${checks.length} passed`)
process.exit(failed ? 1 : 0)
