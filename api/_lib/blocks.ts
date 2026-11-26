import { sql } from './db.js'
import { ApiError } from './http.js'

/**
 * Blocking, as the server enforces it.
 *
 * A block is ONE row (blocker → blocked) but its effect is SYMMETRIC: it
 * hides the pair from each other, not just the blocked person from the
 * blocker. Otherwise the blocked side could still swipe, invite or message,
 * and the blocker would only have stopped looking.
 *
 * The blocked person is never told, and nothing on their screen says
 * "blocked": the blocker simply stops being there. Refusals use the same
 * neutral wording as a missing person would.
 */

/** everyone on the other side of a block from `me`, in either direction */
export async function hiddenFrom(me: string): Promise<Set<string>> {
  const rows = (await sql()`
    select blocked_id as id from blocks where blocker_id = ${me}
    union
    select blocker_id from blocks where blocked_id = ${me}
  `) as { id: string }[]
  return new Set(rows.map((r) => r.id))
}

/**
 * A block either way, or two different cohorts: App Review's sandbox and the
 * real campus are as unreachable to each other as a blocked pair (review.ts).
 */
export async function isHiddenPair(a: string, b: string): Promise<boolean> {
  const rows = (await sql()`
    select 1 from blocks
     where (blocker_id = ${a} and blocked_id = ${b}) or (blocker_id = ${b} and blocked_id = ${a})
    union all
    select 1 from users x join users y on y.id = ${b}
     where x.id = ${a} and x.cohort <> y.cohort
  `) as unknown[]
  return rows.length > 0
}

export async function assertNotHidden(a: string, b: string): Promise<void> {
  if (await isHiddenPair(a, b)) throw new ApiError(403, 'This person isn’t available.')
}

/**
 * Block someone, and clear what a block makes meaningless: pending invites
 * and requests between the two of you (a notice for each would otherwise keep
 * the other person in front of you) and your bookmark of them.
 *
 * Swipes are KEPT, only hidden: unblocking puts things back the way they were
 * rather than silently erasing the other person's own choices.
 */
export async function block(me: string, them: string): Promise<void> {
  const db = sql()
  await db.transaction([
    db`insert into blocks (blocker_id, blocked_id) values (${me}, ${them}) on conflict do nothing`,
    db`
      delete from join_requests r
       where r.status = 'pending'
         and ((r.user_id = ${them} and r.team_id in (select id from teams where owner_id = ${me}))
           or (r.user_id = ${me} and r.team_id in (select id from teams where owner_id = ${them})))
    `,
    db`delete from saved_people where user_id = ${me} and saved_user_id = ${them}`,
  ])
}

export const unblock = (me: string, them: string) =>
  sql()`delete from blocks where blocker_id = ${me} and blocked_id = ${them}`
