# Team & matching model (v2)

The model the app is moving to. Written down because it changes the shape of
`Match`, deletes three types, and repoints the signature drag interaction —
all of which the UI is built against.

Status: **data model implemented** (see the implementation notes at the
bottom). The surfaces work but have not been redesigned around it yet — that's
the next pass.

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
- **Public** (`visibility: 'open'`) — listed in its event/class browse, accepts
  join requests from anyone. **A match is not a prerequisite**: you can request
  cold, or match first and talk it through. Both paths are first-class.
- **Private** (`visibility: 'invite'`) — not listed, no requests. The owner can
  invite **anyone**, matched or not.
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

Because joining is decided in conversation, chat should **prompt the questions
that actually matter**: do you have a group already? how many people? who's in
it? The existing icebreaker mechanism is the place for these.

**Sharing a team in chat** posts its roster so the other person can see who is
already on it, with every member's card clickable through to their profile.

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
availability, one-per-event, throttling, match derivation) with 31 behaviour
checks in `scripts/check-teams.ts`. The store is rebuilt on
`teams`/`members`/`requests`/`interests`/`saved`.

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
- Teams, members, requests and interests are **client-only** — none of it is in
  Postgres yet, so it all resets on refresh. The tables are sketched below.
- Sharing a team's roster into a chat isn't built.
- Demo scaffolding still simulates the other side of every handshake on a
  timer (`answerLater` in the store). Note the two interest directions:
  `setInterest` writes ME → THEM, `theirInterest` writes THEM → ME. The
  reciprocation needs the second one; using the first just rewrites your own
  row, and no mutual pair ever forms.

### Next-pass tables

```
teams(id, owner_id, name, type, size, visibility, event_id, class_code,
      deadline, blurb, owner_role)
team_roles(team_id, idx, role_label)
team_members(team_id, user_id, role_label, status)
join_requests(id, team_id, user_id, role_label, direction, status,
              attempts, blocked_until, exhausted)
interests(from_id, to_id, choice)
saved(user_id, saved_user_id)
messages(id, thread_id, from_id, body, created_at)
```

The mutual-accept rule should be a database invariant, not just app logic: a
member row may only reach `confirmed` when a matching accepted request exists.
Enforce it with a trigger.
