/**
 * A real phone view on the laptop.  `npm run phone`
 *
 * Opens the app in **WebKit** — the engine Safari actually uses — at a real
 * iPhone viewport, with touch events, the right device pixel ratio, and a
 * mobile user agent. Chrome DevTools' device mode only resizes Chrome: you
 * still get Blink, mouse events, and desktop Safari-isms you won't hit on a
 * phone. This is the closest you get without Xcode.
 *
 *   npm run phone                          iPhone 15 Pro, localhost:3000
 *   npm run phone -- "iPhone SE"           a small screen, which breaks layouts first
 *   npm run phone -- "iPhone 15 Pro Max" https://teamup-delta.vercel.app
 *
 * WHAT THIS DOES NOT SIMULATE, so don't trust it for these:
 *   - safe-area insets. `env(safe-area-inset-*)` resolves to 0 here, so the
 *     tab bar's notch/home-bar padding won't show. A real phone will.
 *   - iOS momentum scrolling and rubber-banding physics.
 *   - the Capacitor native shell (status bar, keyboard behaviour, deep links).
 * For any of those, use a real iPhone on the LAN (`npm run dev:lan`) or the
 * iOS Simulator, which needs Xcode installed.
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
