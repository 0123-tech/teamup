/**
 * App Store screenshots. `npm run shots`
 *
 *   SHOTS_URL=https://<preview>.vercel.app VERCEL_BYPASS=… npm run shots
 *
 * Builds the review sandbox on the DEV branch (review-seed.ts, the same demo
 * campus App Review sees), signs in as its viewer under a believable name,
 * and photographs five screens at 1290 × 2796, the 6.9" slot Apple scales
 * down for every smaller iPhone. Each one is saved raw and framed with a
 * caption, in app-store/screenshots/.
 *
 * Point it at a preview deployed with the dev database (see load-test.ts),
 * or at a local `vercel dev` on the dev branch. Never at production: the
 * seed rebuilds the review cohort in whichever database DATABASE_URL names.
 */
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { neon } from '@neondatabase/serverless'
import { devices, webkit, type Page } from 'playwright'

const BASE = (process.env.SHOTS_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '')
const BYPASS = process.env.VERCEL_BYPASS
const url = process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL (the dev branch) is not set.')
const db = neon(url)
const OUT = 'app-store/screenshots'
mkdirSync(`${OUT}/raw`, { recursive: true })

const health = await fetch(`${BASE}/api/health`, { headers: BYPASS ? { 'x-vercel-protection-bypass': BYPASS } : {} })
const host = ((await health.json()) as { host?: string }).host ?? ''
if (!host.startsWith(new URL(url).hostname.split('.')[0].replace(/-pooler$/, ''))) {
  throw new Error(`${BASE} is on database "${host}", not the one DATABASE_URL names. Refusing.`)
}

// ------------------------------------------------------------ the sandbox

const reviewEmail = 'appreview-shots@teamup.invalid'
execFileSync('npx', ['tsx', 'scripts/review-seed.ts'], {
  stdio: 'inherit',
  env: { ...process.env, APP_REVIEW_EMAIL: reviewEmail },
})
// "App Reviewer" is right for Apple and wrong for a store page
const [viewer] = (await db`
  update users set name = 'Taylor Chen', bio = 'Informatics, into product design. Down for anything with a deadline.'
   where email = ${reviewEmail} returning id::text as id`) as { id: string }[]
const token = randomBytes(32).toString('base64url')
await db`
  insert into sessions (token_hash, user_id, expires_at, user_agent)
  values (${createHash('sha256').update(token).digest('hex')}, ${viewer.id},
          ${new Date(Date.now() + 3_600_000).toISOString()}, 'app-store-shots')`

// Alex's request to join the viewer's study group, accepted, so the court
// shows a teammate rather than two empty seats
const [ask] = (await db`
  select r.id from join_requests r join teams t on t.id = r.team_id
   where t.owner_id = ${viewer.id} and r.status = 'pending' limit 1`) as { id: string }[]
if (ask) {
  const res = await fetch(`${BASE}/api/requests?id=${ask.id}`, {
    method: 'PATCH',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      ...(BYPASS ? { 'x-vercel-protection-bypass': BYPASS } : {}),
    },
    body: JSON.stringify({ accept: true }),
  })
  if (!res.ok) console.log(`accepting Alex: ${res.status} ${await res.text()}`)
}

// ---------------------------------------------------------------- shoot

const browser = await webkit.launch()
const ctx = await browser.newContext({
  ...devices['iPhone 15 Pro Max'],
  // the preset's viewport leaves room for Safari's bars; the app has the
  // whole screen. 430 × 932 at 3x = 1290 × 2796, Apple's 6.9" size
  viewport: { width: 430, height: 932 },
  // previews inject Vercel's toolbar; it has no place on a store page
  extraHTTPHeaders: { 'x-vercel-skip-toolbar': '1', ...(BYPASS ? { 'x-vercel-protection-bypass': BYPASS } : {}) },
})
// tsx wraps named functions in a __name() helper the page doesn't have
await ctx.addInitScript('globalThis.__name = (f) => f')
await ctx.addInitScript(() => {
  const hide = () => {
    const st = document.createElement('style')
    st.textContent = 'vercel-live-feedback{display:none!important}'
    document.head?.appendChild(st)
  }
  if (document.head) hide()
  else document.addEventListener('DOMContentLoaded', hide)
})
await ctx.addInitScript((t: string) => {
  localStorage.setItem('teamup.session', t)
  localStorage.setItem('teamup.theme', 'light')
  localStorage.setItem('teamup.profilePrompt.dismissed', '1')
}, token)
const page = await ctx.newPage()
page.on('pageerror', (e) => console.log('page error:', e.message))

const settle = (ms = 900) => page.waitForTimeout(ms)
async function closeSheets(p: Page) {
  for (let i = 0; i < 3; i++) await p.keyboard.press('Escape').catch(() => {})
}
async function tab(name: string) {
  await closeSheets(page)
  await page.locator('.tabbar .tab-btn', { hasText: name }).first().click()
  await settle()
  await page.evaluate(() => window.scrollTo(0, 0))
}

await page.goto(BASE, { waitUntil: 'domcontentloaded' })
await page.waitForSelector('.tabbar', { timeout: 90_000 })
await settle(2500)

const shots: { file: string; caption: string; sub: string }[] = []
async function shot(file: string, caption: string, sub: string) {
  await page.screenshot({ path: `${OUT}/raw/${file}.png` })
  shots.push({ file, caption, sub })
  console.log(`shot ${file}`)
}

await tab('Find')
await shot('1-find', 'Find people who round out your team', 'Ranked by how their skills complement yours')

await page.locator('button.card').first().click()
await settle()
await shot('2-profile', 'See what they’re great at', 'Skills, classes, and how they like to work')

await tab('MyCourt')
await shot('3-court', 'Build your team on court', 'Name the roles. Invite people, or let them ask')

await tab('Home')
await shot('5-home', 'Any major. Any project.', 'Classes, hackathons, showcases, clubs')

// last: an open thread hides the tab bar
await tab('Chat')
await page.getByText('Maya Okafor').first().click()
await settle()
await shot('4-chat', 'Match, then make plans', 'Chats with matches and whole teams')


await browser.close()
await db`delete from sessions where user_agent = 'app-store-shots'`

// ------------------------------------------------------------- framing

// The framed version: caption on the brand's ground, the screen below it
// with rounded corners. Rendered by the same browser at exactly 1290 × 2796.
const framer = await webkit.launch()
const fp = await framer.newPage({ viewport: { width: 1290, height: 2796 }, deviceScaleFactor: 1 })
for (const s of shots) {
  const img = readFileSync(`${OUT}/raw/${s.file}.png`).toString('base64')
  await fp.setContent(`<!doctype html><html><head>
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@500;800&display=swap" rel="stylesheet">
    <style>
      html,body{margin:0;width:1290px;height:2796px;overflow:hidden;background:linear-gradient(160deg,#1f4487,#10274f);font-family:Inter,system-ui,sans-serif}
      .cap{position:absolute;top:170px;left:90px;right:90px;text-align:center;color:#fff}
      h1{font-size:92px;line-height:1.05;font-weight:800;margin:0;letter-spacing:-2px}
      p{font-size:50px;line-height:1.3;font-weight:500;margin:36px 0 0;color:#ffd15e}
      img{position:absolute;left:195px;top:560px;width:900px;border-radius:72px;
          box-shadow:0 40px 120px rgba(0,0,0,.45);border:14px solid #0b1c3a}
    </style></head><body>
    <div class="cap"><h1>${s.caption}</h1><p>${s.sub}</p></div>
    <img src="data:image/png;base64,${img}">
  </body></html>`)
  await fp.waitForLoadState('networkidle').catch(() => {})
  await fp.screenshot({ path: `${OUT}/${s.file}.png` })
}
await framer.close()
console.log(`\n${shots.length} screenshots in ${OUT}/ (framed) and ${OUT}/raw/`)
