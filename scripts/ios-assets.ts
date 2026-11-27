/**
 * The iOS app icon and launch screen, drawn from TeamUp's own mark.
 * `npm run ios:assets`
 *
 * They were Capacitor's defaults (a blue X on a grid), which App Review
 * rejects as a placeholder. Rendered by WebKit from the same geometry as
 * public/icon.svg, so a change to the mark is one rerun, not a design task.
 *
 * The icon is full-bleed and fully opaque: iOS rounds the corners itself,
 * and App Store Connect refuses an icon with any transparency.
 */
import { execFileSync } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { webkit } from 'playwright'

const MARK = `
  <circle cx="50" cy="50" r="30" fill="none" stroke="#e8b23a" stroke-width="6"/>
  <path d="M20 50h60M50 20a41 41 0 0 1 0 60M50 20a41 41 0 0 0 0 60" fill="none" stroke="#e8b23a" stroke-width="6"/>`

const NAVY = '#101a38'
/** the app's light ground (index.css --bg), so launch hands off without a flash */
const PAPER = '#eef3fb'

const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="1024" height="1024">
  <rect width="100" height="100" fill="${NAVY}"/>
  <g transform="translate(50 50) scale(0.86) translate(-50 -50)">${MARK}</g>
</svg>`

// 2732 square, shown aspect-fill: a phone sees the middle, so the mark is
// centred and small, like the system's own launch screens
const SPLASH = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2732 2732" width="2732" height="2732">
  <rect width="2732" height="2732" fill="${PAPER}"/>
  <svg x="1186" y="1186" width="360" height="360" viewBox="0 0 100 100">
    <rect width="100" height="100" rx="22" fill="${NAVY}"/>${MARK}
  </svg>
</svg>`

const DIR = 'ios/App/App/Assets.xcassets'
const browser = await webkit.launch()
async function render(svg: string, size: number, out: string[]) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 })
  await page.setContent(`<html><body style="margin:0">${svg}</body></html>`)
  // Through JPEG and back with sips, because a WebKit PNG always carries an
  // alpha channel, even fully opaque, and App Store Connect rejects an icon
  // that has one at all. JPEG can't; sips (macOS) turns it back into a PNG.
  const jpg = `${tmpdir()}/teamup-${Date.now()}.jpg`
  writeFileSync(jpg, await page.screenshot({ type: 'jpeg', quality: 100 }))
  for (const f of out) execFileSync('sips', ['-s', 'format', 'png', jpg, '--out', f], { stdio: 'ignore' })
  rmSync(jpg)
  await page.close()
}
await render(ICON, 1024, [`${DIR}/AppIcon.appiconset/AppIcon-512@2x.png`])
// the imageset lists the same image at 1x, 2x and 3x
await render(SPLASH, 2732, ['', '-1', '-2'].map((n) => `${DIR}/Splash.imageset/splash-2732x2732${n}.png`))
await browser.close()
console.log('icon and launch screen written to', DIR)
