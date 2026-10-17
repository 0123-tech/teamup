# TeamUp — working notes for agents

A UCI app that matches students into project teams. React + Vite SPA, Vercel
Functions for the API, Neon Postgres, Capacitor for iOS.

**Read `docs/team-model.md` before changing anything about teams, matching, or
the Find grid.** It is the agreed v2 model and the code is mid-migration
toward it.

```bash
npm run dev        # UI only — Vite does not serve /api, falls back to seed data
npm run dev:api    # app + API together on :3000 (needs .env.local)
npm run build      # tsc -b (typechecks src, api AND db) + vite build
npm run lint
npm run check      # ranking behaviour checks — run after touching matching.ts
```

---

## Things that will bite you

These are all deliberate. Each one looks like a bug or an oversight and isn't.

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

### `seedMe` must stay blank — never give it a major

`src/data/seed.ts` seeds the signed-in user with **no major, no year, no
skills, no classes**. This is load-bearing. It used to seed an Informatics
profile, which meant anyone who skipped profile setup silently inherited a
computer-science home feed they never asked for.

Every consumer already handles "no cluster" as "show all of campus" — Home's
zones, Opportunities, the matcher. A blank profile is a **supported state**,
not a broken one. If you add personalization, it needs a no-cluster branch.

### Email verification is off on purpose, not broken

There is no code step at sign-in and `/api/auth/signin` takes the `@uci.edu`
address on trust. Do **not** "fix" this by generating a code in the browser and
checking it in the browser — that verifies nothing, which is exactly why the
old version was removed. The seam for doing it properly is documented at the
top of `api/auth/signin.ts`.

Same reason the SMS 2FA factor is gone. TOTP stayed because it genuinely works.

### `vercel dev` ignores `.env.local`

It fetches the Vercel project's **Development** environment variables, and
those win — over `.env.local`, over `--local`, and over an exported shell
variable. All three were tested; all three lost.

So each developer's database is set by Vercel env scoping, not by a file:

| Branch | Used by |
| --- | --- |
| `main` | production only (teamup-delta.vercel.app) |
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
```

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
has 284, `BIO SCI` 267, `PSYCH` 224, `DRAMA` 182, `DANCE` 143. If classes look
missing, you are almost certainly on the **offline sample**: `npm run dev`
doesn't serve `/api`, so course search falls back to a 20-course list. The UI
says so now; it used to fail silently, which read as "this app only knows
about CS".

---

## Ranking (`src/logic/matching.ts`)

Four factors. **It only ORDERS the Find grid** — it never decides, filters, or
hides. That constraint is what lets it stay small; don't add filtering to it.

| Signal | Direction |
| --- | --- |
| skills | **DIFFERENT** — reward what they bring that the viewer lacks |
| commitment | similar |
| style | similar, dropped when either side skipped the quiz |
| activity | tiebreaker |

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
- **Requests are throttled** (3, then a week, then one last try). Throttling
  applies to requests **only** — an owner can always invite someone who has run
  out, or three unlucky declines would permanently block a team from recruiting
  a person it later wants.
- **Dragging on the court reassigns ROLES** among existing members. It cannot
  add or remove anyone.

**All of it persists** to Postgres via `GET /api/state` (one round trip at
boot) plus write-through on every mutation. Two traps:

- **Identity.** The store is in `ME_ID` ('me') space, the server in real user
  ids; `src/api/client.ts` translates at the boundary. Skip it and every
  `ownerId === ME_ID` check silently reports false.
- **Fixtures.** User-id columns are `text` with NO foreign key so swipes,
  bookmarks and roster seats involving sample people (u1..u14) still persist.
  Sample TEAMS (t1..t7) are the exception — `team_members.team_id` references
  `teams(id)` — so anything scoped to one stays local. That is the only reason
  to skip a write.

Rules live in `src/logic/team-rules.ts`, imported by the API too: a
client-side rule is advisory, so one-per-event, throttling, fullness and
who-may-answer are all enforced server-side.

Demo scaffolding (`answerLater`) still fakes the other side of a handshake on
a timer for sample teams, and comes out when there are real people to answer.

## Testing on a phone

```bash
npm run phone                      # phone-sized WebKit window
npm run phone -- "iPhone SE"       # small screen — breaks layouts first
npm run dev:lan                    # serve on the LAN for a real device
npm run ios                        # the real iOS Simulator (needs Xcode)
```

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

## The sample cohort tops up a thin real pool

`seedUsers` all carry `isSample: true` and render a visible **SAMPLE** chip.
`mergePool` in the store puts real students first and fills to `MIN_POOL` with
samples.

This replaced a rule that swapped the pool outright, which meant the moment
ONE real account existed the 14-person cohort vanished — Find showed a single
blank profile and the matcher had nothing to rank. Never remove the chip: a
sample must never be mistakable for a classmate.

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
handles interests, saved and messages behind `?kind=`. A dynamic path segment
costs a whole function for no benefit here.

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
- **Never commit `.env.local`, `.env.vercel`, or `.vercel/`.** `.env.example` IS
  committed (there's a `!.env.example` negation; the `.env*` rule was
  swallowing it).
- Minimal dependencies. No framework or abstraction that wasn't asked for.
- Match the surrounding comment density. Comments here explain *why*, not what
  — particularly where a choice looks wrong and isn't.
- Tests are plain `tsx` scripts under `scripts/`, no test framework.
