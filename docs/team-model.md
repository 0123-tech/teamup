# Team & matching model (v2)

The model the app is moving to. Written down because it changes the shape of
`Match`, deletes three types, and repoints the signature drag interaction —
all of which the UI is built against.

Status: **agreed, not yet implemented.** The code still runs the v1 model
described at the bottom.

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

## Still to decide

- Can one person hold two teams for the **same event**? Probably shouldn't, but
  nothing currently prevents it.
- Can an owner **leave** or **transfer** a team they own?
- Does a **declined** request allow a retry, and after how long?
- For a 300-person lecture, does scope need **sub-filtering** (by skill, by
  commitment) on top of ranking?

---

## v1, for reference

What the code does today, until this lands:

- `deriveMatches()` returns **confirmed teammates only** — a match *is* a
  roster member.
- Drafting someone to your court creates a pending `TeamInvite`; they accept on
  a timer (`answerInvite`, demo behaviour).
- `OPEN_TEAMS` is seeded; `requestJoin` fakes the owner's answer on a timer.
- Scoring is eight weighted factors in `WEIGHTS` (`src/logic/matching.ts`) with
  renormalization for absent factors.
- `FindScope` (`all | event | class`) exists and works, but defaults to `all`.
