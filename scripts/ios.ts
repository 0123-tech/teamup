/**
 * Run TeamUp in the iOS Simulator.  `npm run ios`
 *
 * Unlike `npm run phone` (WebKit in a resized window), this is the real
 * thing: the actual Capacitor native shell, the real iOS WebKit build, real
 * safe-area insets, the real keyboard, and iOS scroll physics. It is the only
 * way to judge any of those without a physical device.
 *
 * Needs Xcode — not just the Command Line Tools. This script checks and tells
 * you what's missing rather than failing with a cryptic xcodebuild error.
 *
 *   npm run ios                        build, sync, launch a simulator
 *   npm run ios -- --live              point the app at the dev server so
 *                                      edits reload without rebuilding
 *
 * WHY VITE_API_BASE MATTERS HERE: the native app serves its own files from
 * capacitor://localhost, so a relative `/api/...` call resolves against the
 * app bundle and 404s. The web build never hits this because it IS served by
 * the same origin as the API. The simulator shares the Mac's network stack,
 * so http://localhost:3000 reaches the dev server as-is. The API already
 * allows capacitor://localhost in its CORS list (api/_lib/http.ts).
 */
import { execFileSync, execSync } from 'node:child_process'
import { existsSync } from 'node:fs'

const live = process.argv.includes('--live')
const apiBase = process.env.VITE_API_BASE ?? 'http://localhost:3000'

function fail(message: string): never {
  console.error(`\n${message}\n`)
  process.exit(1)
}

// ---- preflight, so failures name the actual cause

const developerDir = (() => {
  try {
    return execSync('xcode-select -p', { encoding: 'utf8' }).trim()
  } catch {
    return ''
  }
})()

if (!existsSync('/Applications/Xcode.app')) {
  fail(
    `Xcode is not installed — the iOS Simulator ships inside it, and there is no
standalone download. You currently have: ${developerDir || '(nothing)'}

  1. Check macOS first. The current Xcode needs a newer macOS than some
     machines are on:  sw_vers -productVersion
     Update under  System Settings > General > Software Update.

  2. Install Xcode (~7 GB download, more once installed):
       sudo mas install 497799835
     or the Mac App Store app. Older versions, if your macOS is behind, come
     from developer.apple.com/download/all with a free Apple ID.

  3. Launch Xcode once so it installs its components and a simulator runtime,
     then point the toolchain at it:
       sudo xcode-select -s /Applications/Xcode.app

  4. Come back and run: npm run ios

Until then, \`npm run phone\` gets you a phone-sized WebKit window — useful for
layout, but it cannot tell you anything about safe-area insets, scroll
physics or the native shell.`,
  )
}

if (developerDir.includes('CommandLineTools')) {
  fail(
    `Xcode is installed but the toolchain still points at the Command Line Tools
(${developerDir}). Switch it:

  sudo xcode-select -s /Applications/Xcode.app`,
  )
}

try {
  const runtimes = execSync('xcrun simctl list devices available', { encoding: 'utf8' })
  if (!/iPhone/.test(runtimes)) {
    fail(
      `Xcode is set up but has no iPhone simulator runtime installed.
Open Xcode > Settings > Components and add an iOS runtime, then retry.`,
    )
  }
} catch {
  fail(`Could not run simctl. Launch Xcode once to finish its first-run setup, then retry.`)
}

// ---- build and launch

const run = (cmd: string, args: string[], env: Record<string, string> = {}) =>
  execFileSync(cmd, args, { stdio: 'inherit', env: { ...process.env, ...env } })

if (live) {
  // Capacitor points the webview at the dev server instead of the bundle, so
  // edits appear without a rebuild. The bundle still needs to exist.
  console.log(`\n  live reload against ${apiBase}\n`)
  run('npx', ['cap', 'run', 'ios', '--livereload', '--url', apiBase])
} else {
  console.log(`\n  building with VITE_API_BASE=${apiBase}\n`)
  run('npm', ['run', 'build'], { VITE_API_BASE: apiBase })
  run('npx', ['cap', 'sync', 'ios'])
  run('npx', ['cap', 'run', 'ios'])
}
