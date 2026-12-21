# TeamUp

**Find teammates at UC Irvine for class projects, hackathons and club projects, matched by what each person is good at.**

iPhone app (pending App Store approval) and web app at **[teamup.college](https://teamup.college)** · 100 pre-launch signups · launching winter quarter 2027

<p>
  <img src="app-store/screenshots/1-find.png" width="180" alt="Find teammates ranked by skill fit">
  <img src="app-store/screenshots/2-profile.png" width="180" alt="Student profile">
  <img src="app-store/screenshots/3-court.png" width="180" alt="MyCourt: drag people onto your team">
  <img src="app-store/screenshots/4-chat.png" width="180" alt="Team chat">
  <img src="app-store/screenshots/5-home.png" width="180" alt="Home feed">
</p>

## What it does

Group projects usually form around whoever sits nearby, so teams end up as five copies of the same person. TeamUp ranks classmates by how well their skills complement yours, so a team can actually cover design, code and presentation.

- **Find:** a ranked grid of students, scored by skill fit for the project you're building.
- **MyCourt:** drag people onto a basketball-court view of your team, with spots sized to the project. A match happens when it's mutual.
- **Chat:** iMessage-style team chats, with push notifications on iPhone.
- **Campus feed:** events, clubs, opportunities and the UCI course catalog, so teams can form around a specific class or hackathon.

## How it's built

| Layer | Stack |
| --- | --- |
| Frontend | React + TypeScript, built with Vite |
| Backend | Vercel Functions (TypeScript on Node.js) in [`api/`](api) |
| Database | Neon Postgres ([schema](db/schema.sql)) |
| iPhone app | Capacitor: the same React app in a native iOS shell |
| Email | Resend, for sign-in codes |
| Push notifications | Apple Push Notification service (APNs), called directly with no SDK |
| Tests | `tsx` check scripts, plus Playwright for browser checks |

### Engineering highlights

- **Passwordless sign-in with optional 2FA.** Students sign in with a 6-digit code sent to their @uci.edu email. Codes are generated server-side from a CSPRNG, stored only as hashes, expire after 10 minutes, and allow 5 attempts. Accounts can add an authenticator app (TOTP) as a second factor. Responses are identical whether or not an account exists, so the endpoint can't be used to find out who's on TeamUp.
- **Rate limiting backed by Postgres.** Serverless functions scale out, so in-memory counters don't actually limit anything. Limits are kept per email and per IP in the database instead.
- **Sessions:** 256-bit random tokens stored only as hashes. Secure, HttpOnly cookies on the web; bearer tokens in the iOS app.
- **Twelve-function budget.** Vercel's Hobby plan caps a deployment at 12 serverless functions, so related routes share one function. For example, all of sign-in is [`api/auth.ts`](api/auth.ts).
- **APNs without an SDK:** push notifications are sent straight to Apple's HTTP/2 API with signed JWTs ([`api/_lib/push.ts`](api/_lib/push.ts)).
- **Testing:** `npm run check` covers ranking, team logic, content filtering and legal pages. Separate scripts cover the API, the UI (Playwright), push notifications, invariants and load.

## Run it locally

```bash
npm install
npm run check      # core logic tests; no server or database needed
npm run dev:api    # app + API on :3000; needs your own Neon branch (see .env.example)
```

There is no sample data: every profile, team and message comes from Postgres, so the app needs the API running. Setup, the iOS build and the reasons behind the code are in [CLAUDE.md](CLAUDE.md) and [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

---

Built by [Caiden Katz](https://www.linkedin.com/in/caiden-katz), Software Engineering at UC Irvine. TeamUp is a student project and is not affiliated with UC Irvine.
