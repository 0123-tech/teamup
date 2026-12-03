# TeamUp — working notes for agents

A UCI app that matches students into project teams. React + Vite SPA, Vercel
Functions for the API, Neon Postgres, Capacitor for iOS.

**Read `docs/team-model.md` before changing anything about teams, matching, or
the Find grid.** It is the agreed v2 model.

**There is no sample data.** Profiles, teams, rosters, swipes, bookmarks,
threads and messages all come from Postgres and nowhere else. `npm run dev`
alone no longer shows an app — Vite doesn't serve `/api`, and with nothing to
fall back to the UI says it can't reach TeamUp. Use `npm run dev:api`.

```bash
npm run dev:api     # app + API on :3000 — THE way to run this locally
npm run dev         # UI only; no /api, so the app shows its offline screen
npm run build       # tsc -b (typechecks src, api AND db) + vite build
npm run lint
npm run check       # pure-logic checks: ranking + team rules. No server needed.
npm run db:check    # does the database match the code? (dev branch)
npm run check:api   # END-TO-END with real accounts against a running server
npm run check:ui    # clicks Home's controls in a real browser, same server
npm run check:setup # drives PROFILE SETUP in a browser, same server
npm run check:trio  # THREE phones: match, chat, invite, request, accept, group
npm run check:crowd # a crowd acting at once via the API; views vs DB each round
npm run check:visual   # screenshots every screen, 2 phones × 2 themes, and audits them
npm run check:monkey   # random taps; fails on page errors, 5xx, frozen tabs
npm run check:invariants  # read-only: states the team model says can't exist
npm run check:push     # the APNs sender + every push trigger, against a fake Apple
npm run check:review   # App Review's sign-in, and that its sandbox is sealed both ways
npm run review:seed    # rebuild App Review's demo campus (-- --prod for production)
npm run reports        # open reports (add -- --prod for production)
```

Prefix any of the server checks (api, ui, setup, trio, crowd, visual, monkey,
review) with `OWN_SERVER=1` and they start their own `vercel dev` on :3100
(no `dev:api` needed) and restart it between rounds.
**That restart is not optional for long runs**: under sustained load vercel
dev starts a worker process per function and never reaps them. One 300-walk
monkey run left 516 of them holding ~58 GB and froze the Mac. The checks stop
or restart past `MAX_DEV_WORKERS` (default 40). Only one can hold :3100 at a
time; a second refuses to start. Production doesn't do this.

`npm run check:api` is the one that matters most for anything touching the
API. It signs up four real accounts (seeding its own sign-in codes), matches
two of them, exchanges messages, builds a team, enrols an authenticator and
proves the sign-in challenge holds, then deletes everything afterwards. A whole class of bug here is
invisible to a typecheck and to a single browser window — see **Two accounts**
below.

---

## Things that will bite you

These are all deliberate. Each one looks like a bug or an oversight and isn't.

### A stored preference needs BOTH halves wired, and only one was

`openToJoin` wrote correctly and was never read back. The store kept its own
top-level flag initialised to `true`, `toUser` in `api/_lib/users.ts` selected
`open_to_join` and then didn't map it onto the user, and the toggle's patch
was cast `as Partial<User>` for a key the type didn't have — so nothing
anywhere complained.

What that looked like: the switch came up **on** for everyone on every load,
whatever the row said. And `GET /api/users` really does filter
`where open_to_join`, so anyone whose row was `false` was invisible in Find
while their own screen told them they were visible. Tapping the switch sent
`false` again, because the flag it negated had just been reset to `true`.

It now lives on the user next to `matchOnYear`, read as
`state.me.openToJoin !== false`. **If you add a stored preference, assert the
read, not just the write** — `npm run check:ui` does it by toggling, reading
the row out of Postgres, reloading and comparing the screen to the row.

**This has now happened twice.** `completedClasses` arrived with a correct
write path and no read: `PATCH /api/profile` filled `user_completed_classes`
and `loadUsers` never selected it, so profile setup reopened with the field
empty and looked like it had failed to save. `npm run check:setup` answers the
general case — it seeds a full profile through the API, then asserts every
field reads back onto the screen. It is also the only check that can see a
MAPPING bug: `year` is stored `'3rd year'` and displayed `'Third year'`,
`commitment` is `3` and displayed `'Serious'`, and a style axis of `0.8` has
to light the second answer, not the first.

`completedClasses` has since lost its screen: setup no longer asks for it
(nobody lists every course they've taken; current classes are what a team forms
around). The column, the read and the write are all still there, and setup
deliberately leaves the key OUT of its patch — `PATCH /api/profile` only
rewrites that table when the key is present, so existing rows survive a save.
`check:setup` still seeds two and still expects two afterwards.

**And a third time**, one layer further in: chat read marks (`readAt`) and the
bell's `noticesSeenAt` were stored and returned correctly by the server, and
then dropped by `localizeState` in `src/api/client.ts`, which rebuilds the
state object field by field. Every reload brought old messages back as
unread. **A new field on `TeamState` has to be carried through
`localizeState` too**; `check:api` now reads both back.

The per-device twin of this is `profilePromptDismissed`, which is deliberately
NOT on the user: it is localStorage (`teamup.profilePrompt.dismissed`), because
dismissing a nudge on a laptop shouldn't dismiss it on a phone. It used to be
in memory only, which made "come back later" mean "come back on reload".

### The app is for every major, not just ICS

Beyond the blank `seedMe` below, several structural defaults used to privilege
one school. They're fixed; don't reintroduce them.

- `SKILL_CLUSTERS` is **alphabetical by label on purpose** — it used to start
  with software, which is what the area browser shows first to anyone with no
  major set.
- The `code` cluster is **"Software & data" only**. Engineering disciplines
  (mech, aero, materials, biomed, chem, electrical) belong to `making`
  ("Engineering & making"). The old combined cluster offered a Mechanical
  Engineering student *Backend dev* and *Machine learning* as home skills.
- `domainFor()` falls back to `class`, not `hackathon`. A class project is the
  one project type every major actually has.
- New-project default is `PROJECT_TEMPLATES[0]` (Class project), not `[1]`
  (Hackathon).
- A user with no cluster gets **all-campus events** on Home, never
  `events.slice(0, 3)` — the array starts with a hackathon.

`npm run check` guards this: a blank profile's top five must span ≥4 majors and
must not lead with a CS-cluster major.

### `BLANK_ME` must stay blank — never give it a major

`src/data/seed.ts` holds the signed-in user's empty shape with **no major, no
year, no skills, no classes**, and `POST /api/auth` creates the row the same
way. This is load-bearing. It used to seed an Informatics profile, which meant
anyone who skipped profile setup silently inherited a computer-science home
feed they never asked for.

Every consumer already handles "no cluster" as "show all of campus" — Home's
zones, Opportunities, the matcher. A blank profile is a **supported state**,
not a broken one. If you add personalization, it needs a no-cluster branch.

### Sign-in is two factors, both server-side

1. **Email.** `POST /api/auth?step=request-code` issues a 6-digit code, hashed
   in `email_codes` and emailed via Resend. `POST /api/auth` checks it.
2. **Authenticator**, when the account has one enrolled. Checked *before* the
   email code is spent, so needing it never costs a second email.

**The code exists ONLY in the email.** It is never in a response body, never
logged, and there is no development bypass — a bypass is indistinguishable
from the hole. Both of these were decorative before, in the same way, and both
were "fixed" by moving the decision to the server:

- the first code step generated the code in the browser and checked it in the
  browser, so it verified nothing and was deleted rather than kept
- TOTP generated the secret in the browser, verified in the browser, and
  stored the result with `updateMe` — which `PATCH /api/profile` doesn't
  accept, so "2FA on" never reached the database and reset on reload

What that was hiding: **one account per address was never the gap.** A unique
index on `lower(email)` always made a second sign-up return the same account.
The gap was that nothing proved you owned it, so typing a classmate's
`@uci.edu` signed you into their account — and because sign-in refreshes the
display name, let you rename it on the way in.

Still out of scope, deliberately: proving someone is an *enrolled UCI
student*. That needs UCI OIT (SAML/Shibboleth, and Duo the way UCI uses it
with a push). The SSO row stays visibly disabled rather than faked.

`totp_pending_secret` is a separate column from `totp_secret` on purpose. A
secret becomes live only once a code from the app proves the app has it;
writing it at generation time locks out anyone who doesn't finish scanning.
Turning the factor off needs a current code too — otherwise a stolen session
could strip it.

### The one exception: App Review's account, in a sealed sandbox

Apple's reviewer can't receive a code at an @uci.edu inbox. Rather than a
bypass, there is one configured account (`api/_lib/review.ts`):
`APP_REVIEW_EMAIL` (must end in `@teamup.invalid`, a reserved TLD that can't
be anyone's mailbox) and `APP_REVIEW_CODE` (6 digits) on Vercel. Unset
either and it can't sign in. Rate limits still apply.

**What makes it safe to hand to Apple is the cohort, not the code.** The
account is created with `users.cohort = 'review'`, and cohorts never meet:
discovery, open-team browse, and `isHiddenPair` (swipes, invites, requests,
1:1 messages) all check it, and group adds follow connections, which can't
cross. Whoever holds the credentials sees six demo students and reaches no
one real. It can't enrol an authenticator (that would lock out the next
reviewer).

`npm run review:seed` (add `-- --prod`, with `APP_REVIEW_EMAIL` exported)
deletes the review cohort and rebuilds it through the real API handlers:
matches with a chat, someone who wants to team up, an invite card, a team
with a request, an open team, a group. Rerun it before every submission.
`npm run check:review` proves the seal both ways.

The demo students are the only seeded people anywhere, and they exist only
inside that cohort; "there is no sample data" still holds for every real
student.

### Automated test accounts live in a sealed cohort too

`check:crowd` and `check:monkey` put their accounts in `users.cohort =
'test'`, the same seal as App Review's sandbox: they can't see, swipe on,
invite, request or accept a real student, and real students never see them.
This was a real leak, not a theory: during a crowd run a real account asked to
join a crowd team, a crowd owner accepted, later handed the team over, and
"T16-2" outlived the run as theirs.

The crowd test's bystander proves it each run: a real-campus account that
browses (must see no crowd accounts or teams) and reaches for a crowd team
and member (must be refused), and that nothing the crowd did touched it.
Run the crowd with the cohort set to 'campus' and it fails; that is the
control. Any new long-running check that acts on whatever it can see belongs
in this cohort.

### Email needs `RESEND_API_KEY`, and fails loudly without it

`vercel integration add resend/resend-email` provisions it. With no key,
`?step=request-code` answers **503** and says so. Do not add a fallback that
logs the code, returns it, or skips the step.

**Mail goes out from `no-reply@teamup.college`**, the app's own domain,
verified in Resend (`MAIL_FROM` is set on Vercel for every environment; DNS
is at Namecheap). `RESEND_EMAIL_DOMAIN` is left over from the Resend
integration and names the old sending domain; nothing reads it.
So codes reach any address. Check before assuming otherwise:
the Resend dashboard, or `GET https://api.resend.com/domains` with the key.

If `MAIL_FROM` were ever unset it falls back to Resend's shared
`onboarding@resend.dev`, which **only delivers to the address that owns the
Resend account**: every other address gets a 403, which `api/_lib/mail.ts`
logs in full and reports to the user as "couldn't send".

`npm run check:api` signs in without any of this: it writes its own rows into
`email_codes` using the same hash, because it has database access and an
attacker doesn't. That is why no bypass is needed in the API.

### `vercel dev` ignores `.env.local`

It fetches the Vercel project's **Development** environment variables, and
those win — over `.env.local`, over `--local`, and over an exported shell
variable. All three were tested; all three lost.

So each developer's database is set by Vercel env scoping, not by a file:

| Branch | Used by |
| --- | --- |
| `main` | production only (teamup.college) |
| `dev-caiden` | Caiden's local `vercel dev` |
| `dev-arnav` | Arnav's local `vercel dev` |

```bash
curl localhost:3000/api/health      # prints the database host it is ACTUALLY on
```

Check that before trusting any local database work. Pointing dev at production
is otherwise an invisible mistake — it is how this was discovered.

### `npm run env:pull` writes `.env.vercel`, not `.env.local`

Deliberate. Pulling into `.env.local` would silently drag a dev setup back onto
production. `.env.vercel` is reference only; nothing reads it.

### Schema changes need the migrations section

`create table if not exists` only ever CREATES. Editing a create block in
`db/schema.sql` does **nothing** to a database that already has that table.
Columns added after a table has shipped go in the explicit migrations section
at the bottom of the file, and any index depending on a new column must come
*after* the alter that adds it.

### Deploying does NOT run migrations

`npm run db:push` targets *your own dev branch*. Production is the separate
`main` branch, and nothing migrates it automatically. Ship new code against an
un-migrated production database and the **build goes green while every request
touching the new table 500s** — it fails at runtime, not at build time.

So whenever `db/schema.sql` changed, before `vercel --prod`:

```bash
npm run db:push:prod     # applies schema.sql to main, prints the host first
npm run db:check:prod    # then CONFIRM it — tables, columns, FKs, triggers
```

`db:check` answers the one question a typecheck can't: does the database this
code is about to talk to actually have the shape the code assumes? It is the
only thing that catches the failure above before users do.

This already nearly shipped broken once: `user_roles` existed only on the dev
branch, and deploying would have 500'd every sign-in, because loading any user
joins that table.

### Migrations use `DATABASE_URL_UNPOOLED`

Neon's pooler runs in transaction mode and drops the session state schema work
needs. `db:push` and `db:courses` both print the host they are about to write
to — read it.

### The course catalog is not in the repo

All 9,306 UCI courses live in the `courses` table, imported from Anteater API
(`npm run db:courses`) and searched over the wire via `/api/courses?q=`. The
catalog is larger than the app, so it is never bundled. `COURSE_CATALOG` in
`seed.ts` survives only as an offline fallback.

Search splits a query into letters + number so student shorthand resolves: the
registrar says `I&C SCI 162`, every student types `ics 162`.

Coverage is genuinely campus-wide — `I&C SCI` has **56** courses while `EDUC`
has 284, `BIO SCI` 267, `PSYCH` 224, `DRAMA` 182, `DANCE` 143.

There is no bundled fallback. A 20-course offline sample used to stand in when
`/api` wasn't served, and it made the whole catalog look missing: you'd search
for your dance class, get nothing, and reasonably conclude the app only knew
about CS. The picker lets you add a code as typed instead, which is the honest
version of the same escape hatch.

### Clubs come from UCI's registry

`src/data/clubs.ts` is generated (`npm run clubs`) from ZotSpot's public
list of student organizations, plus the engineering project teams the OEL
lists, which aren't on ZotSpot. About 800 names, small enough to bundle, so
it's loaded with `import()` when setup's club search is first used, not shipped
up front. It replaced 18 hand-typed names, some of them invented, with no
AI@UCI. Students search by nickname ("WICS", "AI@UCI"), so `ALIASES` in
`src/logic/clubs.ts` maps those to registry names; `check:setup` asserts one.
Registry names run to ~110 characters, so `PATCH /api/profile` keeps clubs up
to 120 (other fields are capped lower).

### Opportunities are a curated catalog, like events

`db/opportunities.ts` is the source for the `opportunities` table, the way
`db/events.ts` is for `events`; `db:push` upserts it and deletes rows no
longer listed. Served by `GET /api/events` alongside the events (no 13th
function). Rows past `closes_on` aren't served.

It used to be an array in `src/data/seed.ts`, mostly invented (club nights,
prize amounts, dates) behind a "Sample" chip. **Every entry must be real**,
checked against the provider's page, with the date in a comment, same as
events. The bell announces new listings and ones closing within 3 days.

---

## Ranking (`src/logic/matching.ts`)

Four factors. **It only ORDERS the Find grid** — it never decides, filters, or
hides. That constraint is what lets it stay small; don't add filtering to it.

| Signal | Direction |
| --- | --- |
| skills | **DIFFERENT** — reward what they bring that the viewer lacks |
| commitment | similar |
| style | similar, dropped when either side skipped the quiz |
| activity | tiebreaker — recency AND `onFullTeam`, which is COUNTED from the roster server-side, not stored |

**Never score skills as similarity.** A closeness score ranks the person most
like you first, and a team of five of you is not a team. Habits should match;
capabilities should complement. `npm run check` asserts this directly.

A factor with no data **drops out** rather than scoring zero — missing data is
never a penalty. The final percent is then damped by how much of the model had
data, so a profile that skipped setup can't show 99% off one shared dropdown
answer. Damping changes the claim, never the order.

Tune via the `WEIGHTS` object and the two constants above it. Every result
carries `parts` showing each factor's value.

Deliberately absent: role fit (roles are flavour labels, and it needed a team
with defined roles — doesn't apply while browsing), year proximity, and any
shared-context factor (Find is scoped, so everyone in view already shares it).

---

## The team model is v2 — don't look for v1

`Project`, `Court`, `OpenTeam`, `Draft`, `DraftTarget`, `MatchStrength` and
`SCOUT_PROJECT` are **gone**. If you find a reference, it's a leftover.

- One **`Team`** type, whoever owns it, with **`TeamMember`** roster rows.
- **`JoinRequest`** is the two-sided handshake (`direction: request | invite`).
  Nobody joins without the other side accepting — there is no gesture for it.
- **`Interest`** is a swipe (`yes` | `later`). Mutual `yes` is a **`Match`**,
  which is a link between two PEOPLE and carries no team.
- **`state.saved`** is a private bookmark list. Not a signal, not a handshake,
  no team required. It replaced the bench, which was both a shortlist and a
  matching signal and so read as neither.

Rules live in `src/logic/teams.ts`, verified by `scripts/check-teams.ts`:

- **One team per event**, owned or joined. Per-event, never global.
- **Listed ≠ open.** A team shows in browse only when it's public *and* has a
  seat free. Conflating those makes a full team silently read as private.
  Browse is Find's **Courts** tab plus each event's sheet, both through
  `availableTeams` and both rendering `TeamCard`.
- **A pending invite is a `JoinRequest`, not a roster row.** The court's
  Invited tray read the roster for `status === 'pending'`, which nothing sets,
  so it was empty however many invites were out. Read `state.requests`.
- **Requests are throttled** (3, then a week, then one last try). Throttling
  applies to requests **only** — an owner can always invite someone who has run
  out, or three unlucky declines would permanently block a team from recruiting
  a person it later wants.
- **Dragging on the court reassigns ROLES** among existing members. It cannot
  add or remove anyone, and only onto a seat the court has (`PATCH
  /api/members` refuses any other label).
- **Two people never share a seat.** The API seats the asked-for role if it's
  free, but that's read-then-write: a dozen accepts landing together all read
  "Builder is free" and a three-seat court ended up three Builders. The
  roster trigger now picks the seat too, under the same row lock as the size
  check, moving a join to the first seat with room. Insert only, because a
  court drag swaps two roles as two updates and is briefly a duplicate on
  purpose. `check:crowd`'s stampede (a dozen people, one seat, every
  `STAMPEDE`th round) is what found it.

**All of it persists** to Postgres via `GET /api/state` (one round trip at
boot) plus write-through on every mutation. `syncState` takes the server's rows
**verbatim** — it used to merge local fallbacks in, which resurrected an
unsaved bookmark or an un-demoted person on the next sync.

Rules live in `src/logic/team-rules.ts`, imported by the API too: a
client-side rule is advisory, so one-per-event, throttling, fullness and
who-may-answer are all enforced server-side. Nothing answers a handshake but
a real person; a request simply sits pending.

Two traps:

- **Identity.** The store is in `ME_ID` ('me') space, the server in real user
  ids; `src/api/client.ts` translates at the boundary. Skip it and every
  `ownerId === ME_ID` check silently reports false. **Thread ids are the
  exception** — they are built from real ids and must pass through untouched,
  which is why `state.myId` exists alongside `me.id === ME_ID`.
- **Atomicity.** The Neon http driver sends each statement as its own request,
  so a sequence of writes is not a transaction unless you say so. Accepting a
  request, transferring ownership and creating a team all use
  `sql.transaction([...])`: half of any one of them is a broken team.

### The bell reads rows, except when the row is gone

Most notices are derived from rows that exist (`src/logic/notices.ts`): a
pending invite IS its notice. That can't work for events that destroy their
row, so those are written to **`notice_log`** by the API, inside the same
transaction as the change, via `logNotice()` in `api/_lib/notices.ts`:

| Event | Who hears |
| --- | --- |
| member leaves (or moves to another team at the same event) | the owner |
| owner removes someone | the person removed |
| owner disbands | the roster + anyone with a pending invite/request |
| owner hands over | the new owner + the rest of the roster |
| owner withdraws an invite | the invitee |
| added to / removed from a group | that person |
| owner changes your role on the court | you (a no-op drop says nothing) |

Before this, a teammate walking out told nobody, and a withdrawn invite just
vanished. `team_id` has no foreign key on purpose (the notice outlives a
disbanded team), and `recipients` is a uuid array, so **no FK cascades it**:
test scripts delete their own notice rows before their accounts.

The leave / hand over / disband buttons live at the bottom of MyCourt
(`CourtExit`). An owner can't just leave: one owner per team, so they hand it
over or disband. `check:trio` walks all three and checks each bell.

### Chat is threads, scoped by membership

- A **thread is a row** (`threads` + `thread_members`), for matches and groups
  alike. `messages.thread_id` references it.
- **`kind = 'match'` means 1:1, not "matched".** Inviting someone to a court
  posts the invite into the 1:1 thread with them, creating it with
  `ensureMatchThread` if you never matched. So the client lists `directs`
  (matches + those threads), not `matches`; `matches` stays the mutual-yes
  list that drives the celebration and group-chat eligibility. Connections
  (`connectionsOf`) come from interests and rosters, never from threads, so
  an invite chat doesn't let a stranger be added to a group.
- **A message with `team_id` is a court invite card.** Its status is read
  from the live join request, not stored, so it stays right after an
  accept, decline or withdrawal.
- A match thread's id is derived so both sides can name it without a lookup,
  but **from both ids in sorted order** — `matchThreadId()` in
  `team-rules.ts`, imported by the API so there is exactly one definition.
  Never rebuild this inline, and never pass it `ME_ID`.
- **Reads and writes both check membership.** `loadTeamState` scopes messages
  to your threads; `POST ?kind=message` calls `assertThreadMember`.
- **Group members must be connections** — people you matched with or share a
  team with (`connectionsOf` server-side, `connections` in the store).
- **Only a group's admin removes people** (`groupAdmin` in `team-rules.ts`):
  whoever made it, or the longest-standing member once they've left. Everyone
  else can only leave. Both go through `DELETE ?kind=group`; a `userId` in the
  body makes it a removal.
- A thread needs two people: `threads_prune_trg` deletes one that drops below
  two members, which is also what makes deleting an account clean.
- **Read marks are server-side** (`thread_reads`, written at server time by
  `PUT /api/activity?kind=read`). `thread_id` has no foreign key on purpose:
  an untouched match has a derived id and no `threads` row yet.

### The bell is derived, not stored

`src/logic/notices.ts` reads every notice off rows that already exist:
invites, requests and their answers, new teammates, matches, people who want
you, and events added in the last 30 days. Nothing is written per
notification, so a withdrawn invite's notice disappears with it. The only
stored state is `users.notices_seen_at`, and the timestamps that made it
possible: `join_requests.answered_at`, `events.created_at`,
`team_members.joined_at`, `interests.created_at`. Chat messages are left out
on purpose; the Chat tab has its own badge.

### The user-id columns are real foreign keys

`uuid references users (id) on delete cascade`, everywhere. They were `text`
with no reference *only* to hold sample ids that had no account; now
referential integrity is the database's job again. Two triggers back it up:

- `team_members_guard_trg` — the owner is never a roster row, and a roster
  can't exceed `teams.size`. The API checks both for the error message, but
  its check is read-then-write, so two accepts arriving together could each
  take the last seat. **The trigger locks the team row (`for update`)** —
  without it, it raced the same way (QA audit H3: 3 of 8 runs overfilled a
  two-seat court; 0 of 8 with the lock). `PATCH /api/teams` separately
  refuses shrinking `size` below the roster.
- `threads_prune_trg` — above.

`db/schema.sql` is applied one statement at a time, and the splitter in
`db/migrate.ts` now understands `$tag$` bodies. Adding a function or trigger
without that would silently split the body on its semicolons.

## Report and block

The App Store requires both for an app where strangers message each other
(guideline 1.2), and TeamUp needs them regardless.

- **A block is one row, a two-way wall** (`api/_lib/blocks.ts`). Neither side
  finds, swipes on, invites, asks, messages or group-adds the other; their
  1:1 disappears for both; pending invites/requests between them are deleted
  in the block's transaction. Swipes are hidden, not deleted, so unblocking
  restores things as they were.
- **Filtered once, in `loadTeamState` and `GET /api/users`**, not per screen.
  A screen that forgot would show the person again.
- **Shared teams and groups are left alone.** Leaving is the way out of
  those. The person stays drawable (sent with `openToJoin: false`, which every
  discovery screen already filters on) and their group messages are hidden
  from the blocker only.
- **The blocked side is never told.** `state.blocked` lists only YOUR blocks;
  refusals say "This person isn't available."
- **Reports** live in `reports` with the chat they came from copied in as
  evidence. Both user columns are `set null`, not cascade: a report outlives
  the account it's about, so **test scripts delete their own reports**. Read
  them with `npm run reports`; set `REPORTS_TO` on Vercel to be emailed each
  one. Apple expects reports to be acted on promptly; there is no admin
  screen on purpose (it would be a 13th function and one more thing to secure).
- `ReportSheet` opens over other sheets, so it captures Escape and stops the
  backdrop click bubbling. A report that blocks holds its state change until
  the sheet closes: applying it at once removed the chat the sheet was open
  over, and the "Report sent" confirmation with it.

### The content filter (`src/logic/content-filter.ts`)

Apple's guideline 1.2 asks for a filter alongside report and block. Two
tiers: **chat** refuses slurs and "kill yourself" only (students swear, and a
DM filter that blocks "fuck" teaches misspelling); **public** (names, bios,
skills, team and group names) refuses strong profanity too.

- **Per word, not per substring.** Scunthorpe, cocktail, assassin, Pornchai,
  "pros and cons", Niger all pass, and `npm run check` (check-filter.ts)
  asserts every one. Only terms that occur in no ordinary word are matched
  anywhere (`anywhere: true`), which is what catches compounds.
- **Each letter may repeat, but a doubled letter must stay doubled.** That's
  what keeps "coon" off "con" and the slur off "Niger".
- **No regex lookbehind.** The module runs on the phone too, and lookbehind is
  a syntax error on iOS before 16.4: the whole app would fail to load.
- **The server walks every string in a body** (`api/_lib/filter.ts`), so a new
  free-text field is covered without being listed. Photos are skipped: 100k
  characters of base64 spell short words by chance.
- The client checks first and says so in place (composer, team name, group
  name), because team creation is fire-and-forget: a server refusal would
  make the court silently not exist.

### Policies, and deleting an account

`public/legal/` holds the privacy policy, terms and support pages: plain HTML,
one copy each. The same file is the App Store's privacy URL
(`/legal/privacy.html`), the link under the sign-in button, and the in-app
`LegalSheet` (an iframe, because in the iOS app a link would navigate the web
view away with no way back; `?theme=` carries the app's own dark mode in).

- **`npm run check` fails when the policy goes stale**: `check-legal.ts` maps
  every table in `db/schema.sql` to the sentence in the policy that discloses
  it. Add a table and it fails until someone decides what the policy says.
  It also fails while the contact address is the `CONTACT_EMAIL_NOT_SET`
  placeholder, so the pages can't ship without one.
- **The terms are agreed at sign-in** and say zero tolerance for abuse: App
  Review asks that of apps where strangers message each other.
- **Account deletion is `DELETE /api/profile`** (App Store 5.1.1(v)). Typed
  confirmation, plus a current authenticator code when one is enrolled.
  Cascades erase the data; the API logs a disband/leave notice for every team
  the account ran or sat on first, so nobody's team vanishes unexplained. A
  `left` notice there has NO `subjectId`, because subject_id cascades and would
  delete the notice along with the account. Reports are kept (`set null`).

## Dark mode is one scoped layer

`src/theme-court.css` is MyCourt's arena look applied to the whole app, and
every rule in it is under `html[data-theme='dark']`. The scrolling LED ticker is MyCourt's only (it's part of
CourtRing); dark mode deliberately doesn't repeat it in the top bar. Light mode is index.css
untouched. `src/theme.ts` sets the attribute before the first render.
**Light is the default** regardless of the device's setting; dark is opt-in
from Settings or the last step of profile setup, stored as `teamup.theme` in
localStorage — per device, like the profile nudge.

Anything that hard-codes a light colour (`#fff` grounds, navy text) needs a
dark override there, or it shows up as white-on-white. Dark mode also sets
labels in capitals, which is why `check:ui` reads labels with `textContent`
(`innerText` applies `text-transform`).

**Switches must take the tap on the whole track.** The checkbox inside
`.switch` had shrunk to a 12×12 corner under the knob, so every switch in
Settings ignored taps while tests that called `.check()` on the input still
passed. `check:ui` now taps the Dark mode switch by coordinates.

## Looking at it: `check:visual`

Every other check reads rows or DOM text, and none of them would see a card
off the side of the phone, a label cut in half, or navy on navy.
`check:visual` seeds a believable group around one viewer, walks every screen
on an iPhone 14 Pro and an iPhone SE in both themes, saves a screenshot at
each scroll stop to `test-results/visual/` (look at them), and audits what is
actually on screen. It fails on sideways scroll, anything past the edge, text
clipped without an ellipsis or partly covered by another element, text under
3:1, broken images and page errors. It warns on text under 4.5:1 and on
controls under 24×24.

What it has caught, all invisible to the other checks:

- `grid-template-columns: repeat(2, 1fr)`: a `1fr` track never shrinks below
  its longest word, so one long name pushed Find's grid off a phone. Use
  `minmax(0, 1fr)`.
- `.thread-badge` inherited `.badge`'s `position: absolute`, so every chat
  row's unread count stacked in the screen's top-right corner.
- the court's nameplates overlapping each other on a 320pt phone.
- vacant seats showing the template's code (ANA) over a renamed role (SOUND).
- `--tertiary` text at 2.4:1, and green avatar tiles under white initials.

It hit-tests before judging, so a sheet's backdrop doesn't count the page
behind it. Things that scroll sideways on purpose (event rails, the LED
ticker) are left alone. Accounts are made in the database, as in check:crowd.

## Testing on a phone

```bash
npm run phone                      # phone-sized WebKit window
npm run phone -- "iPhone SE"       # small screen — breaks layouts first
npm run phone -- --as me@uci.edu   # open it already signed in
npm run dev:lan                    # serve on the LAN for a real device
npm run ios                        # the real iOS Simulator (needs Xcode)
npm run ios:release                # TestFlight/App Store build against production
npm run ios:assets                 # redraw the app icon + launch screen from the mark
```

`--as` mints a session row and seeds the bearer token the Capacitor build
already reads from localStorage, so the window opens past the gate. It needs
`DATABASE_URL` — which is the whole argument for it, the same one check-api.ts
makes: a local script with database access is taking a door an attacker has no
key to. It adds nothing to the API and skips no check the API makes. Reach for
it when email delivery isn't configured and the gate is a dead end.

The default URL is **127.0.0.1**, not `localhost`. On macOS `localhost`
resolves to `::1` first, so any other project holding port 3000 on IPv6
answers instead — which renders somebody else's app inside what looks like
your TeamUp window. `vercel dev` listens on IPv4.

`npm run ios` is the real thing — the Capacitor native shell, the iOS WebKit
build, real safe-area insets, the real keyboard, iOS scroll physics. It
preflights Xcode and prints what's missing instead of failing in xcodebuild.

It builds with `VITE_API_BASE` set, which the native app NEEDS: it serves its
own files from `capacitor://localhost`, so a relative `/api/...` call resolves
against the bundle and 404s. The simulator shares the Mac's network stack, so
`http://localhost:3000` reaches the dev server, and that origin is already in
the API's CORS allowlist.

`npm run phone` is **not an emulator or a simulator** — it is real WebKit
running natively on macOS in an iPhone-sized window with synthesized touch.
Real engine, simulated device. The ladder:

```
real iPhone  >  iOS Simulator (needs Xcode)  >  npm run phone  >  Chrome DevTools
```

Good for: layout at real dimensions, tap targets, touch-vs-hover branches, and
JS errors in a Safari-family engine. Page errors print to the terminal, which
is how the render loop below was confirmed fixed and how the one-card pool bug
was found.

Lies about: safe-area insets (`env(safe-area-inset-*)` is 0), scroll physics,
the collapsing Safari address bar and its `100vh` consequences, keyboard
behaviour, native form controls, and iOS-WebKit-specific bugs. Judge none of
those here — use a real phone via `npm run dev:lan`, or the Simulator.

Playwright also makes it possible to drive the app for real: sign in, click
through, and assert the page is still responsive. Prefer that over "it
typechecks" for anything interaction-shaped.

### What only the Simulator caught (first run on iOS 27)

None of these show in a browser, `npm run phone` or `check:visual`, because
`env(safe-area-inset-*)` is 0 there and the keyboard isn't real:

- **The app wouldn't launch at all.** iOS 27 requires the UIScene life cycle
  and Capacitor's template predates it: "UIScene life cycle is required".
  `SceneDelegate.swift` + `UIApplicationSceneManifest` in Info.plist fix it.
- **The keyboard covered the chat composer.** `@capacitor/keyboard` with
  `resize: 'native'` shrinks the web view above the keyboard, so every
  `100dvh` layout fits without per-screen fixes.
- **Anything at the very top sat under the status bar**, and iOS keeps that
  strip for its own gestures, so a button there can't be tapped: the tour's
  Skip, the top bar, every sheet's close button. `.tour`, `.topbar` and
  `.setup-backdrop` pad by `env(safe-area-inset-top)`.
- A white flash at launch: `backgroundColor` in capacitor.config.ts.

Anything new pinned to the top or bottom edge needs the matching
`env(safe-area-inset-*)`, and needs looking at in the Simulator.

## There is no sample cohort — and two accounts is the test

14 seeded students used to top the pool up (`mergePool`, `isSample`, a visible
SAMPLE chip) so a thin real campus didn't look dead. They're gone, with the
sample teams, the seeded swipes, the canned chat replies and the timer that
answered handshakes on the other side's behalf.

They were not free. Every write path carried an "is this a fixture?" branch,
the user-id columns had to stay `text` with no foreign key to hold ids that
weren't accounts, and the server was only ever half-authoritative. Worse, they
**hid three bugs that only appear with two real people**, all of which looked
fine for as long as the other side of every conversation was fiction:

| Bug | Why the samples hid it |
| --- | --- |
| A match thread's id was `m_<the other person's id>` — not symmetric, so each side wrote into a thread the other never read | the only replies were canned strings the client injected locally, into its own id |
| `GET /api/state` returned **every message in the database** to anyone signed in, and `POST ?kind=message` accepted any thread id | all threads were with samples, so there was nothing real to leak |
| The group-chat picker listed every account on campus under "added by your invitation only" | nobody to add but samples |

So: **anything touching the API gets `npm run check:api`**, which uses four
real accounts and a real server. `npm run check` still covers the pure rules
and needs nothing running, but it cannot see any of the above.

An empty pool is now a real state with its own copy, in Find and on Home. It
is NOT the same as "no results for these filters", and it must never be shown
as one — "nobody is here" and "we can't reach the server" are different things
to tell a student, which is also why `backend: 'unavailable'` is a dead-end
screen rather than an empty app.

## Live updates are polling

There's no push channel (Neon's http driver can't `LISTEN`; a realtime
service is another vendor), so the store re-fetches `GET /api/state`: every
4s while a chat is open (`setLiveFast`), every 30s otherwise, at once on
returning to the tab or coming back online, never while hidden. People are
re-fetched once a minute and **merged**, not replaced, so a class scope's
extra people (`?class=`) survive it.

A poll answer is dropped if any write started after it was asked for
(`writes.seq` / `writes.inFlight` in `persist`): landing late, it would undo
an optimistic change on screen. `syncState` keeps your own unsent messages
(`status: 'sending' | 'failed'`), which aren't server rows yet. Messages are
named by the client (`msg_…`) and inserted `on conflict do nothing`, so a
retry after a lost response can't post twice.

## Push notifications (iOS)

Polling only works while the app is open; iOS suspends it in the background,
so without push an invite or message sat unseen. `api/_lib/push.ts` talks to
APNs directly (HTTP/2 + an ES256 token, both Node built-ins, no SDK).

- **Off until configured.** `APNS_KEY` (the .p8), `APNS_KEY_ID`,
  `APNS_TEAM_ID` on Vercel, from Apple Developer → Keys. Without them every
  send is a no-op, logged once. A push never fails the request that caused
  it, and it's awaited with a 4s cap, because a serverless function can be
  frozen the moment it responds.
- **What sends one:** a swipe (to the other side), a match, every chat message
  (not to people across a block), an invite (opens the chat with the card), a
  request, an accept, being added to a group, being removed, a leave, a
  hand-over, a disband. Not: role changes, withdrawn invites, declines.
- **A device belongs to whoever signed in on it last** (`push_tokens` upsert
  moves it) and **signing out deletes it**, so a shared phone never shows one
  student another's chats. `signOut` forgets the device BEFORE ending the
  session, because forgetting needs the session.
- **Sandbox vs production tokens.** Xcode builds get sandbox tokens; TestFlight
  and the App Store, production. The sender tries production, retries
  sandbox on `BadDeviceToken`, and remembers which took it. A 410 deletes it.
- **No banner while the app is open** (`presentationOptions: []` in
  capacitor.config.ts): it's already showing the message.
- `npm run check:push` runs a fake APNs (two local HTTP/2 servers), verifies
  the JWT signature, every answer Apple can give, and calls the real API
  handlers in-process to check who gets buzzed for what. `APNS_HOST_*` exist
  only for that.
- The iOS side: `App.entitlements` (aps-environment) and the two token
  forwarders in `AppDelegate.swift`. Real devices also need the Push
  Notifications capability on the App ID in the developer account.

## The render-loop trap (this froze the app once)

Callbacks exposed by the store must have **stable identities** if any component
puts them in a `useEffect` dependency array. Defining one inside the `api`
`useMemo` (which depends on `state`) gives it a new identity on every state
change, and this happens:

```
effect → dispatch → new state → new api object → new callback identity
→ effect → dispatch → …
```

Chat's mark-as-read effect did exactly this. Because it wrote
`readAt[id] = Date.now()`, the state object always differed, so nothing broke
the cycle — the tab froze whenever a thread was open.

**Pure-dispatch callbacks go in their own `useCallback(…, [])`** above the api
memo (`markThreadRead`, `markMatchSeen`, `setScope`, `toggleSaved`,
`setActiveTeam`, `dismissProfilePrompt`, `openCourtFlow`, `closeCourtFlow`).
Derived arrays (`matches`, `interestedInYou`, `deprioritized`, `activeSpots`)
are memoised on the state slice they read, not rebuilt per render — otherwise
anything keyed on their identity re-runs constantly.

## The Hobby plan allows 12 Serverless Functions

Hard limit, per deployment, and the build fails outright when you exceed it —
after everything else has already succeeded. `api/` currently sits at exactly
12, so **adding a route means merging two others**, not adding a file.

That is why several functions carry more than one job: `auth.ts` is
signin/session/signout by method, `teams.ts` takes `?id=` instead of a
`[id].ts` route, `members.ts` takes `teamId` in the body, and `activity.ts`
handles interests, bookmarks, messages **and group chats** behind `?kind=`. A
dynamic path segment costs a whole function for no benefit here.

Group chats landed inside `activity.ts` for exactly this reason — they needed
create/add/leave, which as routes would have been three functions over the
cap. Helpers under `api/_lib/` are free; only files in `api/` itself count.

```bash
find api -name '*.ts' -not -path '*/_lib/*' | wc -l   # must stay <= 12
```

## Vercel compiles `api/` with its OWN tsconfig

It uses **nodenext**, with no `allowImportingTsExtensions`, and it does not
read `tsconfig.api.json`. So relative imports in `api/` need explicit `.js`
specifiers — which TypeScript maps to the `.ts` file.

Diverging from that means the build passes locally and fails on deploy. It has
already happened twice: `TS5097` for `.ts` extensions, then `TS2835` for none
at all. `tsconfig.api.json` is deliberately set to nodenext to mirror Vercel
and catch this locally; keep it in step.

Also: Vercel's `lib` is older than the one declared there, so
`Array.prototype.at` compiled fine locally and broke the deploy. Avoid newer
built-ins in `api/`.

## Conventions

- **`main` is protected.** Push a branch, open a PR. Zero approvals required,
  so you can merge your own immediately — the rule exists to stop accidents.
- `npm run build` and `npm run lint` before pushing. Build typechecks `api/`
  and `db/` too, not just `src/`.
- `npm run check` always; `npm run check:api` whenever `api/` changed (needs
  `npm run dev:api` running); `npm run db:check` whenever `db/schema.sql` did.
- **Never commit `.env.local`, `.env.vercel`, or `.vercel/`.** `.env.example` IS
  committed (there's a `!.env.example` negation; the `.env*` rule was
  swallowing it).
- Minimal dependencies. No framework or abstraction that wasn't asked for.
- Match the surrounding comment density. Comments here explain *why*, not what
  — particularly where a choice looks wrong and isn't.
- Tests are plain `tsx` scripts under `scripts/`, no test framework.
