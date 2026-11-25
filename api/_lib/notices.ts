import type { LoggedNotice } from '../../src/types.js'
import { sql } from './db.js'

/**
 * The stored half of the notification bell: events that destroy the row the
 * bell would otherwise read them from (a roster seat, a team, a group
 * membership). See `notice_log` in db/schema.sql.
 *
 * `logNotice` returns a query, not a promise, so it goes INSIDE the same
 * `sql.transaction([...])` as the change it describes. A notice that says
 * "Cal left" for a leave that rolled back would be a lie.
 */
export type NoticeKind = LoggedNotice['kind']

export function logNotice(
  db: ReturnType<typeof sql>,
  n: {
    kind: NoticeKind
    label: string
    detail?: string
    actorId: string
    subjectId?: string
    teamId?: string
    threadId?: string
    recipients: string[]
  },
) {
  // nobody is told about their own action
  const to = [...new Set(n.recipients)].filter((id) => id && id !== n.actorId)
  return db`
    insert into notice_log (kind, label, detail, actor_id, subject_id, team_id, thread_id, recipients)
    select ${n.kind}, ${n.label}, ${n.detail ?? null}, ${n.actorId}, ${n.subjectId ?? null}, ${n.teamId ?? null},
           ${n.threadId ?? null}, ${to}::uuid[]
     where cardinality(${to}::uuid[]) > 0
  `
}

/** the last 60 days of notices addressed to this person */
export async function noticesFor(userId: string): Promise<LoggedNotice[]> {
  const rows = (await sql()`
    select id, kind, label, detail, actor_id, subject_id, team_id, thread_id, created_at
      from notice_log
     where ${userId} = any(recipients)
       and created_at > now() - interval '60 days'
     order by created_at desc
     limit 50
  `) as {
    id: string
    kind: NoticeKind
    label: string
    detail: string | null
    actor_id: string | null
    subject_id: string | null
    team_id: string | null
    thread_id: string | null
    created_at: string
  }[]
  return rows.map((r) => ({
    id: String(r.id),
    kind: r.kind,
    label: r.label,
    detail: r.detail ?? undefined,
    actorId: r.actor_id ?? undefined,
    subjectId: r.subject_id ?? undefined,
    teamId: r.team_id ?? undefined,
    threadId: r.thread_id ?? undefined,
    ts: new Date(r.created_at).getTime(),
  }))
}
