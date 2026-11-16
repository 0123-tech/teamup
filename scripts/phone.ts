/**
 * Phone-sized WebKit window.  `npm run phone`
 *
 * NOT AN EMULATOR, and not a simulator. It is the real WebKit engine running
 * natively on macOS, in a window sized to an iPhone, with touch events
 * synthesized and a mobile user agent. Real engine, simulated device.
 *
 * Fidelity ladder for this app:
 *   real iPhone  >  iOS Simulator (needs Xcode)  >  this  >  Chrome DevTools
 *
 * You're one rung above DevTools: a Safari-family engine instead of Blink,
 * and touch instead of mouse. That is enough to catch layout problems at real
 * phone dimensions, tap-target sizing, touch-vs-hover code paths, and JS
 * errors that only show up in WebKit.
 *
 *   npm run phone                          iPhone 15 Pro, 127.0.0.1:3000
 *   npm run phone -- "iPhone SE"           a small screen, which breaks layouts first
 *   npm run phone -- "iPhone 15 Pro Max" https://teamup-delta.vercel.app
 *   npm run phone -- --as me@uci.edu       open already signed in as that account
 *
 * 127.0.0.1 rather than localhost on purpose: on macOS `localhost` resolves
 * to ::1 first, and any other project holding port 3000 on IPv6 will answer
 * instead of this one — which looks like TeamUp rendering somebody else's
 * app. `vercel dev` listens on IPv4.
 *
 * --as mints a session row straight in the database and seeds the bearer
 * token the Capacitor build already reads from localStorage. It needs
 * DATABASE_URL, which is the point: it is the same reasoning as check-api.ts,
 * a local script with database access taking a door an attacker has no key
 * to. It adds nothing to the API and skips no check the API makes. Use it
 * when email delivery isn't set up and the gate is a dead end.
 *
 * WHAT IT LIES ABOUT — do not draw conclusions about any of these here:
 *   - safe-area insets: `env(safe-area-inset-*)` is 0, so the notch and
 *     home-bar gaps are missing. A real phone has them.
 *   - scroll physics: macOS scrolling, no momentum or rubber-banding, so it
 *     cannot settle whether scrolling feels right.
 *   - the collapsing Safari address bar, and the viewport-height shifts that
 *     break 100vh layouts.
 *   - the keyboard: no iOS input zoom, no visualViewport resize behaviour.
 *   - form controls: <select> and date inputs are macOS widgets, not iOS wheels.
 *   - the engine build itself: macOS WebKit and iOS WebKit are different
 *     builds with different edge-case bugs.
 *
 * For any of those: a real iPhone over the LAN (`npm run dev:lan`), or the
 * iOS Simulator, which needs Xcode — not just the Command Line Tools.
 */
import { neon } from '@neondatabase/serverless'
import { devices, webkit } from 'playwright'
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const argv = process.argv.slice(2)
const asAt = argv.indexOf('--as')
const asEmail = asAt >= 0 ? argv[asAt + 1] : undefined
const args = argv.filter((_, i) => i !== asAt && i !== asAt + 1)
const deviceName = args.find((a) => !a.startsWith('http')) ?? 'iPhone 15 Pro'
const url = args.find((a) => a.startsWith('http')) ?? 'http://127.0.0.1:3000'

const device = devices[deviceName]
if (!device) {
  const iphones = Object.keys(devices).filter((d) => /iPhone/.test(d) && !/landscape/.test(d))
  console.error(`Unknown device "${deviceName}".\n\nTry one of:\n  ${iphones.join('\n  ')}`)
  process.exit(1)
}

// A persistent profile so sign-in, localStorage and the session token survive
// between runs — otherwise every launch starts at the sign-in gate.
const profile = join(tmpdir(), 'teamup-phone-profile')
mkdirSync(profile, { recursive: true })

const context = await webkit.launchPersistentContext(profile, {
  ...device,
  headless: false,
  // leave room for the window chrome so the whole phone viewport is visible
  args: [],
})

// --as: become an existing account without going through the emailed code
let signedInAs: string | undefined
if (asEmail) {
  const dbUrl = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL
  if (!dbUrl) {
    console.error('  --as needs DATABASE_URL — put it in .env.local, which npm run phone loads.')
    process.exit(1)
  }
  const db = neon(dbUrl)
  const rows = (await db`select id from users where lower(email) = ${asEmail.toLowerCase()}`) as {
    id: string
  }[]
  if (!rows[0]) {
    console.error(`  No account for ${asEmail} in that database.`)
    process.exit(1)
  }
  const token = randomBytes(32).toString('base64url')
  await db`
    insert into sessions (token_hash, user_id, expires_at, user_agent)
    values (${createHash('sha256').update(token).digest('hex')}, ${rows[0].id},
            ${new Date(Date.now() + 86_400_000).toISOString()}, 'npm run phone --as')
  `
  await context.addInitScript((t: string) => {
    try {
      window.localStorage.setItem('teamup.session', t)
    } catch {
      /* private mode — the cookie would have to carry it instead */
    }
  }, token)
  signedInAs = asEmail
}

const page = context.pages()[0] ?? (await context.newPage())

// Surface page errors in the terminal — on a phone there's no console to open,
// and a render loop or a failed fetch is exactly what you want to see.
page.on('console', (msg) => {
  if (msg.type() === 'error' || msg.type() === 'warning') {
    console.log(`[page ${msg.type()}] ${msg.text()}`)
  }
})
page.on('pageerror', (err) => console.log(`[page crash] ${err.message}`))
page.on('requestfailed', (req) =>
  console.log(`[request failed] ${req.method()} ${req.url()} — ${req.failure()?.errorText}`),
)

console.log(`\n  ${deviceName}  ${device.viewport.width}×${device.viewport.height} @${device.deviceScaleFactor}x`)
console.log(`  WebKit (Safari's engine), touch ${device.hasTouch ? 'on' : 'off'}`)
console.log(`  → ${url}`)
console.log(signedInAs ? `  signed in as ${signedInAs} (24h session)\n` : '')
console.log('  Page errors appear here. Close the window to exit.\n')

try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20_000 })
} catch (err) {
  console.error(
    `  Could not load ${url}.\n  Is the dev server running? Start it with: npm run dev:api\n`,
    err instanceof Error ? err.message : err,
  )
}

// Stay alive until the window is closed.
await new Promise<void>((resolve) => context.on('close', () => resolve()))
console.log('  Closed.')
process.exit(0)
