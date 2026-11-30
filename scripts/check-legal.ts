/**
 * The policy pages against the code. Part of `npm run check`.
 *
 * A privacy policy that was true when written goes stale the first time a
 * table is added, and nothing else would notice. So every table in
 * db/schema.sql has to be accounted for here, by the phrase in the privacy
 * policy that discloses it (or as not personal data). Add a table and this
 * fails until someone decides what the policy says about it.
 */
import { readFileSync } from 'node:fs'

const checks: { label: string; ok: boolean; detail: string }[] = []
const chk = (label: string, ok: boolean, detail = '') => checks.push({ label, ok, detail })

const page = (name: string) => readFileSync(`public/legal/${name}.html`, 'utf8')
const privacy = page('privacy')
const text = privacy.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

/** table → the words in the privacy policy that cover it, or null if it holds nobody's data */
const DISCLOSED: Record<string, string | null> = {
  users: 'Your name and your @uci.edu email',
  sessions: 'Signed-in sessions',
  auth_attempts: 'Your IP address and email for sign-in attempts',
  email_codes: 'One-time sign-in codes',
  user_skills: 'skills and how you know them',
  user_completed_classes: 'current and past classes',
  user_classes: 'current and past classes',
  user_roles: 'the roles you want',
  user_clubs: 'clubs',
  user_event_interest: "events you're interested in",
  user_preferred_types: 'the kinds of projects you like',
  events: null,
  opportunities: null,
  courses: null,
  teams: 'teams you create',
  team_roles: 'the roles you hold',
  team_members: 'teams you create, join',
  join_requests: 'ask to join or invite people to',
  interests: 'People you say yes to or skip',
  saved_people: 'people you save',
  threads: 'group chats',
  thread_members: 'group chats',
  messages: 'What you send in chats',
  thread_reads: 'when you last read each chat',
  notice_log: 'a record of team events',
  blocks: 'People you block',
  reports: 'reports you send',
  push_tokens: 'a device token from Apple',
  waitlist: 'If you join the waitlist before launch',
}

const schema = readFileSync('db/schema.sql', 'utf8')
const tables = [...schema.matchAll(/create table if not exists (\w+)/g)].map((m) => m[1])
const unaccounted = tables.filter((t) => !(t in DISCLOSED))
chk('every table in the schema is accounted for in the privacy policy', unaccounted.length === 0, unaccounted.join(', '))
const missing = Object.entries(DISCLOSED).filter(([, phrase]) => phrase && !text.includes(phrase)).map(([t, p]) => `${t}: "${p}"`)
chk('and the policy still says each of those things', missing.length === 0, missing.join(' | '))

const pages = ['privacy', 'terms', 'support'].map((n) => [n, page(n)] as const)
const unset = pages.filter(([, html]) => html.includes('CONTACT_EMAIL_NOT_SET')).map(([n]) => n)
chk('a real contact address is on every page (App Store guideline 1.2)', unset.length === 0, unset.length ? `still a placeholder on: ${unset.join(', ')}` : '')
chk('the terms say zero tolerance for objectionable content and abuse', /zero tolerance for objectionable content and abusive users/.test(page('terms')))

let failed = 0
for (const { label, ok, detail } of checks) {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  [${detail}]` : ''}`)
}
console.log(`\n${checks.length - failed}/${checks.length} passed`)
process.exit(failed ? 1 : 0)
