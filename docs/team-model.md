# Team & matching model (v2)

The model the app runs on. Written down because it changes the shape of
`Match`, deletes three types, and repoints the signature drag interaction —
all of which the UI is built against.

Status: **data model and backend complete** (see the implementation notes at
the bottom). Every row is in Postgres, every rule is enforced server-side, and
there is no sample data behind any of it. The surfaces work but have not been
redesigned around the model yet — that's the next pass, and it should be a
frontend-only one.

---

## Why v1 was incoherent

Two different types modelled the same real-world thing:

- `Project` + `Court` — the team **you** own, built through the creation flow
- `OpenTeam` — **other people's** teams… which were seeded fiction. No code
  path ever created one.

So "my team" and "someone else's team" were unrelated objects. Hence the
contradiction: everyone can own a court, yet a group is supposed to have one
owner.

The bench was a symptom. It did two unrelated jobs at once — a private
shortlist ("maybe this person") **and** a matching signal (a draft target
feeding the algorithm at 0.7 weight). Half-connect, half-join, so it never
read as either.

---

## Two layers, deliberately different in weight

**Discovery — casual, reversible.** Find shows a ranked grid of people. You
read bios. Interest is lightweight and carries no team implications.

**Teams — formal, deliberate.** A court is created on purpose and joined only
by an explicit request or invite that the owner accepts. Never by a gesture.

Chat is the bridge: match → talk → share a court → request → accept.

A **match is a connection between two people.** It is not team membership and
implies nothing about teams. This is the load-bearing distinction; v1
conflated the two.

---

## Rules

- A person may be in **several teams** and **own several teams**.
- A team has exactly **one owner**.
- **Public** (`visibility: 'open'`) — listed in Find's **Courts** tab (every
  public team with a seat free, scoped to a class or event when Find is) and
  in its event's sheet. Accepts join requests from anyone. An event or class
  is context, not a requirement: a side project with neither is still listed.
  It used to be listed *only* per event, which meant no events on the
  calendar made every public team unfindable. **A match is not a prerequisite**: you can request
  cold, or match first and talk it through. Both paths are first-class.
- **Private** (`visibility: 'invite'`) — not listed, no requests. Chosen in the
  creation flow or the edit sheet; the wording for both lives in
  `VISIBILITY_OPTIONS` (`src/logic/teams.ts`). The owner can
  invite **anyone**, matched or not. New courts default to private.
- **An invite is delivered in chat.** It lands in the 1:1 conversation with
  the invitee (started if needed) as a card that opens the court, and the
  invitee can see that court even when it's private. Accept / Decline live on
  the court card. Before this nothing showed an invitee their invite.
- **Find is for meeting people.** Anyone you've matched with or share any
  team with is left out of Find and Home's suggestions.
- **Listed ≠ open.** A team appears in browse only when it is public *and* has
  an open spot. Keep these independent — conflating them makes a full team
  silently go private.
- The **joiner picks the role** from whatever spots are open. Role labels are
  flavour (Sharpshooter, Analyst, Director), not real-world commitments.
- Joining is always a **mutual accept**: requester asks and owner accepts, or
  owner invites and the person accepts. Nobody is ever auto-added.

---

## Data

```
Team         id, ownerId, name, type, eventId?, classCode?,
             visibility: 'open' | 'invite', size, roles[], deadline?, blurb?
TeamMember   teamId, userId, roleLabel, status: 'pending' | 'confirmed'
JoinRequest  teamId, userId, roleLabel, direction: 'request' | 'invite', status
Interest     fromId, toId, choice: 'yes' | 'later'
Match        userA, userB        ← mutual 'yes'. A person link. No project.
```

### Breaking change for the UI

`Match` is currently `{ id, userId, projectId, strength }` — a match *is* a
teammate on a specific project. It becomes a plain person-to-person link.

**Anything reading `match.projectId` or `match.strength` breaks.** Chat threads
key off the match id, which still works, but the "teammates on <project>"
subtitle in the thread header has no project to name any more.

### Deleted

`OpenTeam`, `Court.bench`, `Draft`, `DraftTarget`, `MatchStrength`.

A private **Saved** list may replace the bench, but it is a bookmark only —
invisible to others, not a signal, not a handshake, and absent from ranking.

### "Not interested" is a demote, not a hide

`Interest.choice = 'later'` sends someone to the **back** of the ranked grid.
Their profile stays reachable. It is not a block and not permanent.

This matters in a 30-person class: passing on someone before they have filled
in a bio shouldn't remove them from the only pool you have.

---

## Ranking

Ranking **orders** the grid. It never decides, never filters, never hides.
Most matching is done by the user reading bios — the score only decides who
they read first, which is why it can afford to be simple.

Scope first: Find is always scoped to a class, an event, or all-campus.
Everyone in view already shares that context, so **shared context is not a
scoring factor** — scoping absorbed it.

| Signal | Similar or different | Why |
| --- | --- | --- |
| Commitment (1–4) | **similar** | you want someone putting in the same hours |
| Working style (5 axes) | **similar** | skipped when either hasn't answered |
| Skills | **different** | reward what they have that you lack |
| Recently active | tiebreaker | avoid recommending ghosts |

Plain weighted average of whatever is available. Anyone who has already
expressed interest in you floats to the top regardless.

**Skills must not be scored as similarity.** A naive closeness score ranks the
person most like you first, which for a team is backwards — you want
complement on skills and similarity on habits.

Having requested to join someone's team is **not** a ranking signal.

Each card carries one plain-English line: *"Both all-in · they do design, you
don't."* If a factor can't be said in a clause like that, it probably
shouldn't be in the score.

### The percent is damped by how much was known

A viewer who skipped the skills step and the quiz leaves only commitment and
activity in play — and since commitment is a four-option dropdown, *everyone
who picked the same option scores identically*. Undamped, that profile saw a
wall of four **99%** matches derived from nothing but "you both chose Steady":
useless to scan, and a confidence the data cannot support.

So the score is multiplied by how much of the model had data
(`CONFIDENCE_FLOOR` in `matching.ts`). Relative **ordering is unchanged** — only
the claim is. A blank profile now tops out around 77% instead of 99%, and Find
says why, pointing at the viewer's own profile rather than at the old (and now
irrelevant) advice about adding needed roles to a project.

### Dropped from v1

- **Role fit** (was 0.30, the heaviest) — needs a team with defined roles, which
  doesn't apply while browsing. Doubly moot now that roles are flavour.
- **Evidence-calibrated level matching** — a nice idea, but overkill when people
  are reading the bio anyway. Keep collecting evidence lines as *profile
  content*; stop scoring them.
- **Year proximity** — weighted 0.03. Noise.
- **Weight renormalization** — the machinery existed to avoid penalizing missing
  data. With four factors, just average what's present.

---

## Court metaphor

**It stays.** Teams are still courts: hardwood, positions, the whole scene.
They are just more reserved — a court is the committed artifact, not a
recruiting surface.

**Repoint the drag interaction.** You can no longer drag a person from Find
onto your court; recruiting is formal now. Instead, drag **confirmed members
between position slots** to assign roles. The drop-target code already exists,
so the court stays tactile and the metaphor survives.

Profile cards open from **everywhere** — Find, MyCourt, chat, a shared roster —
and it is the same sheet each time. `ProfileSheet` already does this; its drag
affordance becomes optional, since it will now open in contexts where dragging
is meaningless.

---

## Chat

Threads come from matches (person-to-person) and from user-created groups.
**A thread is a row** — `threads` plus `thread_members`, with
`messages.thread_id` referencing it — and that membership list is what decides
who may read and post.

A match thread's id is derived rather than random, so both sides and the API
can name it without a lookup, but it is derived from **both** ids in sorted
order: `m_<lesser uuid>_<greater uuid>`. `matchThreadId()` in
`src/logic/team-rules.ts` is the single definition, imported by the API.

It was `m_<the other person's id>` at first, which is not symmetric: the two
people in one conversation computed two different ids and each wrote into a
thread the other never read. Nothing caught it for weeks because the only
replies in the app were canned strings the client injected locally, under its
own id. Two real accounts reveal it in one message.

**Group chats are threads too**, and you can only add people you have matched
with or share a team with (`connectionsOf` server-side, `connections` in the
store). The sheet has always said "added by your invitation only"; it used to
list every account on campus.

Because joining is decided in conversation, chat should **prompt the questions
that actually matter**: do you have a group already? how many people? who's in
it? The existing icebreaker mechanism is the place for these.

**Sharing a team in chat** posts its roster so the other person can see who is
already on it, with every member's card clickable through to their profile.
Not built yet.

---

## Ownership, leaving, and one-team-per-event

**One team per event, full stop** — owned or joined. You cannot be on two
teams at the same hackathon in any capacity. It makes "whose team is this"
unanswerable, and most organisers forbid competing twice anyway.

Across *different* events a person may be on many teams: a class project, a
hackathon team, and a film crew at once. The limit is per-event, never global.

### Creating a second team for an event you already own one for

This is **blocked**, not confirmed-and-overwritten.

The original sketch was a "are you sure? this will trash the other one"
prompt. That can't be right once the first team has members: three people
agreed to be on that roster, and a prompt shown to one person silently
disbands something three others are relying on. Destroying a team has to be
its own deliberate act, not a side effect of creating a different one.

So: the owner must first either **transfer ownership** or **disband** (which
notifies every member). Then they can create the new one. A team whose only
member is the owner disbands outright — there's nobody to transfer to and
nothing to notify.

### Accepting an invite to another team at the same event

Same constraint, from the other side. If you own a team for an event and
accept an invite to a different team at that event, you are **leaving the team
you own**, which requires picking a new owner first — or disbanding it if
you're the only member.

> **Assumption, flag if wrong:** this rule is scoped to *the same event*.
> Owning a class-project team must not block accepting a hackathon invite, so
> the check is per-event, not global.

### Joining a second team at an event you're already on one for

Accepting warns you first: **you are leaving the team you're on.** Confirming
removes you from the old team and adds you to the new one.

If you *owned* the old team, leaving requires naming a new owner — or the team
disbands, when you were its only member. The warning has to say which of those
is about to happen, because "you'll be leaving Zot n Go" and "Zot n Go will
cease to exist" are very different things to confirm.

---

## Request throttling

A decline is not necessarily a rejection of the person — a team fills up, a
spot reopens later. But repeated asking is harassment, so requests are capped.

Per (person, team):

1. Up to **3 requests**. Each may be declined.
2. After the 3rd decline, the person is **suspended from requesting that team
   for one week**.
3. After the week, **one final request**. If that is declined too, they can
   never request *that team* again.

> **Assumption, flag if wrong:** step 3 is my reading. As stated — "3 times,
> then suspended for a week, then never again" — the week does no work, since
> a permanent block follows it regardless. A cooldown that leads to one last
> chance is the version where the week means something. If you really want it
> permanent at 3, drop step 3 and the suspension with it.

**The block applies to requests, never to invites.** An owner can always
invite someone who has been blocked from requesting. Without that escape
hatch, three unlucky declines would permanently prevent a team from recruiting
someone it later decides it wants — the rule would end up working against the
owner it exists to protect.

The block is per **team**, not per person and not per event: being declined by
one team at ZotHacks says nothing about the others.

---

## Sub-filtering large pools

Ranking alone isn't enough in a 300-person lecture, but filtering on *skills*
doesn't describe what someone actually wants to do. Two filters that do:

- **Desired role** — what they want to play on a team
- **Commitment** — how much time they'll put in (already collected, 1–4)

### This needs a new profile field

Role labels today are **per-domain flavour** (`DOMAINS` in `src/data/domains.ts`
gives a hackathon Sharpshooter/Anchor and a film crew DP/Editor/Sound). They
are assigned per-spot by the team, and nothing on a profile says what a person
wants to be.

So a filter on role requires users to declare one, and it has to be
domain-neutral to be filterable across a mixed pool. A short universal set that
maps onto every domain:

> Builder · Designer · Researcher · Writer · Presenter · Organiser · Analyst

Multi-select, optional, on the profile. Distinct from skills (what you can do)
and from the per-spot flavour labels (what a given team calls the position).

**Agreed and implemented.** Multi-select, optional, on the "How you work" step
of profile setup. Stored in `user_roles`; `TEAM_ROLES` and `ROLE_INFO` live in
`src/data/domains.ts`. Find filters on role and commitment side by side.

---

## De-biasing beyond the major field

Removing the seeded Informatics major fixed the obvious case. These were the
structural ones left, each of which quietly made the app feel like it was for
one school:

| Was | Now |
| --- | --- |
| `code` cluster = "Engineering & code", swallowing every engineering major | split into `code` "Software & data" and `making` "Engineering & making" |
| Mech/Aero/Materials/Biomed/Chem/Electrical → `code` | → `making` |
| `SKILL_CLUSTERS` started with software — what the area browser shows first | ordered alphabetically by label |
| `domainFor()` fell back to `hackathon` | falls back to `class` |
| New-project default was `PROJECT_TEMPLATES[1]`, Hackathon | `[0]`, Class project |
| Blank profile's Home hero was `events.slice(0,3)[0]` — a hackathon | all-campus events (no domain tags) first |
| Engineering Expo tagged `['build', 'code']` | `['build', 'making']` |

The worst of these was the cluster. A Mechanical Engineering student opening
the skills step was offered **Backend dev, Frontend dev, Mobile dev, Machine
learning, Data engineering** as their home skills — the app had decided
"engineering" meant "software". Splitting it gives them Hardware, CAD,
Robotics, Circuits, Prototyping, and Testing instead.

Guarded by `npm run check`: a blank profile's top five must span four or more
majors and must not lead with a CS-cluster major.

---

## What landed, and what hasn't

**Implemented.** `src/logic/teams.ts` holds the pure rules (spots,
availability, one-per-event, throttling, match derivation and thread naming)
with 37 behaviour checks in `scripts/check-teams.ts`. The store is rebuilt on
`teams`/`members`/`requests`/`interests`/`saved`/`threads`, all of it from
Postgres.

| Gone | Replaced by |
| --- | --- |
| `Project` + `Court` + `OpenTeam` | one `Team` + `TeamMember` rows |
| `Court.bench` | `state.saved` — a private bookmark, no team needed |
| `Draft` / `DraftTarget` | `Interest` (`yes` / `later`) |
| `Match { projectId, strength }` | `Match { userId }` — a person link |
| `MatchStrength`, `SCOUT_PROJECT` | nothing; both were artifacts of the old model |

Behaviour that changed where you'll see it:

- **Find's save-heart** is a private bookmark. It used to add to the court's
  bench, which meant saving someone forced you through court creation first.
- **ProfileSheet** offers Interested / Invite / Save / Not right now. "Add to
  bench" and the drag-onto-your-court overlay are gone — a gesture can't put
  anyone on a roster.
- **Drag on the court REASSIGNS ROLES** among people already on the team. Drop
  someone on another position and the two swap labels. The gesture survived;
  its meaning changed.
- **The bench tray** is now an "Invited" tray showing who hasn't answered.
- **MatchCelebration** says "You matched with X", not "X is on your team" — a
  match never granted a roster seat.
- **Chat's thread header** shows the teams you're each on instead of naming a
  project a match no longer has.
- **Event pages** list available teams (public *and* with a seat free) and warn
  about the one-team-per-event cost before you ask.

**Not done.** The surfaces are adapted, not redesigned:

- MyCourt and CourtManager still look like v1 with v2 data behind them.
- There is no dedicated "browse available teams" screen outside event pages.
- Sharing a team's roster into a chat isn't built.

**The demo scaffolding is gone.** `answerLater` used to answer every handshake
on a timer and `theirInterest` faked the other side of a swipe, because the
only people to interact with were the 14 seeded students. Both are removed
along with the cohort: a request now sits pending until a real owner answers
it, and a match needs a real second person to say yes. See
`npm run check:api`, which is how that is tested now.

---

## Persistence

Teams, roster, handshakes, swipes, saved list and chat are all in Postgres.
The tables are in `db/schema.sql`; `GET /api/state` returns the lot in one
round trip, which is what the client hydrates from on boot.

**Rules are enforced server-side.** `src/logic/team-rules.ts` is imported by
both the client and `api/_lib/teams.ts` — deliberately, because a client-side
rule is advisory and anyone can POST whatever they like. One implementation,
enforced where it can't be bypassed, mirrored client-side for instant
feedback. Verified against the live database: one-team-per-event refuses with
the right message, a full team refuses a request, 3 declines then a 7-day
cooldown, only the OWNER may answer a request and only the INVITEE may answer
an invite, nobody can forge someone else's interest, and one person's saved
list is invisible to another.

**Mutations write through.** The reducer updates locally first so nothing
waits on a round trip, then the server's authoritative copy replaces it. If
the server REJECTS the action, the client re-syncs — which undoes the
optimistic change rather than leaving the UI showing something that never
happened.

### Things that are easy to get wrong here

**Identity.** The store works in `ME_ID` ('me') space; the server works in
real user ids. `src/api/client.ts` translates at the boundary — outbound 'me'
becomes the real id, inbound real id becomes 'me'. Without it a team you own
comes back with `ownerId: '<uuid>'` and every `ownerId === ME_ID` check in the
UI silently reports false.

**Thread ids are the exception to identity translation.** A match thread is
named from BOTH real user ids in sorted order (`matchThreadId`), so rewriting
one to 'me' produces a name the server has never heard of. `state.myId` holds
the real id for exactly this, next to `me.id === ME_ID`.

**Atomicity.** The Neon http driver sends each statement as its own request,
so a sequence of writes is not a transaction unless you ask for one.
Accepting a request (update + seat), transferring ownership (three writes) and
creating a team (team + role labels) each use `sql.transaction([...])` —
half-applied, any of them leaves a broken team.

On sync, **every row comes from the server verbatim**. There is nothing local
left to preserve: when sample teams and seeded swipes lived in the client this
had to merge them back, and the fallbacks resurrected an unsaved bookmark or
an un-demoted person the moment the next sync landed.

### Database-level integrity

The three items that used to sit here were all consequences of the sample
cohort, and all three are closed.

**User-id columns are `uuid references users (id) on delete cascade`.** They
were `text` with no reference solely to hold sample ids (u1..u14) that had no
account. Deleting an account now takes its swipes, bookmarks, seats, threads
and messages with it, which `npm run check:api` asserts directly.

**Roster invariants are a trigger**, not only an API check.
`team_members_guard_trg` rejects a row for the team's own owner (their seat is
implicit — `filledCount()` counts `1 + rows`) and any row that would exceed
`teams.size`. The API still checks both, because it has the error message
worth showing, but its check is read-then-write: two accepts arriving together
could each see the same free seat.

**Messages are scoped by thread membership.** `loadTeamState` filters to
threads the viewer is in and `POST ?kind=message` calls `assertThreadMember`.
Before this, `GET /api/state` returned `select * from messages` — the entire
table, to anyone with a session. It looked harmless because every thread was
with a sample person whose replies the client invented locally.

The mutual-accept rule itself is deliberately **not** a trigger. A seat can
only be created by `PATCH /api/requests?id=`, but ownership transfer
legitimately writes a seat with no matching request, so a constraint strict
enough to be worth having would reject a correct operation. The transaction
above is what makes it hold.

### Remaining

- A thread is pruned when it drops below two members (`threads_prune_trg`), so
  a match whose other side deletes their account loses its history. That is
  the intended rule, but it is worth revisiting if accounts ever become
  deletable from the UI — the surviving person may want the transcript.
- `events.teamsForming` is counted per request. Fine at this size; it wants a
  materialised count if the catalog or the team count grows.
