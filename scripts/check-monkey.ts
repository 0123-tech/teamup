/**
 * Random-walks the app like an impatient user. `npm run check:monkey`
 *
 *   RUNS=200 STEPS=150 WORKERS=4 npm run check:monkey
 *   SEED=1234 npm run check:monkey     replay one failing run exactly
 *   HEADED=1 RUNS=1 npm run check:monkey   watch it
 *   TRAIL=1 SEED=1234 npm run check:monkey  print every step, pass or fail
 *   OWN_SERVER=1 RUNS=1000 npm run check:monkey   a long soak (see below)
 *
 * OWN_SERVER=1 starts its own `vercel dev` on :3100 and restarts it every
 * ROUND walks (default 10). vercel dev leaks a worker process per function
 * under sustained load; one long run left 516 of them holding ~58 GB and froze
 * the Mac. Restarting between rounds is what makes a large sample possible.
 * Without it, the run stops itself once the leak passes MAX_DEV_WORKERS.
 *
 * check:ui and check:setup walk paths somebody thought of. This walks paths
 * nobody did: tap whatever is on screen, type junk into whatever accepts it,
 * hit Escape, go back, reload, and fail on anything a user would call broken:
 *
 *   - an uncaught page error
 *   - any 5xx from /api
 *   - a tab that stops answering (the render loop froze Chat exactly this way)
 *
 * Every run has a seed, and the same seed replays the same walk, so a failure
 * is a command you can rerun rather than a story. A failure saves a screenshot
 * and the last steps under test-results/monkey/.
 *
 * Signs in like check:ui does, by seeding its own email code, and deletes
 * every account it made at the end. It only runs against a LOCAL server: the
 * walk swipes, invites and messages, and on production those land on real
 * students.
 */
/// <reference lib="dom" />

import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { neon } from '@neondatabase/serverless'
import { devices, webkit, type Browser, type Page } from 'playwright'
import { checkInvariants, printInvariants, type Violation } from './invariants.ts'
import {
  BASE,
  MAX_WORKERS,
  OWN_SERVER,
  bootServer,
  devWorkers,
  onInterrupt,
  restartServer,
  stopServer,
} from './lib/server.ts'

const ROUND = Number(process.env.ROUND ?? 10)
const RUNS = Number(process.env.RUNS ?? 20)
const STEPS = Number(process.env.STEPS ?? 120)
const WORKERS = Number(process.env.WORKERS ?? 2)
const FIXED_SEED = process.env.SEED ? Number(process.env.SEED) : undefined
const OUT = 'test-results/monkey'

const host = new URL(BASE).hostname
if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
  console.error(`refusing to monkey ${BASE}: it swipes, invites and messages real accounts`)
  process.exit(1)
}

const dbUrl = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL
if (!dbUrl) {
  console.error('DATABASE_URL is not set. This needs it to seed sign-in codes and clean up.')
  process.exit(1)
}
const db = neon(dbUrl)

await bootServer(dbUrl, 'monkeying')

/** mulberry32: small, seedable, good enough to pick buttons */
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Junk a student could plausibly paste. Long, empty, unicode, markup.
const JUNK = [
  '',
  'a',
  'ics 32',
  'I&C SCI 162',
  '   ',
  'x'.repeat(600),
  '日本語 テスト',
  '🏀🔥👀',
  '<b>bold</b><script>alert(1)</script>',
  "Robert'); drop table users;--",
  '0',
  '-1',
  '99999999999',
]

// Things that end the walk rather than exercise the app. Leaving a group is
// fine to hit; signing out just strands the run at the gate.
const AVOID = /sign out|log out|delete (my )?account/i

const made: { id: string; email: string }[] = []

async function signUp(n: number): Promise<string> {
  const email = `teamup-monkey-${Math.random().toString(36).slice(2, 8)}-${n}@uci.edu`
  const code = '424242'
  await db.query(
    `insert into email_codes (email, code_hash, expires_at, attempts, sent_at)
     values ($1, $2, now() + interval '10 minutes', 0, now())
     on conflict (email) do update
       set code_hash = excluded.code_hash, expires_at = excluded.expires_at,
           attempts = 0, sent_at = now()`,
    [email, createHash('sha256').update(`${email}:${code}`).digest('hex')],
  )
  const res = await fetch(`${BASE}/api/auth`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: `Monkey ${n}`, email, code }),
  })
  if (!res.ok) throw new Error(`sign-up failed: ${res.status} ${await res.text()}`)
  const { user, token } = (await res.json()) as { user: { id: string }; token: string }
  // the sealed test cohort: a monkey taps whatever it sees, and must never
  // see (and swipe on, or ask to join) a real student
  await db.query(`update users set cohort = 'test' where id = $1`, [user.id])
  made.push({ id: user.id, email })
  return token
}

async function cleanup() {
  for (const u of made) {
    await db`delete from notice_log where ${u.id} = any(recipients) or actor_id = ${u.id}`.catch(() => {})
    await db`delete from users where id = ${u.id}`.catch(() => {})
    await db.query('delete from email_codes where email = $1', [u.email]).catch(() => {})
  }
}
onInterrupt(cleanup)

/** does the page still answer? a busy main thread never resolves evaluate */
async function responsive(page: Page) {
  return Promise.race([
    page.evaluate(() => true).catch(() => true), // a mid-navigation throw isn't a freeze
    new Promise<false>((r) => setTimeout(() => r(false), 5_000)),
  ])
}

type Failure = { seed: number; reason: string; trail: string[] }

async function walk(browser: Browser, token: string, seed: number): Promise<Failure | null> {
  const rand = rng(seed)
  const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)]

  const ctx = await browser.newContext({ ...devices['iPhone 14 Pro'] })
  await ctx.addInitScript((t: string) => {
    try {
      window.localStorage.setItem('teamup.session', t)
    } catch {
      /* private mode */
    }
  }, token)
  // stay inside the app: an external link would end the walk in someone
  // else's site, and photo CDNs etc. are fine to load but not to navigate to
  const page = await ctx.newPage()
  page.on('popup', (p) => p.close().catch(() => {}))

  const problems: string[] = []
  // A reload or back cancels whatever fetch was in flight, and WebKit reports
  // that from the page being torn down ("due to access control checks").
  // That's the harness pulling the rug, not the app, so errors are ignored
  // while a navigation the walk itself started is underway.
  let navigating = false
  page.on('pageerror', (e) => {
    if (!navigating) problems.push(`page error: ${e.message}`)
  })
  page.on('response', (r) => {
    const u = new URL(r.url())
    if (u.pathname.startsWith('/api/') && r.status() >= 500)
      problems.push(`${r.request().method()} ${u.pathname}${u.search} ${r.status()}`)
  })

  const trail: string[] = []
  const fail = async (reason: string): Promise<Failure> => {
    mkdirSync(OUT, { recursive: true })
    await page.screenshot({ path: `${OUT}/${seed}.png`, timeout: 5_000 }).catch(() => {})
    writeFileSync(`${OUT}/${seed}.txt`, `${reason}\n\n${trail.join('\n')}\n`)
    await ctx.close().catch(() => {})
    return { seed, reason, trail }
  }

  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.tabbar', { timeout: 60_000 }).catch(() => {})

  for (let i = 0; i < STEPS; i++) {
    if (!page.url().startsWith(BASE)) {
      trail.push(`${i} left the app (${page.url()}), going back`)
      await page.goto(BASE).catch(() => {})
    }

    // Tag everything a finger could hit, in document order so a seed replays.
    const targets = await page
      .evaluate((avoid) => {
        const re = new RegExp(avoid, 'i')
        const sel =
          'button, a[href], [role="button"], [role="tab"], [role="option"], input, textarea, select, label, .switch, [onclick]'
        const out: { i: number; kind: string; label: string; x: number; y: number; nav: boolean }[] = []
        document.querySelectorAll('[data-monkey]').forEach((el) => el.removeAttribute('data-monkey'))
        document.querySelectorAll(sel).forEach((el, i) => {
          const h = el as HTMLElement
          if ((h as HTMLButtonElement).disabled) return
          const r = h.getBoundingClientRect()
          if (r.width < 2 || r.height < 2) return
          if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return
          const label = (h.textContent || h.getAttribute('aria-label') || h.getAttribute('placeholder') || '')
            .trim()
            .replace(/\s+/g, ' ')
            .slice(0, 40)
          if (re.test(label)) return
          if (h.tagName === 'A' && (h as HTMLAnchorElement).host !== location.host) return
          h.setAttribute('data-monkey', String(i))
          const tag = h.tagName.toLowerCase()
          const type = (h as HTMLInputElement).type
          const kind =
            tag === 'select'
              ? 'select'
              : tag === 'textarea' || (tag === 'input' && !['checkbox', 'radio', 'button', 'submit', 'file', 'range'].includes(type))
                ? 'type'
                : 'tap'
          out.push({ i, kind, label, x: r.left + r.width / 2, y: r.top + r.height / 2, nav: !!h.closest('.tabbar') })
        })
        return out
      }, AVOID.source)
      .catch(() => [])

    const roll = rand()
    try {
      if (roll < 0.05 || targets.length === 0) {
        trail.push(`${i} Escape`)
        await page.keyboard.press('Escape')
      } else if (roll < 0.07) {
        trail.push(`${i} back`)
        navigating = true
        await page.goBack({ timeout: 5_000 }).catch(() => {})
        await page.waitForTimeout(500)
        navigating = false
      } else if (roll < 0.085) {
        trail.push(`${i} reload`)
        navigating = true
        await page.reload({ waitUntil: 'domcontentloaded' }).finally(() => page.waitForTimeout(500))
        navigating = false
        await page.waitForSelector('.tabbar', { timeout: 60_000 }).catch(() => {})
      } else if (roll < 0.12) {
        const dy = Math.floor(rand() * 1200) - 400
        trail.push(`${i} scroll ${dy}`)
        await page.mouse.wheel(0, dy)
      } else {
        // the tab bar is always on screen, so uniform picking spends half the
        // walk hopping tabs and never gets three taps deep into anything
        const local = targets.filter((x) => !x.nav)
        const t = pick(local.length && rand() < 0.85 ? local : targets)
        const el = page.locator(`[data-monkey="${t.i}"]`).first()
        if (t.kind === 'type') {
          const text = pick(JUNK)
          trail.push(`${i} type ${JSON.stringify(text.slice(0, 30))} into "${t.label}"`)
          await el.fill(text, { timeout: 3_000 })
          if (rand() < 0.3) await page.keyboard.press('Enter')
        } else if (t.kind === 'select') {
          const n = await el.locator('option').count()
          const idx = Math.floor(rand() * Math.max(n, 1))
          trail.push(`${i} select option ${idx} in "${t.label}"`)
          await el.selectOption({ index: idx }, { timeout: 3_000 })
        } else {
          // tap the point, not the element: whatever is on top takes it,
          // which is what happens to a finger (and how the switch bug hid)
          trail.push(`${i} tap "${t.label}"`)
          await page.mouse.click(t.x, t.y)
        }
      }
    } catch (err) {
      navigating = false
      // the target moved or vanished between tagging and acting — normal for
      // an animated UI, and not a bug on its own
      trail.push(`${i}   (skipped: ${(err as Error).message.split('\n')[0]})`)
    }

    await page.waitForTimeout(80 + Math.floor(rand() * 250))
    if (problems.length) return fail(problems.join(' | '))
    if (!(await responsive(page))) return fail(`tab stopped responding after step ${i}`)
  }

  if (process.env.TRAIL) console.log(trail.join('\n'))
  await ctx.close()
  return null
}

const browser = await webkit.launch({ headless: !process.env.HEADED })
const failures: Failure[] = []
const invariantFailures: Violation[] = []
let next = 0
let done = 0
let stopped = false
const total = FIXED_SEED !== undefined ? 1 : RUNS
const started = Date.now()

// Each worker is one account that keeps its state across runs, so later runs
// walk an account that already has swipes, teams and chats — like a real one.
// Sessions live in Postgres, so they survive a server restart between rounds.
const tokens: string[] = []
for (let w = 0; w < Math.min(WORKERS, total); w++) tokens.push(await signUp(w))

while (next < total && !stopped) {
  const roundEnd = OWN_SERVER ? Math.min(total, next + ROUND) : total
  let leaking = false
  await Promise.all(
    tokens.map(async (token) => {
      while (next < roundEnd && !leaking) {
        const n = devWorkers()
        if (n > MAX_WORKERS) {
          leaking = true
          if (!OWN_SERVER && !stopped) {
            console.log(`\nSTOPPING: vercel dev is holding ${n} worker processes and leaking memory.`)
            console.log('Restart it (Ctrl+C, then npm run dev:api), or use OWN_SERVER=1.')
            stopped = true
          }
          break
        }
        next++
        const seed = FIXED_SEED ?? Math.floor(Math.random() * 2 ** 31)
        const f = await walk(browser, token, seed).catch(
          (e): Failure => ({ seed, reason: `harness: ${(e as Error).message}`, trail: [] }),
        )
        done++
        if (f) {
          failures.push(f)
          console.log(`FAIL  seed ${seed}  ${f.reason}`)
        } else {
          console.log(`pass  seed ${seed}  (${done}/${total})`)
        }
      }
    }),
  )
  // Between rounds nothing is in flight, so this is a settled database: the
  // workers swipe, invite and chat with each other, and any illegal state
  // they left behind shows up here even though no screen crashed.
  const broken = await checkInvariants(db)
  if (broken.length) {
    invariantFailures.push(...broken)
    printInvariants(broken)
  }
  // between rounds nothing is in flight, so a restart can't fail a walk
  if (OWN_SERVER && next < total) {
    console.log(`restarting vercel dev (${devWorkers()} workers)…`)
    await restartServer()
  }
}

await browser.close()
await stopServer()
await cleanup()

const finalBroken = await checkInvariants(db)
printInvariants(finalBroken)
invariantFailures.push(...finalBroken)
const mins = ((Date.now() - started) / 60_000).toFixed(1)
console.log(`\n${done - failures.length}/${done} walks clean in ${mins} min · ${made.length} accounts deleted`)
if (failures.length) {
  console.log(`replay one with:  SEED=<seed> HEADED=1 npm run check:monkey`)
  console.log(`screenshots and step trails in ${OUT}/`)
}
process.exit(failures.length || invariantFailures.length ? 1 : 0)
