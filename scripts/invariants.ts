/**
 * States the team model says can never exist. `npm run check:invariants`
 *
 * Every rule in docs/team-model.md is enforced on the way IN — by the API, by
 * team-rules.ts, and for two of them by a trigger. This checks the other end:
 * after real traffic, does the database actually hold only legal states?
 * That's where a race, a half-applied write or a missing branch shows up, and
 * it's wrong behaviour a crash detector can't see: nothing errors, the data is
 * just quietly impossible.
 *
 * Read-only. check:monkey and check:duo call it after they run; on its own it
 * audits whichever database DATABASE_URL points at.
 */
import { neon } from '@neondatabase/serverless'

type Sql = ReturnType<typeof neon<false, false>>

const RULES: { rule: string; sql: string }[] = [
  {
    // block() deletes these in the same transaction, and both endpoints
    // refuse new ones; one surviving would keep the pair in front of each other
    rule: 'no pending invite or request between two people with a block',
    sql: `select r.id as request
            from join_requests r join teams t on t.id = r.team_id
            join blocks b on (b.blocker_id = r.user_id and b.blocked_id = t.owner_id)
                          or (b.blocked_id = r.user_id and b.blocker_id = t.owner_id)
           where r.status = 'pending'`,
  },
  {
    // the owner's seat is implicit (filledCount = 1 + rows), so a row for them
    // double-counts and makes a full team look like it has a free seat
    rule: 'a team owner never has a roster row on their own team',
    sql: `select t.id as team, t.owner_id as user
            from team_members m join teams t on t.id = m.team_id
           where m.user_id::text = t.owner_id::text`,
  },
  {
    rule: 'a roster never exceeds the team size (owner + rows <= size)',
    sql: `select t.id as team, t.size, 1 + count(m.user_id) as filled
            from teams t left join team_members m on m.team_id = t.id
           group by t.id, t.size
          having 1 + count(m.user_id) > t.size`,
  },
  {
    rule: 'one team per event, owned or joined',
    sql: `with seats as (
            select owner_id::text as user_id, id as team_id, event_id from teams
            union all
            select m.user_id::text, t.id, t.event_id
              from team_members m join teams t on t.id = m.team_id
          )
          select user_id as user, event_id as event, count(*) as teams
            from seats where event_id is not null
           group by user_id, event_id having count(*) > 1`,
  },
  {
    rule: 'nobody has a pending request or invite to a team they are already on',
    sql: `select r.id as request, r.team_id as team, r.user_id as user, r.direction
            from join_requests r join teams t on t.id = r.team_id
           where r.status = 'pending'
             and (r.user_id::text = t.owner_id::text
                  or exists (select 1 from team_members m
                              where m.team_id = r.team_id and m.user_id::text = r.user_id::text))`,
  },
  {
    rule: 'nobody expresses interest in or bookmarks themselves',
    sql: `select from_id as user, 'interest' as kind from interests where from_id::text = to_id::text
          union all
          select user_id, 'saved' from saved_people where user_id::text = saved_user_id::text`,
  },
  {
    // mutual yes IS a match, and the thread is created by whichever yes lands
    // second. Two yeses arriving together could each miss the other's row.
    rule: 'every mutual yes has its match thread',
    sql: `select a.from_id as a, a.to_id as b
            from interests a join interests b
              on b.from_id = a.to_id and b.to_id = a.from_id
           where a.choice = 'yes' and b.choice = 'yes' and a.from_id::text < a.to_id::text
             and not exists (select 1 from threads th
                              where th.id = 'm_' || least(a.from_id::text, a.to_id::text)
                                             || '_' || greatest(a.from_id::text, a.to_id::text))`,
  },
  {
    // the bug that hid behind the sample cohort for weeks: an id built from
    // one person, so each side wrote into a thread the other never read
    rule: "a 1:1 thread has exactly two members and is named from both ids, sorted",
    sql: `select th.id as thread, count(tm.user_id) as members,
                 'm_' || min(tm.user_id::text) || '_' || max(tm.user_id::text) as expected
            from threads th left join thread_members tm on tm.thread_id = th.id
           where th.kind = 'match'
           group by th.id
          having count(tm.user_id) <> 2
              or th.id <> 'm_' || min(tm.user_id::text) || '_' || max(tm.user_id::text)`,
  },
  {
    rule: 'no thread survives with fewer than two members',
    sql: `select th.id as thread, th.kind, count(tm.user_id) as members
            from threads th left join thread_members tm on tm.thread_id = th.id
           group by th.id, th.kind having count(tm.user_id) < 2`,
  },
  {
    // groups are left out: someone who leaves a group keeps their old
    // messages in it, which is correct. A 1:1 thread never loses a member.
    rule: 'every message in a 1:1 thread is from one of its two members',
    sql: `select m.id as message, m.thread_id as thread, m.from_id as sender
            from messages m join threads th on th.id = m.thread_id
           where th.kind = 'match'
             and not exists (select 1 from thread_members tm
                              where tm.thread_id = m.thread_id and tm.user_id::text = m.from_id::text)`,
  },
]

export interface Violation {
  rule: string
  rows: Record<string, unknown>[]
}

/** every broken rule with up to five example rows; empty means all hold */
export async function checkInvariants(db: Sql): Promise<Violation[]> {
  const out: Violation[] = []
  for (const { rule, sql } of RULES) {
    const rows = (await db.query(sql)) as Record<string, unknown>[]
    if (rows.length) out.push({ rule, rows: rows.slice(0, 5) })
  }
  return out
}

export function printInvariants(violations: Violation[]): void {
  if (violations.length === 0) {
    console.log(`invariants: all ${RULES.length} hold`)
    return
  }
  for (const v of violations) {
    console.log(`BROKEN  ${v.rule}`)
    for (const r of v.rows) console.log(`        ${JSON.stringify(r)}`)
  }
}

// run directly: audit the database DATABASE_URL points at
if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL
  if (!url) {
    console.error('DATABASE_URL is not set.')
    process.exit(1)
  }
  console.log(`database: ${new URL(url).host}`)
  const v = await checkInvariants(neon(url))
  printInvariants(v)
  process.exit(v.length ? 1 : 0)
}
