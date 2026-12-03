import { BLOCKED_MESSAGE, findBlocked } from '../logic/content-filter'
import { useEffect, useRef, useState } from 'react'
import { Avatar } from '../components/Avatar'
import { ReportSheet } from '../components/ReportSheet'
import { PersonAvatar } from '../components/PersonAvatar'
import { useOpenCourt } from '../state/court'
import { BackIcon, MoreIcon, SendIcon, UsersIcon, XIcon } from '../components/Icons'
import { groupAdmin } from '../logic/team-rules'
import { ME_ID, useStore } from '../state/store'
import type { GroupChat, Message, User } from '../types'

const GROUP_HUES = [212, 28, 158, 92]

/**
 * Chat: 1:1 threads per confirmed teammate, plus user-created GROUP chats
 * (Messages/Snapchat style). Groups are created and joined by explicit
 * invitation only — never auto-generated from club fields, since club
 * membership is self-reported and unverified.
 */
export function Chat({
  goFind,
  openThread,
  onOpenedThread,
}: {
  goFind: () => void
  /** a conversation to open on arrival (MyCourt's team chat, a teammate's chat) */
  openThread?: string | null
  onOpenedThread?: () => void
}) {
  const {
    state,
    matches,
    directs,
    teamById,
    userById,
    sendMessage,
    sendGroupMessage,
    createGroup,
    addToGroup,
    leaveGroup,
    removeFromGroup,
    icebreakers,
    unreadByThread,
    markThreadRead,
    setLiveFast,
    catchUp,
  } = useStore()
  const [openId, setOpenId] = useState<string | null>(openThread ?? null)
  // consume the hand-off once, so leaving the thread doesn't reopen it
  useEffect(() => {
    if (openThread) onOpenedThread?.()
  }, [openThread, onOpenedThread])
  // arriving on the tab shows what is new now, not at the next slow poll
  useEffect(() => {
    catchUp()
  }, [catchUp])
  // an open conversation polls every 4s, so replies arrive while you look
  useEffect(() => {
    if (!openId) return
    setLiveFast(true)
    return () => setLiveFast(false)
  }, [openId, setLiveFast])
  const [creating, setCreating] = useState(false)
  const [membersOpen, setMembersOpen] = useState(false)
  const [reporting, setReporting] = useState(false)
  const [text, setText] = useState('')
  const endRef = useRef<HTMLDivElement>(null)

  // While the report sheet is open over a 1:1, hold on to that thread: a
  // report that blocks makes the next poll drop the chat, which unmounted
  // the sheet before its "Report sent" could be seen. It closes after.
  const held = useRef<{ thread: (typeof directs)[number]; other: User } | null>(null)
  const thread = directs.find((m) => m.id === openId) ?? (reporting ? held.current?.thread : undefined)
  const isMatch = !!thread && matches.some((m) => m.id === thread.id)
  // what each of you is already on: the thing you'd actually talk about
  const theirTeams = thread
    ? state.teams.filter(
        (t) =>
          t.ownerId === thread.userId ||
          state.members.some((m) => m.teamId === t.id && m.userId === thread.userId),
      )
    : []
  const sharedTeams = theirTeams.filter(
    (t) => t.ownerId === ME_ID || state.members.some((m) => m.teamId === t.id && m.userId === ME_ID),
  )
  const group = state.groups.find((g) => g.id === openId)
  const other = thread ? (userById(thread.userId) ?? (reporting ? held.current?.other : undefined)) : undefined
  if (thread && other && !reporting) held.current = { thread, other }
  const messages = state.messages.filter((m) => m.matchId === openId)

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [messages.length, openId])

  // Reading is "having it on screen": mark on open and again whenever a
  // message lands while it's open, so a reply you're looking at never badges.
  useEffect(() => {
    if (openId) markThreadRead(openId)
  }, [openId, messages.length, markThreadRead])

  // the server refuses these too; saying so here keeps the message in the
  // box to edit, instead of a bubble that fails on every retry
  const textBlocked = !!findBlocked(text, 'chat')
  const send = (t: string) => {
    const trimmed = t.trim()
    if (!trimmed || findBlocked(trimmed, 'chat')) return
    if (group) sendGroupMessage(group.id, trimmed)
    else if (thread) sendMessage(thread.id, trimmed)
    setText('')
  }

  // ---------- group thread ----------
  if (group) {
    return (
      <div className="screen chat thread-open">
        <header className="thread-head">
          <button className="back-btn" onClick={() => setOpenId(null)} aria-label="Back to chats">
            <BackIcon />
          </button>
          <Avatar name={group.name} photoUrl={`gen:${group.imageHue}`} size={36} />
          <div>
            <strong>{group.name}</strong>
            <span className="thread-sub">{group.memberIds.length + 1} members</span>
          </div>
          <button
            className="btn ghost small members-btn"
            onClick={() => setMembersOpen(true)}
            aria-label="Group members"
          >
            <UsersIcon size={16} />
          </button>
        </header>

        <div className="messages" role="log" aria-live="polite">
          {messages.length === 0 && (
            <p className="empty-sub" style={{ margin: 'auto' }}>
              No messages in {group.name} yet. Say something.
            </p>
          )}
          {messages.map((m) => {
            const mine = m.fromId === ME_ID
            const sender = mine ? null : userById(m.fromId)
            return (
              <div key={m.id} className={`bubble-wrap ${mine ? 'mine' : ''}`}>
                {sender && <span className="bubble-sender">{sender.name.split(' ')[0]}</span>}
                <Bubble m={m} />
              </div>
            )
          })}
          <div ref={endRef} />
        </div>

        {textBlocked && (
          <p className="composer-blocked" role="alert">
            {BLOCKED_MESSAGE}
          </p>
        )}
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault()
            send(text)
          }}
        >
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={`Message ${group.name}…`}
            aria-label={`Message ${group.name}`}
          />
          <button className="send-btn" type="submit" disabled={!text.trim() || textBlocked} aria-label="Send">
            <SendIcon />
          </button>
        </form>

        {membersOpen && (
          <GroupMembers
            group={group}
            onAdd={(ids) => addToGroup(group.id, ids)}
            onRemove={(id, endsGroup) => {
              removeFromGroup(group.id, id)
              // with one person left the server deletes the group outright,
              // so don't leave its sheet and thread open over nothing
              if (endsGroup) {
                setMembersOpen(false)
                setOpenId(null)
              }
            }}
            onLeave={() => {
              leaveGroup(group.id)
              setMembersOpen(false)
              setOpenId(null)
            }}
            onClose={() => setMembersOpen(false)}
          />
        )}
      </div>
    )
  }

  // ---------- 1:1 thread ----------
  if (thread && other) {
    return (
      <div className="screen chat thread-open">
        <header className="thread-head">
          <button className="back-btn" onClick={() => setOpenId(null)} aria-label="Back to chats">
            <BackIcon />
          </button>
          <PersonAvatar user={other} size={36} />
          <div>
            <strong>{other.name}</strong>
            {/* v2: a match is a connection, not a roster seat, so there is no
                project to name here. What the thread shows instead is the
                teams you're each on — that's what the conversation is for. */}
            <span className="thread-sub">
              {sharedTeams.length > 0
                ? `together on ${sharedTeams.map((t) => t.name).join(', ')}`
                : theirTeams.length > 0
                  ? `on ${theirTeams.map((t) => t.name).join(', ')}`
                  : isMatch
                    ? 'matched, not on a team together yet'
                    : 'not matched'}
            </span>
          </div>
          <button
            className="btn ghost small members-btn"
            onClick={() => setReporting(true)}
            aria-label={`Report or block ${other.name.split(' ')[0]}`}
          >
            <MoreIcon size={18} />
          </button>
        </header>

        <div className="messages" role="log" aria-live="polite">
          {messages.length === 0 && isMatch && (
            <div className="icebreakers">
              <p className="dim">Break the ice:</p>
              {icebreakers(other.id).map((ib) => (
                <button key={ib} className="icebreaker" onClick={() => send(ib)}>
                  {ib}
                </button>
              ))}
            </div>
          )}
          {messages.map((m) =>
            m.teamId ? (
              <InviteBubble
                key={m.id}
                teamId={m.teamId}
                fallback={m.text}
                mine={m.fromId === ME_ID}
                other={other}
              />
            ) : (
              <Bubble key={m.id} m={m} />
            ),
          )}
          <div ref={endRef} />
        </div>

        {textBlocked && (
          <p className="composer-blocked" role="alert">
            {BLOCKED_MESSAGE}
          </p>
        )}
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault()
            send(text)
          }}
        >
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={`Message ${other.name.split(' ')[0]}…`}
            aria-label={`Message ${other.name}`}
          />
          <button className="send-btn" type="submit" disabled={!text.trim() || textBlocked} aria-label="Send">
            <SendIcon />
          </button>
        </form>
        {reporting && (
          <ReportSheet
            user={other}
            threadId={thread.id}
            onDone={(blocked) => blocked && setOpenId(null)}
            onClose={() => setReporting(false)}
          />
        )}
      </div>
    )
  }

  // ---------- list ----------
  return (
    <div className="screen chat">
      <header className="screen-head row">
        <div>
          <h1>Chat</h1>
          <p className="subtitle">Your matches, invites and groups</p>
        </div>
        <button className="btn primary small" onClick={() => setCreating(true)}>
          New group
        </button>
      </header>

      {state.groups.length === 0 && directs.length === 0 ? (
        <div className="empty">
          <p>Nothing here yet</p>
          <p className="empty-sub">
            Chats open when you match with someone, or start a group for your club or project.
          </p>
          <button className="btn primary" onClick={goFind}>
            Find teammates
          </button>
        </div>
      ) : (
        <ul className="thread-list">
          {state.groups.map((g) => {
            const last = [...state.messages].reverse().find((msg) => msg.matchId === g.id)
            return (
              <li key={g.id}>
                <button className="thread-item" onClick={() => setOpenId(g.id)}>
                  <Avatar name={g.name} photoUrl={`gen:${g.imageHue}`} size={48} />
                  <div className="thread-text">
                    <strong>{g.name}</strong>
                    <span className="thread-last">
                      {last ? last.text : `${g.memberIds.length + 1} members`}
                    </span>
                  </div>
                  {unreadByThread[g.id] ? (
                    <span className="badge thread-badge">{unreadByThread[g.id]}</span>
                  ) : (
                    <span className="thread-group-tag">Group</span>
                  )}
                </button>
              </li>
            )
          })}
          {directs.map((m) => {
            const u = userById(m.userId)
            if (!u) return null
            const last = [...state.messages].reverse().find((msg) => msg.matchId === m.id)
            return (
              <li key={m.id}>
                <button className="thread-item" onClick={() => setOpenId(m.id)}>
                  <PersonAvatar user={u} size={48} />
                  <div className="thread-text">
                    <strong>{u.name}</strong>
                    <span className="thread-last">
                      {last ? (last.teamId ? `Court invite: ${teamById(last.teamId)?.name ?? last.text}` : last.text) : 'You matched. Say hi.'}
                    </span>
                  </div>
                  {last ? (
                    unreadByThread[m.id] ? (
                      <span className="badge thread-badge">{unreadByThread[m.id]}</span>
                    ) : null
                  ) : (
                    <span className="thread-new">NEW</span>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {creating && (
        <CreateGroup
          onCreate={async (name, memberIds, hue) => {
            // the id comes from the server now — a group chat is a row, so
            // there is nothing to open until it exists
            const id = await createGroup(name, memberIds, hue)
            setCreating(false)
            if (id) setOpenId(id)
          }}
          onClose={() => setCreating(false)}
        />
      )}
    </div>
  )
}

function CreateGroup({
  onCreate,
  onClose,
}: {
  onCreate: (name: string, memberIds: string[], hue: number) => void
  onClose: () => void
}) {
  const { connections, userById } = useStore()
  /**
   * Only people you've matched with or share a team with. This listed every
   * account on campus under the words "added by your invitation only", so
   * anyone could be dropped into a thread and messaged without ever
   * connecting. The API enforces the same rule.
   */
  const invitable = connections
    .map((id) => userById(id))
    .filter((u): u is NonNullable<typeof u> => !!u)
  const [name, setName] = useState('')
  const [hue, setHue] = useState(GROUP_HUES[0])
  const [memberIds, setMemberIds] = useState<string[]>([])
  const nameRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    nameRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const toggle = (id: string) =>
    setMemberIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]))

  return (
    <div className="sheet-backdrop setup-backdrop" onClick={onClose}>
      <div
        className="setup"
        role="dialog"
        aria-modal="true"
        aria-label="New group chat"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="setup-head">
          <div>
            <p className="setup-step-label">Group chat</p>
            <h2>New group</h2>
          </div>
          <button className="sheet-close static" onClick={onClose} aria-label="Close">
            <XIcon size={14} />
          </button>
        </header>
        <div className="setup-body">
          <div className="group-identity">
            <Avatar name={name || 'New group'} photoUrl={`gen:${hue}`} size={56} />
            <div className="photo-presets">
              {GROUP_HUES.map((h) => (
                <button
                  key={h}
                  className={`photo-preset ${hue === h ? 'on' : ''}`}
                  onClick={() => setHue(h)}
                  aria-label="Group color"
                >
                  <Avatar name={name || 'G'} photoUrl={`gen:${h}`} size={30} />
                </button>
              ))}
            </div>
          </div>
          <label className="field">
            Group name
            <input
              ref={nameRef}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={40}
              placeholder="e.g. UCI AI Club Winter Projects"
            />
            {findBlocked(name, 'public') && (
              <span className="error" role="alert">
                {BLOCKED_MESSAGE}
              </span>
            )}
          </label>

          <h4 className="skill-cluster-h">
            Invite people <em>added by your invitation only</em>
          </h4>
          {invitable.length === 0 && (
            <p className="setup-status">
              Match with someone first, or join a team. A group chat is built from people
              you&apos;re already connected to.
            </p>
          )}
          <ul className="invite-list">
            {invitable.map((u) => (
              <li key={u.id}>
                <label className="invite-row">
                  <PersonAvatar user={u} size={36} />
                  <span className="invite-text">
                    <strong>{u.name}</strong>
                    <span>{u.major}</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={memberIds.includes(u.id)}
                    onChange={() => toggle(u.id)}
                    aria-label={`Invite ${u.name}`}
                  />
                </label>
              </li>
            ))}
          </ul>
        </div>
        <footer className="setup-foot">
          <span className="panel-hint" style={{ color: 'var(--secondary)' }}>
            {memberIds.length} invited
          </span>
          <button
            className="btn primary"
            disabled={!name.trim() || memberIds.length === 0 || !!findBlocked(name, 'public')}
            onClick={() => onCreate(name.trim(), memberIds, hue)}
          >
            Create group
          </button>
        </footer>
      </div>
    </div>
  )
}

function GroupMembers({
  group,
  onAdd,
  onRemove,
  onLeave,
  onClose,
}: {
  group: GroupChat
  onAdd: (ids: string[]) => void
  /** `endsGroup`: they were the only other person, so the group goes too */
  onRemove: (id: string, endsGroup: boolean) => void
  onLeave: () => void
  onClose: () => void
}) {
  const { state, userById, connections } = useStore()
  const [adding, setAdding] = useState(false)
  /**
   * Leaving is destructive and irreversible — the thread and its whole
   * history go with it, and rejoining needs someone to re-invite you. A
   * single tap next to "Add people" is far too easy to hit by accident.
   */
  const [confirmLeave, setConfirmLeave] = useState(false)
  /** the member whose Remove is waiting on a second tap */
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null)
  /** the member being reported, from inside this group */
  const [reportingId, setReportingId] = useState<string | null>(null)

  // Everyone, me included, in join order: the full thread row has both. The
  // header used to say "You · created this group" to every member, whoever
  // had actually made it.
  const thread = state.threads.find((t) => t.id === group.id)
  const joined = thread?.memberIds ?? [ME_ID, ...group.memberIds]
  const admin = groupAdmin(thread?.createdBy, joined)
  // the admin at the top, then join order (people added together tie, and
  // the server breaks that by id, which would otherwise shuffle the maker)
  const everyone = admin ? [admin, ...joined.filter((id) => id !== admin)] : joined
  const iAmAdmin = admin === ME_ID
  const madeIt = (id: string) => thread?.createdBy === id
  // Only people you're connected to. This listed every account on campus,
  // and the server refuses anyone else, so most taps on "Add" did nothing.
  const addable = connections
    .filter((id) => !everyone.includes(id))
    .map((id) => userById(id))
    .filter((u): u is User => !!u)
  const endsGroup = everyone.length <= 2

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="sheet-backdrop setup-backdrop" onClick={onClose}>
      <div
        className="setup"
        role="dialog"
        aria-modal="true"
        aria-label="Group members"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="setup-head">
          <div>
            <p className="setup-step-label">{group.name}</p>
            <h2>Members</h2>
          </div>
          <button className="sheet-close static" onClick={onClose} aria-label="Close">
            <XIcon size={14} />
          </button>
        </header>
        <div className="setup-body">
          <ul className="invite-list">
            {everyone.map((id) => {
              const me = id === ME_ID
              const u = me ? state.me : userById(id)
              if (!u) return null
              const role = madeIt(id) ? 'Made this group' : id === admin ? 'Admin' : u.major
              return (
                <li key={id}>
                  <div className="invite-row">
                    {me ? (
                      <Avatar name={u.name} photoUrl={u.photoUrl} size={36} />
                    ) : (
                      <PersonAvatar user={u} size={36} />
                    )}
                    <span className="invite-text">
                      <strong>{me ? 'You' : u.name}</strong>
                      <span>{role}</span>
                    </span>
                    {!me && confirmRemove !== id && (
                      <button
                        className="btn ghost small members-btn"
                        onClick={() => setReportingId(id)}
                        aria-label={`Report or block ${u.name.split(' ')[0]}`}
                      >
                        <MoreIcon size={16} />
                      </button>
                    )}
                    {iAmAdmin && !me && confirmRemove !== id && (
                      <button className="btn ghost small danger-text" onClick={() => setConfirmRemove(id)}>
                        Remove
                      </button>
                    )}
                  </div>
                  {confirmRemove === id && (
                    <div className="confirm-inline member-remove" role="alertdialog" aria-label={`Confirm removing ${u.name}`}>
                      <span>
                        Remove <strong>{u.name.split(' ')[0]}</strong>?{' '}
                        {endsGroup
                          ? 'A group needs two people, so this ends it.'
                          : 'They can be added back later.'}
                      </span>
                      <button className="btn ghost small" onClick={() => setConfirmRemove(null)}>
                        Cancel
                      </button>
                      <button
                        className="btn primary small danger"
                        onClick={() => {
                          setConfirmRemove(null)
                          onRemove(id, endsGroup)
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>

          {adding ? (
            <>
              <h4 className="skill-cluster-h" style={{ marginTop: 16 }}>
                Add people
              </h4>
              {addable.length === 0 ? (
                <p className="sheet-commit">
                  Everyone you&apos;ve matched with or share a team with is already here.
                </p>
              ) : (
                <ul className="invite-list">
                  {addable.map((u) => (
                    <li key={u.id}>
                      <div className="invite-row">
                        <PersonAvatar user={u} size={36} />
                        <span className="invite-text">
                          <strong>{u.name}</strong>
                          <span>{u.major}</span>
                        </span>
                        <button className="btn ghost small" onClick={() => onAdd([u.id])}>
                          Add
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <button className="btn ghost" style={{ marginTop: 14 }} onClick={() => setAdding(true)}>
              Add more people
            </button>
          )}
        </div>
        <footer className="setup-foot">
          {confirmLeave ? (
            <div className="confirm-inline" role="alertdialog" aria-label="Confirm leaving">
              <span>
                Leave <strong>{group.name}</strong>? You&apos;ll lose the thread, and someone has
                to invite you back.
              </span>
              <button className="btn ghost small" onClick={() => setConfirmLeave(false)}>
                Cancel
              </button>
              <button className="btn primary small danger" onClick={onLeave}>
                Leave
              </button>
            </div>
          ) : (
            <>
              <button
                className="btn ghost danger-text"
                onClick={() => setConfirmLeave(true)}
              >
                Leave group
              </button>
              <button className="btn primary" onClick={onClose}>
                Done
              </button>
            </>
          )}
        </footer>
      </div>
      {reportingId && userById(reportingId) && (
        <ReportSheet
          user={userById(reportingId)!}
          threadId={group.id}
          onClose={() => setReportingId(null)}
        />
      )}
    </div>
  )
}

/**
 * One message. Your own carries its delivery state until the server has it:
 * faint while sending, and a failed one says so with a retry right under it.
 */
function Bubble({ m }: { m: Message }) {
  const { retryMessage } = useStore()
  const mine = m.fromId === ME_ID
  return (
    <>
      <p className={`bubble ${mine ? 'mine' : 'theirs'} ${m.status ?? ''}`}>{m.text}</p>
      {m.status === 'failed' && (
        <button className="bubble-retry" onClick={() => retryMessage(m.id)}>
          Not sent. Tap to retry.
        </button>
      )}
    </>
  )
}

/**
 * A court invite inside a 1:1 conversation. The status comes from the live
 * request, not the message, so the card stays true after it's answered or
 * withdrawn. "View court" opens the court sheet, where the invitee accepts.
 */
function InviteBubble({
  teamId,
  fallback,
  mine,
  other,
}: {
  teamId: string
  fallback: string
  mine: boolean
  other: User
}) {
  const { state, teamById } = useStore()
  const openCourt = useOpenCourt()
  const team = teamById(teamId)
  const invitee = mine ? other.id : ME_ID
  const request = [...state.requests]
    .reverse()
    .find((r) => r.teamId === teamId && r.userId === invitee && r.direction === 'invite')
  const first = other.name.split(' ')[0]
  const status = !request
    ? 'Invite withdrawn'
    : request.status === 'accepted'
      ? mine
        ? `${first} joined`
        : 'You joined'
      : request.status === 'declined'
        ? mine
          ? `${first} declined`
          : 'You declined'
        : mine
          ? `Waiting on ${first}`
          : 'Tap to see the court and answer'
  return (
    <div className={`invite-bubble ${mine ? 'mine' : 'theirs'}`}>
      <span className="invite-kicker">Court invite</span>
      {/* a withdrawn invite to a private court can't see the court any more;
          the message text is "Invited you to join X", so keep just the name */}
      <strong>{team?.name ?? fallback.replace(/^Invited you to join /, '')}</strong>
      <span className="invite-status">{status}</span>
      {team && openCourt && (
        <button className="btn small invite-open" onClick={() => openCourt(team.id)}>
          View court
        </button>
      )}
    </div>
  )
}
