/**
 * Prepare a build for TestFlight / the App Store.  `npm run ios:release`
 *
 * `npm run ios` points the app at the dev server on this Mac, which is right
 * for the Simulator and useless on anyone else's phone. This builds the web
 * bundle against PRODUCTION's API, syncs it into the native project, gives
 * the build a fresh number, and opens Xcode for the archive.
 *
 *   npm run ios:release                     against teamup-delta.vercel.app
 *   VITE_API_BASE=https://… npm run ios:release   a different deployment
 *
 * WHY THE API BASE: the app serves its own files from capacitor://localhost,
 * so a relative /api call would hit the bundle and 404. The production API
 * already allows that origin (STATIC_ORIGINS in api/_lib/http.ts).
 *
 * WHY A NEW BUILD NUMBER EVERY TIME: App Store Connect refuses an upload whose
 * build number it has seen, even for the same version. A timestamp only ever
 * goes up, so nobody has to remember the last one.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const API = (process.env.VITE_API_BASE ?? 'https://teamup-delta.vercel.app').replace(/\/$/, '')
const PBX = 'ios/App/App.xcodeproj/project.pbxproj'

function fail(message: string): never {
  console.error(`\n${message}\n`)
  process.exit(1)
}

// a release pointed at a laptop would install fine and then can't reach anything
if (!/^https:\/\//.test(API) || /localhost|127\.0\.0\.1/.test(API)) {
  fail(`VITE_API_BASE must be a deployed https URL for a release, not ${API}.`)
}

// the deployment has to be up and on a real database before it ships to phones
try {
  const health = JSON.parse(execFileSync('curl', ['-fsS', `${API}/api/health`], { encoding: 'utf8' })) as {
    database?: string
    host?: string
  }
  if (health.database !== 'ready') fail(`${API} answered, but its database isn't ready: ${JSON.stringify(health)}`)
  console.log(`  API: ${API} (database ${health.host})`)
} catch {
  fail(`${API}/api/health didn't answer. Deploy first, or set VITE_API_BASE.`)
}

const run = (cmd: string, args: string[], env: Record<string, string> = {}) =>
  execFileSync(cmd, args, { stdio: 'inherit', env: { ...process.env, ...env } })

// the checks that catch an unshippable build: stale policy, missing contact
run('npm', ['run', 'check'])

run('npm', ['run', 'build'], { VITE_API_BASE: API })
run('npx', ['cap', 'sync', 'ios'])

const d = new Date()
const pad = (n: number) => String(n).padStart(2, '0')
const build = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}`
const pbx = readFileSync(PBX, 'utf8')
writeFileSync(PBX, pbx.replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${build};`))
const version = /MARKETING_VERSION = ([^;]+);/.exec(pbx)?.[1] ?? '?'
console.log(`\n  version ${version}, build ${build}`)

if (!existsSync('/Applications/Xcode.app')) {
  fail(`The web bundle is built and synced, but archiving needs Xcode, which isn't installed.
Install it (see npm run ios for the steps), then run this again.`)
}

console.log(`
  Opening Xcode. To upload:
    1. Signing & Capabilities: pick your team, and add Push Notifications if it
       isn't listed (App.entitlements already asks for it).
    2. Choose "Any iOS Device (arm64)" as the destination.
    3. Product > Archive, then Distribute App > App Store Connect > Upload.
    4. In App Store Connect, the build appears under TestFlight in a few minutes.
`)
run('npx', ['cap', 'open', 'ios'])
