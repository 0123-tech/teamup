# TeamUp — UCI team-drafting app (v1, iOS-ready)

A UCI-gated app that matches students into project teams by skill. Browse a
ranked grid → open a profile → **drag the person onto MyCourt** (a 3D arena
court, you on the far side, N spots sized to the project) → match when it's
mutual → chat.

Design language: Apple Human Interface Guidelines — SF Pro system typography,
iOS large titles, translucent blurred tab bar, iMessage-style chat. The court
is a perspective hardwood arena scene (planks, court paint, crowd, spotlights,
landing pads, gold match beams) rendered in CSS 3D + SVG.

Built against the numbered spec docs (`03_master_spec.md`, `04_matching_algorithm.md`,
`05_profile_spec.md`). Tester scope: all data is seeded, state is in-memory.

## Run it (web)

```bash
npm install
npm run dev          # UI only — Vite doesn't serve /api, so seeded data
npm run dev:api      # UI + the real API (vercel dev), needs .env.local
```

Sign in with your name and any `@uci.edu` email. **Email verification is
currently off**: it can't be honest without a server (a client that generates
and checks its own code verifies nothing), so rather than ship a fake one the
app takes the address on trust and says so on the screen and in Settings. The
seam for turning it back on is documented at the top of `api/auth/signin.ts` —
it adds one step, it doesn't change the flow.

## Contributing (fresh clone)

```bash
git clone <this repo> && cd teamup
npm install
npm run dev            # UI only, seeded sample data — no setup needed
```

That's enough for any front-end work. For the backend you need your own
database — **get your own, don't share one**, so nobody's testing clobbers
anyone else's:

```bash
npx neon               # free Postgres, no card (or neon.new)
cp .env.example .env.local     # paste the connection string into DATABASE_URL
npm run db:push                # tables + seeded events
npm run db:courses             # all ~9,300 UCI courses
npm run dev:api                # app + API together on :3000
```

Collaborators do **not** need access to the Vercel project. `vercel env pull`
only works for project members, and the account is on the Hobby plan, which is
single-member — hence the "bring your own database" setup above. Deploys stay
with the project owner.

`main` is protected: push a branch and open a PR. Zero approvals are required,
so you can merge your own immediately — the rule exists to stop accidents, not
to make you wait. Force-pushes and deletion of `main` are blocked.

House rules: `.env.local`, `.env.vercel` and `.vercel/` are gitignored and must
stay that way; run `npm run build` (which typechecks `src`, `api`, and `db`) and
`npm run lint` before pushing.

### Which database am I talking to?

Each developer gets their own Neon **branch** of the one project — a
copy-on-write clone, so it arrives with the full course catalog and events
already in it and costs nothing extra.

| Branch | Used by |
| --- | --- |
| `main` | production only (teamup-delta.vercel.app) |
| `dev-caiden` | Caiden's local `vercel dev` |
| `dev-arnav` | Arnav's local `vercel dev` |

```bash
curl localhost:3000/api/health     # prints the database host it's actually on
```

**`vercel dev` ignores `.env.local` for this.** It fetches the Vercel project's
*Development* environment variables and those win — over `.env.local`, over
`--local`, and over an exported shell variable (all three tested). So the
branch split lives in Vercel's env scoping: `DATABASE_URL` is set separately
for Development (dev branch) and for Production/Preview (`main`). To repoint
your local database you must change the Development variable, not a file:

```bash
npx neonctl branches create --project-id frosty-cake-84198594 --name dev-you --parent main
npx neonctl connection-string dev-you --project-id frosty-cake-84198594 --pooled
vercel env rm DATABASE_URL development --yes
vercel env add DATABASE_URL development      # paste the pooled string
```

`npm run env:pull` writes `.env.vercel`, **not** `.env.local`, so pulling can't
silently drag your local setup back onto production.

Migrations (`db:push`, `db:courses`) use `DATABASE_URL_UNPOOLED` — Neon's
pooler runs in transaction mode and drops the session state schema work needs.
Both scripts print the host they are about to write to.

## Testing on a phone

```bash
npm run phone                    # real WebKit at iPhone 15 Pro size
npm run phone -- "iPhone SE"     # the smallest screen worth supporting
npm run dev:lan                  # serve on the LAN, then open it on a real phone
```

`npm run phone` is **not an emulator**. It is real WebKit running natively on
macOS in an iPhone-sized window with synthesized touch events — real engine,
simulated device. One rung above Chrome DevTools (Safari-family engine, touch
instead of mouse), well below a real device:

```
real iPhone  >  iOS Simulator (needs Xcode)  >  npm run phone  >  Chrome DevTools
```

Use it for layout at real dimensions, tap targets, touch-vs-hover branches and
JS errors; page errors print to the terminal. Do **not** judge safe-area
insets, scroll physics, `100vh` behaviour under the collapsing address bar,
the keyboard, or native form controls from it — those need a real phone over
the LAN, or the Simulator.

## Run it on iOS

The project ships with a Capacitor iOS app in `ios/`. It needs **Xcode**
(free, Mac App Store) — the CLI tools alone can't build iOS apps.

```bash
npm run build          # build the web bundle
npx cap sync ios       # copy it into the iOS project
npx cap open ios       # opens Xcode → pick a simulator or device → Run
```

Until Xcode is installed, you can also install it like an app from Safari on
an iPhone (visit the deployed URL → Share → **Add to Home Screen**) — it runs
full-screen with the app icon, via the bundled web manifest.

## Demo script

1. **Home** → tap **ZotHacks** (or a class chip) to scope the Find grid.
2. **Find** → cards are ranked best-fit-first with an est. % and a "why" line.
   ★ marks people who already drafted you; the **★ Wants you** filter shows only them.
3. Tap **Maya Chen** → **Open MyCourt** → your arena court appears with Maya
   staged on the sideline. Drag her onto the floor (the next open pad lights
   up), drop her on the bench zone for a soft yes, or Close out. Buttons and
   Enter-key work as tap/keyboard fallbacks. She already drafted you, so the
   mutual-match celebration fires → **Open chat** → tap an icebreaker and she
   replies.
4. Draft **Ethan Park** — he drafts you back ~6 seconds later (demo of the
   delayed mutual match).
5. **MyCourt** → the stylized court: you at center, matched players get a gold
   ring + connecting line, pending players show "waiting". Bench = soft yes,
   still matchable at lower strength. **+ New project** creates a court from a
   template with its own team size (2–6) and needed roles.

## Where things live

| Concern | File |
| --- | --- |
| **Agent / contributor working notes (read first)** | `CLAUDE.md` |
| **Agreed v2 team & matching model** | `docs/team-model.md` |
| Ranking behaviour checks (`npm run check`) | `scripts/check-ranking.ts` |
| Scoring weights + sub-scores + "why" lines | `src/logic/matching.ts` (`WEIGHTS` — tune here) |
| API routes + session/db helpers | `api/` (`api/_lib/` is shared) |
| Client ↔ backend seam, graceful fallback | `src/api/client.ts` |
| Profile completeness / resume card | `src/logic/profile.ts` |
| Onboarding + profile editor (skills/evidence, quiz, class catalog) | `src/components/ProfileSetup.tsx` |
| Seed data (candidates, events, templates) | `src/data/seed.ts` |
| State + match derivation (mutual, pairwise) | `src/state/store.tsx` |
| Drag-to-draft interaction | `src/components/ProfileSheet.tsx` |
| Court rendering (N spots from `teamSize`) | `src/components/CourtRing.tsx` |

## Backend

The API is Vercel Functions in `api/`, one file per route, against Neon
Postgres. No framework: `route()` in `api/_lib/http.ts` handles method
dispatch, CORS (the Capacitor build is cross-origin) and error translation,
and that's the whole of it.

| Route | Does |
| --- | --- |
| `GET /api/health` | Is there a database? The client probes this once at boot. |
| `POST /api/auth/signin` | Sign in **or** sign up — same call. Creates a blank profile. |
| `GET/DELETE /api/auth/session` | Who am I / sign out (revokes the row, not just the cookie). |
| `GET/PATCH /api/profile` | My profile. PATCH is partial; absent keys aren't touched. |
| `GET /api/users` | The candidate pool, filtered by consent (open-to-join, per-class visibility). |
| `GET /api/events` | The campus event catalog, edge-cached. |
| `GET /api/news` | UCI News RSS proxy (unchanged). |

**Setup**

```bash
npx vercel integration add neon --no-claim   # provision, injects DATABASE_URL
npm run env:pull                             # → .env.local (gitignored)
npm run db:push                              # applies db/schema.sql + seeds events
npm run dev:api                              # app + API together on :3000
```

Provisioned as the Neon store **neon-aureolin-paddle**, connected to the
`teamup` project. `npm run dev` alone serves the UI only — Vite doesn't route
`/api`, so the app falls back to seed data and says so in Settings.

**Sessions.** Opaque 32-byte bearer tokens, stored only as a sha-256 hash, in
a `sessions` table rather than as signed stateless blobs — specifically so
sign-out can actually revoke. Sent two ways on purpose: an httpOnly cookie for
the web build, and the raw token in the sign-in response for the Capacitor
build, whose webview origin makes cookies unreliable.

**Graceful degradation.** `src/api/client.ts` is the single seam. If `/api`
isn't served (plain `npm run dev`) or has no database, the boot probe answers
`seeded`, the store keeps its in-memory sample data, and Settings says so in
plain language instead of pretending writes are saved.

**Ranking stays on the client** for now. `matching.ts` is the part most likely
to change week to week, and keeping it there means tuning `WEIGHTS` doesn't
need a deploy. It moves server-side when the pool outgrows one response — at
which point the same module gets imported, not rewritten.

**Not yet in the database:** courts, spots, invites, join requests, chat and
groups still live in the client store. Their table shapes are sketched at the
bottom of `db/schema.sql` so the model is settled before anything is written
against it. Note that the mutual-accept rule should land as a database
trigger, not just app logic.

**Sign-in is throttled** (`api/_lib/ratelimit.ts`): 10 attempts per email and
30 per IP in a 10-minute window, counted in Postgres rather than process memory
— functions scale out, so an in-memory counter is not a limit. The per-IP
number is the looser one because a dorm shares an address. This matters more
than usual while verification is off: the endpoint creates accounts on request.

**Schema migrations:** `create table if not exists` only ever CREATES — it will
not add a column to a table that already exists, so editing a create block does
nothing on a database that predates the change. Columns added after a table has
shipped go in the explicit migrations section at the bottom of `db/schema.sql`,
along with any index that depends on them (ordering matters — an index on a new
column must run after the alter that adds it).

**Known gap:** profile photo uploads are `blob:` URLs, which are session-local
by nature. The client deliberately strips them before saving (a dead link in
the database is worse than none); real uploads need Vercel Blob.

## No default major

Skipping profile setup leaves the profile genuinely blank — no major, no year,
no skills, no classes. This is load-bearing, not an oversight: the app used to
seed an Informatics profile, which meant anyone who skipped setup got a
computer-science Home feed they never asked for.

Every consumer already treats "no cluster" as "show me all of campus": Home's
zone one falls back to all-campus events, Opportunities says "around campus",
and the matcher's shared-field factor scores 0 rather than guessing. The skills
step offers an **area browser** instead of defaulting to a cluster. Home
carries a dismissible resume card (`profileStatus()` in `src/logic/profile.ts`)
that reopens setup at the first unfinished step.

**Don't reintroduce a default here.** `seedMe` in `src/data/seed.ts` must stay
empty, and any new personalization needs a no-cluster branch.

## Deliberate v1 boundaries (per spec)

No real-time chat or push, no live event feeds, no peer ratings, only your own
court is shown. Accounts, sessions, profiles and events are now real (see
**Backend**); team state is not yet. Classes are opt-in ("open to team
up in this class") and scoring never uses demographic attributes. The data
layer is isolated in `store.tsx` so a real backend can slot in later.

## Accessibility

Keyboard drafting (Enter on the drag handle or the Draft button), Escape closes
sheets, `prefers-reduced-motion` disables the fly/confetti animations, legible
at 390px with a bottom tab bar.


## Clubs, settings, and group chats

Profiles can list self-reported UCI clubs/orgs (searchable sample list plus
free-text "other"; opt-in by adding, never claimed as verified) — shown on
profiles and filterable in Find. The Settings hub (avatar button) edits
everything collected at signup: name, photo, year, major, bio, skills,
classes, clubs, commitment, year-matching, open-to-join, and account
security. Chat supports user-created GROUP chats (name, generated tile
image, invited members, add-people, leave) alongside 1:1 teammate threads —
groups are invitation-only and never auto-generated from club fields. The
court creator also picks their OWN position label, which shows under their
position code on MyCourt.

## Team formation model

A project/court has ONE owner who creates it (name, type, size, roles).
Nobody builds a duplicate court to join. Joining is a MUTUAL ACCEPT:
the owner invites a candidate (their spot shows pending — dimmed, "invited ·
waiting" — until they accept), or a candidate requests to join and the owner
accepts from the MyCourt requests banner (confirmed immediately, since both
sides have now agreed). Nobody is ever auto-added. Confirmed spots are gold
with the beam; a "match" in the app is a confirmed teammate. Each spot
carries the roleLabel the creator chose — position codes (PG/SG/SF/PF/C or
the domain set) stay, and the subtitle under each code is the real needed
role. Data model: `Court { ownerId, spots: [{ roleLabel, occupantId,
status: open|pending|confirmed }], bench }` plus `TeamInvite { direction:
invite|request, status }` in the store layer. MyCourt lists courts you own
and courts you've joined (the tester seeds no joined courts, but the
switcher supports them). Candidate accepts are simulated with short delays
in the tester; a declining candidate simply never confirms.

## Court creation

There is no preset court. The first court (and every additional project) is
built through a scroll-driven arena flow (`CourtCreation.tsx`): full-bleed
navy beats with hard cuts, a hardwood oval rising from the bottom of the
viewport, stands and cheering fans as stacked flat layers, and display text
as signage over the scene (structure borrowed from the Karl reference;
palette and type are TeamUp's own). Beats set the project name, type/event
(prefilled when entered from an event page), team size (spots land on the
court live), needed roles (from the project domain plus the user's field),
and optional deadline/one-liner. Entry points: MyCourt's "Build your court" /
"+ New project", any event's "Find a team for this" without a court, and the
save-heart or profile actions before a court exists. Beats are scroll-snap
sections with Back/Next buttons, so keyboard and reduced-motion users get a
stepped path with the same choices; close is always available.

## Reference design systems (round 8)

Three curated references, one brand thread (gold #f3b61f accent, shared
motion tokens, Bricolage display + DM Sans text everywhere):
- **Home = Awesomic editorial zinc**: #f4f4f5 canvas, white cards with 1px
  #ececee hairlines instead of shadows, 36px card radius, 56-64px weight-600
  display headline, stats row, #09090b dark CTAs, gold badges only, and the
  bulletin as a UCI-navy (#10243e) feature block.
- **Find = Airbnb white gallery**: #f7f7f7 canvas, flat borderless cards,
  1:1 photos at 12px radius, white "Guest favorite"-style fit-% pill
  top-left, a save-heart top-right (fills gold; saving = add to bench, and
  benched people stay in the grid), floating capsule filter bar.
- **Onboarding = Dala void**: a 4-step first-run tutorial on pure #000000 —
  oversized weight-400 headlines with -0.04em tracking, weight-300 18px
  body, gold uppercase labels, one cobalt pill per screen, and a particle
  canvas that assembles TeamUp objects per step (basketball → half court →
  mutual-match beam → chat bubble), morphing between steps and static under
  reduced motion.

## Home feed

Home is a designed feed with distinct zones. Zone one leads with a hero
treatment for the most relevant event (full-bleed image, category color
pill, display type) and a horizontally scrolling rail for secondary events,
followed by a gold class strip. The Opportunities section comes next, then
the ink "Campus bulletin" block, then discovery. Sections reveal on scroll
(instant under reduced motion), event types are color-coded from the system
palette (cobalt/brass/coral/teal/steel), and status pills use solid fills
over photography for AA contrast.

## Opportunities

A tailored feed of perks, club recruiting, workshops, competitions, and info
sessions. Each `Opportunity` (types.ts) has a title, type, org, description,
value tag, date, tailoring `clusters`, optional real URL, and a CTA. Items
matching the user's field rank first, then all-campus items. Claimable perks
get a distinct brass card treatment; claiming deep-links to the real
signup where one exists and shows a next-step note. IMPORTANT: this content
is SEED-POPULATED — there is no single feed to fetch. Real perks fulfill
through each vendor's own student verification and club promos live in
Discord/Instagram, so real listings need a curation/admin tool or direct
club/vendor partnerships. See `OPPORTUNITIES` in seed.ts.

Home is three zones: (1) events for the user's major and classes, most
relevant first, with the class chips including their own classes; (2) an
"Around UCI" news block — LIVE headlines in production via the /api/news
Vercel function that proxies the UCI News RSS server-side (the browser can't
fetch news.uci.edu directly because of CORS; local dev shows clearly labeled
sample headlines); (3) a discovery zone with people to meet (ranked by the
real algorithm), events outside the user's field, and suggested skills.

## Majors

Majors are canonical: sign-up uses a typeahead over `MAJORS` in
`src/data/domains.ts` (real UCI majors plus an "Other" escape hatch), and the
user stores a stable `majorId` — never a raw string. Everything downstream
keys off it: the skills step shows the major's cluster by default with an
"Add any skill" search over the full catalog, Home ranks events by field,
and matching gives a shared-field context boost ("In your corner of campus").

## Events

Each Home event opens a detail sheet: description, time, location (maps
link), deadline, cost, team rules, what to bring, prizes, and organizer
contact. "Register" deep-links to the event's own registration page
(`registrationUrl` in seed data — Eventbrite/Devpost/Google Form/UCI portal);
real in-app registration would require each provider's API, so we link out.
Events without a URL show "Registration opens soon" plus the organizer email.
Events tagged with skill-cluster `domains` float to the top of Home for
matching majors, labeled "For your major."

## Verification: real vs. future

Real today: nothing is mocked. Accounts and sessions are real, and self-serve
2FA in Account & security is working RFC-6238 TOTP (scan-free manual key,
verifies against real authenticator apps).

Off for now: the @uci.edu email code. Settings says "Not verified" rather than
showing a check it hasn't earned. The old SMS factor was removed outright — it
generated and checked its own code in the browser, which verifies nothing.

Explicitly future: UCI SSO / Duo enrollment verification. That runs through
UCI OIT (SAML/Shibboleth or OAuth) and requires an official university
partnership. The sign-in screen and security sheet show a clearly disabled
"Verify with UCI login" row; we do not mock a Duo screen.

## Campus-wide domains

Skills live in `src/data/domains.ts` as nine clusters (engineering & code,
business & finance, design & arts, science & research, writing & comms,
people & policy, health & education, events & ops, startup & product).
Project types cover class projects, hackathons, case comps, research teams,
startups, film crews, productions, club teams, service projects, and study
groups. Each type defines its own court position labels (a film crew drafts
DP/Editor/Sound/Producer, a case team drafts Analyst/Finance/Strategy), team
size, and suggested roles. Onboarding leads with the skill cluster matching
your major (longest-keyword match, so "Construction Management" hits
construction, not business); unmapped majors get a broad general order,
never the CS set. Evidence prompts use per-skill examples from
`EVIDENCE_HINTS`, and ambiguous labels carry one-line tooltips
(`SKILL_INFO`). The working-style quiz is domain-neutral.

## Design system

Palette: warm paper (#F4F1EA), ink navy (#101A38), cobalt action (#274BD8),
brass (#E8B23A on dark, #7A5A10 as text on paper). Type: Bricolage Grotesque
for display, the system stack for text, Oswald only for broadcast numerals on
the court. Ink-tinted elevation (3 levels), 4-base spacing, 10/14/20/28
radii. Motion: 140/280/480ms with spring and out-quart easings; staggered
list entrances, count-up fit scores, an ambient hero drift, and press states
on everything tappable. All motion collapses under reduced-motion.

## Matching factors (current)

`score = roleFit(.30) + level(.17, evidence-calibrated) + mutual(.18) +
context(.12) + availability(.07) + workingStyle(.09) + yearProximity(.03) +
freshness(.04)` — all in one `WEIGHTS` object. Factors a user hasn't opted
into (skipped quiz, year-matching off) are **excluded and the rest
renormalized** — missing data never penalizes.

- **Anti-inflation:** self-rated skills without a one-line evidence note count
  half a level lower. Nothing is "verified" — inflation is just costlier.
- **Working style:** a 5-question either/or quiz (planner↔improviser,
  early↔night, lead↔support, async↔sync, ship-fast↔polish). Similarity wins on
  every axis except lead↔support, where complements score best.
- **Year proximity (fairness guard):** a tiny (.03) soft tiebreaker from class
  year, opt-out per user, excluded when either side opts out, surfaced only as
  "Similar year." Never a filter; no other demographic data is scored.

## Profile photos

Uploads are used as-is. With no upload, users get a generated initials tile
(Google-style), colored deterministically from their name so it is stable on
the grid, profile sheet, court, and chat. Setup offers a few tile colors as
non-face options. There are no stock-face presets.

## Course catalog

The **full UCI catalog — 9,306 courses across 132 departments** — lives in the
`courses` table, imported from [Anteater API](https://anteaterapi.com) (the
community UCI data project formerly published as PeterPortal):

```bash
npm run db:courses     # re-runnable; upserts by course id
```

It is searched over the wire via `GET /api/courses?q=`, not bundled: the whole
catalog is bigger than the app. `COURSE_CATALOG` in `seed.ts` survives only as
the offline fallback for when there's no backend.

**Student shorthand is the whole problem.** The registrar calls it
`I&C SCI 162`; every student types `ics 162`. Rather than maintain an alias
table, the endpoint splits a query into a letters part and a number part and
prefix-matches each against precomputed `dept_key` / `code_key` columns —
`ics` is a prefix of `icsci`, so it resolves, and the same trick covers
`bio 94` → BIO SCI 94 and `pol sci 21a` → POL SCI 21A. Ranking puts an exact
department+number hit above a prefix hit above a substring above a title match,
so `ics 162` doesn't drown in the hundreds of other courses numbered 162.

Courses are never deleted on re-import — someone may have a retired course on
their profile, and dropping it out from under them is worse than a stale row.

One upstream quirk: ~20 courses carry a mangled department label
(`"Professional)"`). Left as-is; they're real courses with a bad label at the
source.

## Self-test findings (this iteration)

Fixed during hardening:
- Sign-in: non-@uci.edu and empty names are rejected on both sides (the client
  check is for speed, the server's is the one that counts); double-submit is
  guarded; server errors surface inline on the gate.
- Course search correctly excludes classes you've already added (surfaced as a
  confusing "no results" for `162` when ICS 162 was pre-added — expected, but
  the empty state now says so).
- Chat unread badge counted "matches with no messages at all", so a thread went
  permanently silent the moment you sent the first message and incoming replies
  never badged. Now tracked per thread against a `readAt` timestamp
  (`deriveUnread` in `store.tsx`), with per-row counts in the chat list.
- Editing a project wiped its event link unless the project was a hackathon:
  the edit form only preserved `eventId` for that one type, so a case-comp or
  research court built from an event page lost it on save. The Event picker is
  now shown for every type, the class picker for class/study, and `submit()`
  only sends keys the form actually owns — an omitted key is left alone, a key
  present as `undefined` clears it. Deadline and one-liner are editable too;
  before this they were collected at creation and then unreachable.
- Bench ranks re-sort live as fit scores change; the promote banner hides
  while dragging or while a node card is open so it never fights the gesture.
- Photo event cards keep WCAG-AA contrast via a three-stop scrim + text shadow,
  and fall back to the neutral card style when an event has no image.

Deferred (known, out of tester scope):
- Email verification is switched off entirely rather than mocked; the seam is
  marked at the top of `api/auth/signin.ts`.
- "Pending draft falls through" flows — candidates can't decline yet, so
  bench-promotion triggers only on open spots (remove/sub-out/resize).
- Team state (courts, invites, chat) still resets on refresh — those tables
  are the next backend pass. Accounts, sessions and profiles now persist.
- Heavier skill corroboration (GitHub/endorsements) stays [later] per spec.
