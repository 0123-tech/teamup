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
 *   npm run phone                          iPhone 15 Pro, localhost:3000
 *   npm run phone -- "iPhone SE"           a small screen, which breaks layouts first
 *   npm run phone -- "iPhone 15 Pro Max" https://teamup-delta.vercel.app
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
import { devices, webkit } from 'playwright'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const args = process.argv.slice(2)
const deviceName = args.find((a) => !a.startsWith('http')) ?? 'iPhone 15 Pro'
const url = args.find((a) => a.startsWith('http')) ?? 'http://localhost:3000'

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
console.log(`  → ${url}\n`)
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
