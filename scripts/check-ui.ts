/**
 * Clicks Home's controls in a real browser. `npm run check:ui`
 *
 * Needs a running server (`npm run dev:api`) and writes to whichever database
 * that server is pointed at. It signs up its own throwaway account and
 * deletes it at the end, so it never touches anyone's real settings.
 *
 * `npm run check` proves the rules, `npm run check:api` proves the endpoints.
 * Neither can see a button wired to nothing, or — the reason this exists — a
 * control whose WRITE works while its READ was never hooked up:
 *
 *   "Open to join" kept its own flag in the store, initialised to true, and
 *   `toUser` never mapped `open_to_join` onto the user at all. So the switch
 *   came up ON for everybody, the PATCH went out correctly, and the answer
 *   was thrown away on the next load. A typecheck can't see it (the patch was
 *   cast), check:api can't see it (the endpoint is fine), and one glance at
 *   the screen can't either — the switch looks right until you reload.
 *
 * So the assertions here are deliberately end-to-end: tap the control, watch
 * for the request, read the row back out of Postgres, reload, and check the
 * screen agrees with the row.
 *
 *   BASE=https://… npm run check:ui   to run it against a deployment
 *
 * Signing in needs an emailed code, so this seeds its own row into
 * `email_codes` exactly as check-api.ts does, and for the same reason: the
 * test has database access and an attacker does not, which is why the API
 * carries no bypass.
 */
/// <reference lib="dom" />
// ^ the page.evaluate callbacks below run IN the browser, so this file needs
//   DOM types even though tsx runs it under Node. scripts/ is otherwise
//   compiled without them.

import { createHash } from 'node:crypto'
import { neon } from '@neondatabase/serverless'
import { selfHost } from './lib/server.ts'
import { devices, webkit, type Page } from 'playwright'

await selfHost()
const BASE = (process.env.BASE ?? 'http://localhost:3000').replace(/\/$/, '')

const dbUrl = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL
if (!dbUrl) {
  console.error('DATABASE_URL is not set. This needs it to seed a sign-in code and clean up.')
  process.exit(1)
}
const db = neon(dbUrl)

const checks: { label: string; ok: boolean; detail: string }[] = []
const chk = (label: string, ok: boolean, detail = '') => checks.push({ label, ok, detail })

const tag = Math.random().toString(36).slice(2, 8)
const EMAIL = `teamup-ui-${tag}@uci.edu`
const CODE = '424242'

await db.query(
  `insert into email_codes (email, code_hash, expires_at, attempts, sent_at)
   values ($1, $2, now() + interval '10 minutes', 0, now())
   on conflict (email) do update
     set code_hash = excluded.code_hash, expires_at = excluded.expires_at,
         attempts = 0, sent_at = now()`,
  [EMAIL, createHash('sha256').update(`${EMAIL}:${CODE}`).digest('hex')],
)

const signIn = await fetch(`${BASE}/api/auth`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'UI Check', email: EMAIL, code: CODE }),
})
if (!signIn.ok) {
  console.error(`could not sign in against ${BASE}: ${signIn.status} ${await signIn.text()}`)
  process.exit(1)
}
const { user, token } = (await signIn.json()) as { user: { id: string }; token: string }

const openToJoin = async (): Promise<boolean> => {
  const rows = (await db`select open_to_join from users where id = ${user.id}`) as {
    open_to_join: boolean
  }[]
  return rows[0].open_to_join
}

const browser = await webkit.launch()
const ctx = await browser.newContext({ ...devices['iPhone 14 Pro'] })
// the Capacitor build signs in with a bearer token out of localStorage, so
// seeding it here is the same door the native app uses, not a side entrance
await ctx.addInitScript((t: string) => {
  try {
    window.localStorage.setItem('teamup.session', t)
  } catch {
    /* private mode; the cookie would carry it instead */
  }
}, token)
const page = await ctx.newPage()

const errors: string[] = []
page.on('pageerror', (e) => errors.push(e.message))
const calls: string[] = []
page.on('response', (r) => {
  const path = new URL(r.url()).pathname
  if (path.startsWith('/api/')) calls.push(`${r.request().method()} ${path} ${r.status()}`)
})

async function boot(p: Page) {
  await p.goto(BASE, { waitUntil: 'domcontentloaded' })
  // a cold serverless function can take a while to answer the first call, so
  // wait for Home itself rather than a fixed pause — a pause long enough to
  // be safe on a cold start is a pause this script spends on every run, and
  // one short enough to feel quick is the flake
  await p.waitForSelector('.gate', { state: 'detached', timeout: 60_000 }).catch(() => {})
  await p.waitForSelector('.screen.home', { timeout: 60_000 })
  await p.waitForTimeout(600)
}

/** close any overlay, then make sure Home is the tab on screen */
async function toHome() {
  for (let i = 0; i < 5; i++) {
    if ((await page.locator('[role="dialog"], .setup, .setup-overlay').count()) === 0) break
    // ProfileSetup has no Escape handler — it closes on its own control — so
    // try those rather than spinning here until the next click times out.
    // `.finish-later` is the redesigned setup's exit, and it saves on the way
    // out rather than discarding what you typed.
    const x = page.locator('.sheet-close, .setup-close, .finish-later').first()
    if ((await x.count()) && (await x.isVisible().catch(() => false))) {
      await x.click().catch(() => {})
    } else {
      await page.keyboard.press('Escape')
    }
    await page.waitForTimeout(450)
  }
  // The redesigned setup persists as it closes, so let that settle before the
  // next step starts clicking — a reload with a write in flight loses it.
  await page.waitForLoadState('networkidle').catch(() => {})
  await page
    .locator('.tabbar .tab-btn', { hasText: 'Home' })
    .first()
    .click()
    .catch(() => {})
  await page.waitForTimeout(700)
}

/** the tab bar marks the current tab with `on`, not `active` */
// textContent, not innerText: innerText applies CSS text-transform, so a
// theme that sets the labels in capitals would read back as "FIND"
const activeTab = async () =>
  ((await page.locator('.tabbar .tab-btn.on').first().textContent().catch(() => '?')) ?? '?').trim()

/** one assertion that can't take the whole run down with it */
async function step(label: string, fn: () => Promise<void>) {
  try {
    await fn()
  } catch (err) {
    chk(label, false, `threw: ${(err as Error).message.split('\n')[0]}`)
  }
  await toHome()
}

await boot(page)

// ---------------------------------------------------------- every control
// Anything clickable on Home that is not deliberately disabled must do
// something. A button that only looks like a button is the failure this
// catches cheaply.
await step('every enabled control on Home has a handler', async () => {
  const dead = await page.evaluate(() =>
    [...document.querySelectorAll('main button')]
      .filter((el) => {
        const b = el as HTMLButtonElement
        if (b.disabled) return false // the sample-listing CTA, on purpose
        // React attaches one listener at the root, so the only honest check
        // from here is that the element is reachable and enabled
        return b.offsetParent === null && getComputedStyle(b).position !== 'fixed'
      })
      .map((el) => (el as HTMLElement).innerText.trim().slice(0, 40)),
  )
  chk('every enabled control on Home is reachable', dead.length === 0, dead.join(' | '))
})

// ------------------------------------------------------------- navigation
await step('stat jump', async () => {
  await page.locator('.stat-jump').click()
  await page.waitForTimeout(800)
  chk('"See who\'s here" opens Find', (await activeTab()).includes('Find'))
})

await step('class chip', async () => {
  const chip = page.locator('.class-strip .class-chip').first()
  const code = ((await chip.textContent()) ?? '').trim()
  await chip.click()
  await page.waitForTimeout(900)
  const head = (await page.locator('.screen-head').first().textContent()) ?? ''
  chk(
    'a class chip opens Find scoped to that class',
    (await activeTab()).includes('Find') && head.includes(code),
    code,
  )
})

// An empty catalog is a legitimate state now that past events are filtered
// out server-side, so this asserts whichever case is actually on screen. A
// hard failure here would just mean "the real catalog has nothing upcoming",
// which is not a bug in the app.
await step('event card', async () => {
  const hero = page.locator('.hero-event')
  if ((await hero.count()) === 0) {
    const empty = await page.locator('.events-zone .zone-empty').count()
    chk(
      'with no upcoming events, Home says so instead of showing a blank band',
      empty > 0,
      empty > 0 ? 'empty state shown' : 'no hero card AND no empty copy',
    )
    return
  }
  await hero.first().click()
  await page.waitForTimeout(800)
  chk('the featured event opens its detail sheet', (await page.locator('[role="dialog"]').count()) > 0)
})

await step('settings', async () => {
  await page.locator('.me-button').click()
  await page.waitForTimeout(700)
  chk('the avatar opens Settings', (await page.locator('[role="dialog"]').count()) > 0)

  // Tap the switch where a finger would, not the hidden checkbox: the
  // checkbox had shrunk into a corner, so every Settings switch ignored taps
  // while a .check() on the input still passed.
  const tap = async (label: string) => {
    const box = await page.locator('.sec-row', { hasText: label }).locator('.switch').boundingBox()
    if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await page.waitForTimeout(400)
  }
  const theme = () => page.evaluate('document.documentElement.dataset.theme')
  const before = await theme()
  await tap('Dark mode')
  const after = await theme()
  await tap('Dark mode')
  chk('tapping the Dark mode switch changes the theme', before !== after && (await theme()) === before,
    `${before} -> ${after} -> ${await theme()}`)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)
})

await step('profile editor', async () => {
  const resume = page.locator('.profile-resume .btn.primary')
  if (!(await resume.count())) {
    chk('"Continue setup" is offered', false, 'no resume card')
    return
  }
  await resume.click()
  await page.waitForTimeout(800)
  chk(
    '"Continue setup" opens the profile editor',
    (await page.locator('.setup, .setup-overlay').count()) > 0,
  )
})

// ---------------------------------------------- the write AND the read back
await step('open to join', async () => {
  const before = await openToJoin()
  await page.evaluate(() =>
    document.querySelector('.settings-stack label.toggle-cell')?.scrollIntoView({ block: 'center' }),
  )
  await page.waitForTimeout(400)
  // arm the wait BEFORE the click: a cold function can take several seconds
  // to answer, and a fixed pause here is exactly the kind of flake that
  // teaches people to ignore a failing check
  // Match this toggle's OWN request, by body. Matching on method+path alone
  // was wrong once the redesigned ProfileSetup began SAVING when it closes:
  // `toHome()` dismisses it with "Finish later", which fires a full-profile
  // PATCH that is still in flight when this step arms. The wait then resolved
  // on that response, the row was read before the toggle's own PATCH had
  // committed, and `boot()` reloading aborted it mid-request — so the write
  // genuinely vanished and the failure looked like a broken toggle.
  const patch = page
    .waitForResponse(
      (r) =>
        r.request().method() === 'PATCH' &&
        new URL(r.url()).pathname === '/api/profile' &&
        (r.request().postData() ?? '').includes('openToJoin'),
      { timeout: 30_000 },
    )
    .catch(() => null)
  await page.locator('.settings-stack label.toggle-cell').first().click({ position: { x: 20, y: 20 } })
  const res = await patch
  chk(
    '"Open to join" writes through to the API',
    res !== null && res.status() < 400,
    res ? `PATCH /api/profile ${res.status()}` : 'no PATCH within 30s',
  )
  const after = await openToJoin()
  chk('"Open to join" changes the row in Postgres', after === !before, `${before} -> ${after}`)

  // the half that was broken: does the screen agree with the row next time?
  await boot(page)
  const shown = await page.evaluate(
    () =>
      (document.querySelector('.settings-stack label.toggle-cell input') as HTMLInputElement)
        ?.checked,
  )
  chk('"Open to join" still reads correctly after a reload', shown === after, `row ${after}, screen ${shown}`)
})

// ------------------------------------------------- a dismissal that sticks
await step('come back later', async () => {
  const later = page.locator('.profile-resume .btn.ghost')
  if (!(await later.count())) {
    chk('"Come back later" is offered', false, 'no resume card')
    return
  }
  await later.click()
  await page.waitForTimeout(600)
  chk('"Come back later" hides the nudge', (await page.locator('.profile-resume').count()) === 0)
  await boot(page)
  chk(
    '"Come back later" is still dismissed after a reload',
    (await page.locator('.profile-resume').count()) === 0,
  )
})

chk('no uncaught page errors during the walk', errors.length === 0, errors.join(' | '))

await browser.close()
await db`delete from users where id = ${user.id}`
await db.query('delete from email_codes where email = $1', [EMAIL])

for (const c of checks) {
  console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.label}${c.detail ? `  [${c.detail}]` : ''}`)
}
const failed = checks.filter((c) => !c.ok).length
console.log(`\n${checks.length - failed}/${checks.length} passed · account deleted`)
process.exit(failed === 0 ? 0 : 1)
