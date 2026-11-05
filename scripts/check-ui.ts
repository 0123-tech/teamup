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
import { devices, webkit, type Page } from 'playwright'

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
    if ((await page.locator('[role="dialog"], .setup').count()) === 0) break
    // ProfileSetup has no Escape handler — it closes on its own X — so try
    // both rather than spinning here until the next click times out
    const x = page.locator('.sheet-close, .setup-close').first()
    if ((await x.count()) && (await x.isVisible().catch(() => false))) {
      await x.click().catch(() => {})
    } else {
      await page.keyboard.press('Escape')
    }
    await page.waitForTimeout(450)
  }
  await page
    .locator('.tabbar .tab-btn', { hasText: 'Home' })
    .first()
    .click()
    .catch(() => {})
  await page.waitForTimeout(700)
}

/** the tab bar marks the current tab with `on`, not `active` */
const activeTab = async () =>
  (await page.locator('.tabbar .tab-btn.on').first().innerText().catch(() => '?')).trim()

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
  const chip = page.locator('.class-row .class-chip').first()
  const code = (await chip.innerText()).trim()
  await chip.click()
  await page.waitForTimeout(900)
  const head = await page.locator('.screen-head').first().innerText()
  chk(
    'a class chip opens Find scoped to that class',
    (await activeTab()).includes('Find') && head.includes(code),
    code,
  )
})

await step('event card', async () => {
  await page.locator('.featured-event').first().click()
  await page.waitForTimeout(800)
  chk('the featured event opens its detail sheet', (await page.locator('[role="dialog"]').count()) > 0)
})

await step('settings', async () => {
  await page.locator('.me-button').click()
  await page.waitForTimeout(700)
  chk('the avatar opens Settings', (await page.locator('[role="dialog"]').count()) > 0)
})

await step('profile editor', async () => {
  const resume = page.locator('.setup-card .home-button.primary')
  if (!(await resume.count())) {
    chk('"Continue setup" is offered', false, 'no resume card')
    return
  }
  await resume.click()
  await page.waitForTimeout(800)
  chk('"Continue setup" opens the profile editor', (await page.locator('.setup').count()) > 0)
})

// ---------------------------------------------- the write AND the read back
await step('open to join', async () => {
  const before = await openToJoin()
  await page.evaluate(() =>
    document.querySelector('label.account-card')?.scrollIntoView({ block: 'center' }),
  )
  await page.waitForTimeout(400)
  // arm the wait BEFORE the click: a cold function can take several seconds
  // to answer, and a fixed pause here is exactly the kind of flake that
  // teaches people to ignore a failing check
  const patch = page
    .waitForResponse(
      (r) => r.request().method() === 'PATCH' && new URL(r.url()).pathname === '/api/profile',
      { timeout: 30_000 },
    )
    .catch(() => null)
  await page.locator('label.account-card').first().click({ position: { x: 20, y: 20 } })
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
      (document.querySelector('label.account-card input') as HTMLInputElement)
        ?.checked,
  )
  chk('"Open to join" still reads correctly after a reload', shown === after, `row ${after}, screen ${shown}`)
})

// --------------------------------------- the redesign's two new controls
await step('event filters', async () => {
  const pills = page.locator('.event-filters button')
  if ((await pills.count()) < 2) {
    chk('the event filters are built from real types', false, 'fewer than two pills')
    return
  }
  // the mock's pills were four fixed labels that filtered nothing, so the
  // assertion is that the pill's own label describes what is now on screen
  const label = (await pills.nth(1).innerText()).trim()
  await pills.nth(1).click()
  await page.waitForTimeout(700)
  const shown = await page.locator('.featured-event .event-type').first().innerText()
  chk(
    'an event filter actually filters',
    shown.trim().toLowerCase() === label.toLowerCase(),
    `pill "${label}" -> featured "${shown.trim()}"`,
  )
})

await step('save a person', async () => {
  const heart = page.locator('.person-save').first()
  if (!(await heart.count())) {
    chk('a person can be saved from Home', false, 'nobody in the grid')
    return
  }
  const saved = page.waitForResponse(
    (r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === '/api/activity',
    { timeout: 30_000 },
  ).catch(() => null)
  await heart.scrollIntoViewIfNeeded()
  await heart.click()
  const res = await saved
  chk('the save heart writes through to the API', res !== null && res.status() < 400,
      res ? `PUT /api/activity?kind=saved ${res.status()}` : 'no PUT within 30s')
  const rows = (await db`select count(*)::int as n from saved_people where user_id = ${user.id}`) as
    { n: number }[]
  chk('the save is a row in Postgres, not a highlighted heart', rows[0].n === 1, `${rows[0].n} row(s)`)
})

// ------------------------------------------------- a dismissal that sticks
await step('come back later', async () => {
  const later = page.locator('.setup-card .home-button.quiet')
  if (!(await later.count())) {
    chk('"Come back later" is offered', false, 'no resume card')
    return
  }
  await later.click()
  await page.waitForTimeout(600)
  chk('"Come back later" hides the nudge', (await page.locator('.setup-card').count()) === 0)
  await boot(page)
  chk(
    '"Come back later" is still dismissed after a reload',
    (await page.locator('.setup-card').count()) === 0,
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
