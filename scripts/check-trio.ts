/**
 * Three people, three phones, one story. `npm run check:trio`
 *
 *   OWN_SERVER=1 npm run check:trio
 *   HEADED=1 OWN_SERVER=1 npm run check:trio    watch all three screens
 *
 * check:crowd proves the server keeps everyone's state right. This proves the
 * SCREENS do: that what one person taps shows up on another person's phone,
 * through the client store, the identity translation at the API boundary and
 * the 15-second sync, without anybody reloading.
 *
 *   Ava sends Ben a match request      Ben's sheet turns into "Match with Ava"
 *   Ben matches                        Ben sees the celebration, opens the chat
 *   Ben writes                         Ava's chat list shows it, marked new
 *   they talk                          each reply lands on the other screen
 *                                      Ben is gone from Ava's Find
 *   Ava invites Ben to her court       the invite card lands in Ben's chat
 *   Ben accepts from the card          Ava's card says "Ben joined", both
 *                                      headers say they're on it together
 *   Cal finds the court, asks to join  the request shows up in Ava's MyCourt
 *   Ava accepts                        Cal's MyCourt shows the team; every
 *                                      roster shows all three
 *   Ava starts a group with both       it appears in Ben's and Cal's chats,
 *                                      and Cal's reply reaches the other two
 *   Cal leaves the court               Ava's bell says so
 *   Ava hands the court to Ben         Ben's bell says he runs it now
 *   Ben disbands it                    Ava's bell says so; the team is gone
 *
 * Every step is checked against Postgres too, and the invariants run at the
 * end. The first failed step stops the story (the rest depend on it) and
 * saves all three screens to test-results/trio/.
 */
/// <reference lib="dom" />

import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { neon } from '@neondatabase/serverless'
import { devices, webkit, type Browser, type Page, type Response } from 'playwright'
import { checkInvariants, printInvariants } from './invariants.ts'
import { BASE, bootServer, onInterrupt, stopServer } from './lib/server.ts'

const OUT = 'test-results/trio'
const SYNC = 75_000 // the app polls every 30s when idle; give it two and a half chances

const host = new URL(BASE).hostname
if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
  console.error(`refusing to run against ${BASE}: it signs up and messages accounts`)
  process.exit(1)
}
const dbUrl = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL
if (!dbUrl) {
  console.error('DATABASE_URL is not set. This needs it to seed sign-in codes and clean up.')
  process.exit(1)
}
const db = neon(dbUrl)

interface Person {
  first: string
  name: string
  email: string
  id: string
  token: string
  page: Page
  errors: string[]
}

const tag = Math.random().toString(36).slice(2, 7)
const CODE = '424242'
const people: Person[] = []
let browser: Browser | null = null
let teamId = ''

async function cleanup() {
  await browser?.close().catch(() => {})
  const ids = people.map((p) => p.id)
  if (ids.length) {
    // notice_log's recipients are an array, which no foreign key can cascade
    await db`delete from notice_log where recipients && ${ids}::uuid[] or actor_id = any(${ids})`.catch(() => {})
    // reports outlive their accounts on purpose (set null), so delete ours
    await db`delete from reports where reporter_id = any(${ids})`.catch(() => {})
    await db`delete from users where id = any(${ids})`.catch(() => {})
    await db`delete from email_codes where email = any(${people.map((p) => p.email)})`.catch(() => {})
  }
}
onInterrupt(cleanup)

const checks: { label: string; ok: boolean; detail: string }[] = []
const chk = (label: string, ok: boolean, detail = '') => {
  checks.push({ label, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  [${detail}]` : ''}`)
  if (!ok) throw new StopStory(label)
}
class StopStory extends Error {}

/** poll until fn is true, up to ms; returns whether it got there */
async function eventually(fn: () => Promise<boolean>, ms = SYNC): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn().catch(() => false)) return true
    await new Promise((r) => setTimeout(r, 500))
  }
  return false
}

const api = (p: { token: string }, path: string, method = 'GET', body?: unknown) =>
  fetch(`${BASE}/api${path}`, {
    method,
    headers: {
      authorization: `Bearer ${p.token}`,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

/** arm BEFORE the tap: a cold function can take seconds to answer */
const responseTo = (page: Page, method: string, path: string): Promise<Response | null> =>
  page
    .waitForResponse((r) => r.request().method() === method && new URL(r.url()).pathname === path, {
      timeout: 30_000,
    })
    .catch(() => null)

async function signUp(first: string): Promise<Omit<Person, 'page' | 'errors'>> {
  const email = `teamup-trio-${tag}-${first.toLowerCase()}@uci.edu`
  const name = `${first} Trio${tag}`
  await db.query(
    `insert into email_codes (email, code_hash, expires_at, attempts, sent_at)
     values ($1, $2, now() + interval '10 minutes', 0, now())
     on conflict (email) do update
       set code_hash = excluded.code_hash, expires_at = excluded.expires_at,
           attempts = 0, sent_at = now()`,
    [email, createHash('sha256').update(`${email}:${CODE}`).digest('hex')],
  )
  const res = await fetch(`${BASE}/api/auth`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, email, code: CODE }),
  })
  if (!res.ok) throw new Error(`sign-up failed: ${res.status} ${await res.text()}`)
  const { user, token } = (await res.json()) as { user: { id: string }; token: string }
  // a complete profile, so nobody is nudged into setup mid-story
  const profile = await api({ token }, '/profile', 'PATCH', {
    name,
    year: '2nd year',
    major: first === 'Ava' ? 'Dance' : first === 'Ben' ? 'Biology' : 'Film and Media Studies',
    bio: `${first} is a check:trio account.`,
    commitment: 3,
    style: [0.5, 0.5, 0.5, 0.5, 0.5],
    skills: [{ name: first === 'Ava' ? 'Choreography' : first === 'Ben' ? 'Lab work' : 'Editing', level: 2 }],
  })
  if (!profile.ok) throw new Error(`profile seed failed: ${profile.status}`)
  return { first, name, email, id: user.id, token }
}

async function openPhone(p: Omit<Person, 'page' | 'errors'>): Promise<Person> {
  const ctx = await browser!.newContext({ ...devices['iPhone 14 Pro'] })
  await ctx.addInitScript((t: string) => {
    try {
      window.localStorage.setItem('teamup.session', t)
    } catch {
      /* private mode */
    }
  }, p.token)
  const page = await ctx.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    const u = new URL(r.url())
    if (u.pathname.startsWith('/api/') && r.status() >= 500) errors.push(`${r.request().method()} ${u.pathname} ${r.status()}`)
  })
  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.tabbar', { timeout: 90_000 })
  return { ...p, page, errors }
}

async function tab(p: Person, name: 'Home' | 'Find' | 'MyCourt' | 'Chat') {
  // close whatever sheet is up first; the tab bar sits under it
  for (let i = 0; i < 3 && (await p.page.locator('[role="dialog"]').count()); i++) {
    await p.page.keyboard.press('Escape')
    await p.page.waitForTimeout(300)
  }
  // an open conversation hides the tab bar, as on any messaging app
  const back = p.page.getByRole('button', { name: 'Back to chats' })
  if (await back.isVisible().catch(() => false)) {
    await back.click()
    await p.page.waitForTimeout(300)
  }
  await p.page.locator('.tabbar .tab-btn', { hasText: name }).first().click()
  await p.page.waitForTimeout(400)
}

const onRoster = async (userId: string) =>
  ((await db`select 1 from team_members where team_id = ${teamId} and user_id = ${userId}`) as unknown[]).length > 0

// --------------------------------------------------------------------------

await bootServer(dbUrl, 'trio')
browser = await webkit.launch({ headless: !process.env.HEADED })

try {
  const [a, b, c] = [await signUp('Ava'), await signUp('Ben'), await signUp('Cal')]
  const [ava, ben, cal] = await Promise.all([openPhone(a), openPhone(b), openPhone(c)])
  people.push(ava, ben, cal)
  console.log(`three phones up: ${ava.name}, ${ben.name}, ${cal.name}\n`)

  // ------------------------------------------------------------ the match
  await tab(ava, 'Find')
  const benCard = ava.page.getByRole('button', { name: new RegExp(`^Open ${ben.name}'s profile`) })
  chk("Ava can find Ben in Find", await eventually(() => benCard.isVisible(), 60_000))
  await benCard.click()
  const swipe = responseTo(ava.page, 'PUT', '/api/activity')
  await ava.page.locator('.ps-primary', { hasText: 'Send match request' }).click()
  chk('Ava’s match request reaches the server', ((await swipe)?.status() ?? 0) === 200)

  await tab(ben, 'Find')
  const avaCard = ben.page.getByRole('button', { name: new RegExp(`^Open ${ava.name}'s profile`) })
  chk('Ben can find Ava in Find', await eventually(() => avaCard.isVisible(), 60_000))
  await avaCard.click()
  const matchBtn = ben.page.locator('.ps-primary', { hasText: `Match with ${ava.first}` })
  chk(
    'without reloading, Ben’s sheet learns Ava said yes ("Match with Ava")',
    await eventually(() => matchBtn.isVisible()),
  )
  await matchBtn.click()
  const party = ben.page.locator('[aria-label="It\'s a match"]')
  chk('Ben sees the match celebration', await eventually(() => party.isVisible(), 10_000))
  chk(
    'the celebration names Ava',
    ((await party.locator('h2').textContent()) ?? '').includes(`You matched with ${ava.first}`),
  )

  // ------------------------------------------------------------- the chat
  await party.getByRole('button', { name: 'Open chat' }).click()
  const benBox = ben.page.getByLabel(`Message ${ava.name}`)
  chk('"Open chat" opens the thread with Ava', await eventually(() => benBox.isVisible(), 10_000))
  const hello = `hey Ava, Ben here ${tag}`
  const sent = responseTo(ben.page, 'POST', '/api/activity')
  await benBox.fill(hello)
  await ben.page.locator('.send-btn').click()
  chk('Ben’s message is stored', ((await sent)?.status() ?? 0) === 200)

  // the other half of the match: Ava gets her own celebration once it syncs
  const avaParty = ava.page.locator('[aria-label="It\'s a match"]')
  chk('without reloading, Ava sees the match celebration too', await eventually(() => avaParty.isVisible()))
  chk(
    'hers names Ben',
    ((await avaParty.locator('h2').textContent()) ?? '').includes(`You matched with ${ben.first}`),
  )
  await avaParty.getByRole('button', { name: 'Keep scouting' }).click()

  await tab(ava, 'Chat')
  const benRow = ava.page.locator('.thread-item', { hasText: ben.name })
  chk('without reloading, the chat with Ben appears in Ava’s list', await eventually(() => benRow.isVisible()))
  chk('it shows one unread message', await eventually(async () => ((await benRow.locator('.thread-badge').textContent()) ?? '').trim() === '1', 10_000))
  await benRow.click()
  chk(
    'Ava reads Ben’s message in the same thread',
    await eventually(() => ava.page.locator('.bubble.theirs', { hasText: hello }).isVisible(), 15_000),
  )
  const reply = `hi Ben! ${tag}`
  await ava.page.getByLabel(`Message ${ben.name}`).fill(reply)
  await ava.page.locator('.send-btn').click()
  chk(
    'without reloading, Ava’s reply lands on Ben’s open thread',
    await eventually(() => ben.page.locator('.bubble.theirs', { hasText: reply }).isVisible()),
  )
  const threadRows = (await db`
    select thread_id from thread_members where user_id in (${ava.id}, ${ben.id})
     group by thread_id having count(*) = 2`) as unknown[]
  chk('Postgres holds ONE thread with both of them in it', threadRows.length === 1, `${threadRows.length} threads`)

  await tab(ava, 'Find')
  chk(
    'Ben has left Ava’s Find: a match is a connection, Find is for meeting people',
    await eventually(async () => (await benCard.count()) === 0),
  )

  // ------------------------------------------------------- the invite
  const made = await api(ava, '/teams', 'POST', {
    name: `Trio court ${tag}`,
    type: 'class',
    size: 3,
    roles: ['Builder', 'Designer'],
    visibility: 'open',
    classCode: `TRIO ${tag.slice(0, 3)}`,
  })
  teamId = ((await made.json()) as { id: string }).id
  const court = `Trio court ${tag}`
  console.log(`(Ava made "${court}" through the API)`)

  await tab(ava, 'Chat')
  await ava.page.locator('.thread-item', { hasText: ben.name }).click()
  await ava.page.locator('.thread-head .person-link').click()
  const inviteBtn = ava.page.locator('.ps-invite', { hasText: `Invite to ${court}` })
  chk('Ava’s profile sheet for Ben offers her new court', await eventually(() => inviteBtn.isVisible()))
  const invited = responseTo(ava.page, 'POST', '/api/requests')
  await inviteBtn.click()
  chk('the invite reaches the server', ((await invited)?.status() ?? 0) === 200)
  chk(
    'the button turns into "Invited to …"',
    await eventually(() => ava.page.locator('.ps-invite.sent', { hasText: `Invited to ${court}` }).isVisible(), 10_000),
  )
  await ava.page.getByRole('button', { name: 'Close profile' }).click()

  const card = ben.page.locator('.invite-bubble.theirs', { hasText: court })
  chk('without reloading, the invite card lands in Ben’s chat', await eventually(() => card.isVisible()))
  chk(
    'it tells Ben to open the court and answer',
    await eventually(async () => ((await card.locator('.invite-status').textContent()) ?? '').includes('Tap to see the court'), 10_000),
  )
  await card.locator('.invite-open').click()
  const acceptBtn = ben.page.getByRole('button', { name: 'Accept invitation' })
  chk('"View court" shows Ben an Accept button', await eventually(() => acceptBtn.isVisible(), 10_000))
  const answered = responseTo(ben.page, 'PATCH', '/api/requests')
  await acceptBtn.click()
  chk('Ben’s accept reaches the server', ((await answered)?.status() ?? 0) === 200)
  chk('Postgres seats Ben on the court', await eventually(() => onRoster(ben.id), 10_000))

  chk(
    'without reloading, Ava’s invite card says Ben joined',
    await eventually(async () =>
      ((await ava.page.locator('.invite-bubble.mine .invite-status').last().textContent()) ?? '').includes(
        `${ben.first} joined`,
      ),
    ),
  )
  chk(
    'Ava’s thread header says they’re on the court together',
    await eventually(async () =>
      ((await ava.page.locator('.thread-head .thread-sub').textContent()) ?? '').includes(`together on ${court}`),
    ),
  )
  await tab(ben, 'Chat')
  await ben.page.locator('.thread-item', { hasText: ava.name }).click()
  chk(
    'and so does Ben’s',
    await eventually(async () =>
      ((await ben.page.locator('.thread-head .thread-sub').textContent()) ?? '').includes(`together on ${court}`),
    ),
  )

  // -------------------------------------------------------- the request
  await tab(cal, 'Find')
  await cal.page.getByRole('tab', { name: /Courts/ }).click()
  const listed = cal.page.locator('.court-card', { hasText: court })
  chk('Cal finds the open court in Find › Courts', await eventually(() => listed.isVisible()))
  const asked = responseTo(cal.page, 'POST', '/api/requests')
  await listed.locator('.court-card-ask').click()
  const askedRes = await asked
  chk(
    'Cal’s request reaches the server',
    (askedRes?.status() ?? 0) === 200,
    askedRes ? `${askedRes.status()} ${(await askedRes.text().catch(() => '')).slice(0, 120)}` : 'no response within 30s',
  )
  chk(
    'Cal’s card shows the request waiting, with a way to withdraw it',
    await eventually(
      async () =>
        (await listed.locator('.team-ask-state', { hasText: 'waiting on' }).isVisible()) &&
        (await listed.getByRole('button', { name: 'Withdraw' }).isVisible()),
      10_000,
    ),
  )

  await tab(ava, 'MyCourt')
  const acceptCal = ava.page.getByRole('button', { name: `Accept ${cal.name}` })
  chk('without reloading, Cal’s request shows up in Ava’s MyCourt', await eventually(() => acceptCal.isVisible()))
  const took = responseTo(ava.page, 'PATCH', '/api/requests')
  await acceptCal.click()
  chk('Ava’s accept reaches the server', ((await took)?.status() ?? 0) === 200)
  chk('Postgres seats Cal on the court', await eventually(() => onRoster(cal.id), 10_000))

  await tab(cal, 'MyCourt')
  chk(
    'without reloading, Cal’s MyCourt shows the court',
    await eventually(async () => ((await cal.page.locator('.screen').first().textContent()) ?? '').includes(court)),
  )
  for (const [who, others] of [
    [ava, [ben, cal]],
    [ben, [ava, cal]],
    [cal, [ava, ben]],
  ] as const) {
    if (who !== ava) await tab(who, 'MyCourt')
    chk(
      `${who.first}’s MyCourt roster shows ${others.map((o) => o.first).join(' and ')}`,
      await eventually(async () => {
        const text = (await who.page.locator('.screen').first().textContent()) ?? ''
        return others.every((o) => text.includes(o.first))
      }),
    )
  }

  // --------------------------------------------------------- the group
  await tab(ava, 'Chat')
  await ava.page.locator('button', { hasText: 'New group' }).first().click()
  const group = `Trio group ${tag}`
  await ava.page.getByPlaceholder('e.g. UCI AI Club Winter Projects').fill(group)
  for (const o of [ben, cal]) {
    const box = ava.page.getByLabel(`Invite ${o.name}`)
    chk(`Ava can add ${o.first} to a group (they're connected)`, await eventually(() => box.isVisible(), 10_000))
    await box.check()
  }
  const grouped = responseTo(ava.page, 'POST', '/api/activity')
  await ava.page.getByRole('button', { name: 'Create group' }).click()
  chk('the group is created', ((await grouped)?.status() ?? 0) === 200)
  const roll = `welcome to the group ${tag}`
  const groupBox = ava.page.getByLabel(`Message ${group}`)
  if (!(await eventually(() => groupBox.isVisible(), 5_000))) {
    await ava.page.locator('.thread-item', { hasText: group }).click()
  }
  await groupBox.fill(roll)
  await ava.page.locator('.send-btn').click()

  for (const who of [ben, cal]) {
    await tab(who, 'Chat')
    const row = who.page.locator('.thread-item', { hasText: group })
    chk(`without reloading, the group appears in ${who.first}’s chats`, await eventually(() => row.isVisible()))
    await row.click()
    chk(
      `${who.first} reads Ava’s message in it`,
      await eventually(() => who.page.locator('.bubble.theirs', { hasText: roll }).isVisible(), 20_000),
    )
  }
  const calSays = `Cal checking in ${tag}`
  await cal.page.getByLabel(`Message ${group}`).fill(calSays)
  await cal.page.locator('.send-btn').click()
  for (const who of [ava, ben]) {
    chk(
      `without reloading, Cal’s reply reaches ${who.first}`,
      await eventually(() => who.page.locator('.bubble.theirs', { hasText: calSays }).isVisible()),
    )
  }

  // ------------------------------------------- leaving, and who hears it
  // Leaving destroys the roster row the bell used to read everything from, so
  // these notices come from notice_log. Each one must reach the right phone.
  const bellSays = async (who: Person, ...parts: string[]) => {
    await tab(who, 'Home')
    const bellBtn = who.page.locator('.bell-button')
    const lit = await eventually(async () => /new/.test((await bellBtn.getAttribute('aria-label')) ?? ''))
    await bellBtn.click()
    const row = who.page.locator('.notices-list .notice').filter({ hasText: parts[0] })
    const found = await eventually(async () => {
      for (const r of await row.all()) {
        const t = (await r.textContent()) ?? ''
        if (parts.every((x) => t.includes(x))) return true
      }
      return false
    })
    await who.page.getByRole('button', { name: 'Close notifications' }).click().catch(() => {})
    return lit && found
  }

  await tab(cal, 'MyCourt')
  await cal.page.getByRole('button', { name: 'Leave team' }).click()
  const left = responseTo(cal.page, 'DELETE', '/api/members')
  await cal.page.getByRole('alertdialog').getByRole('button', { name: 'Leave team' }).click()
  chk('Cal can leave the court from MyCourt', ((await left)?.status() ?? 0) === 200)
  chk('Postgres takes Cal off the roster', await eventually(async () => !(await onRoster(cal.id)), 10_000))
  chk('without reloading, Ava’s bell lights up and says Cal left', await bellSays(ava, cal.first, `left ${court}`))

  await tab(ava, 'MyCourt')
  await ava.page.getByRole('button', { name: 'Hand over team' }).click()
  const panel = ava.page.getByRole('dialog', { name: /^Hand over/ })
  await panel.getByRole('radio', { name: ben.name }).click()
  const handed = responseTo(ava.page, 'POST', '/api/members')
  await panel.getByRole('button', { name: 'Hand over', exact: true }).click()
  chk('Ava can hand the court to Ben', ((await handed)?.status() ?? 0) === 200)
  chk(
    'Postgres makes Ben the owner and keeps Ava on it',
    await eventually(async () => {
      const [t] = (await db`select owner_id::text as owner from teams where id = ${teamId}`) as { owner: string }[]
      return t?.owner === ben.id && (await onRoster(ava.id))
    }, 10_000),
  )
  chk('without reloading, Ben’s bell says he runs it now', await bellSays(ben, ava.first, `handed ${court} to you`))

  await tab(ben, 'MyCourt')
  await ben.page.getByRole('button', { name: 'Disband team' }).click()
  const disbanded = responseTo(ben.page, 'DELETE', '/api/teams')
  await ben.page.getByRole('alertdialog').getByRole('button', { name: 'Disband' }).click()
  chk('Ben can disband the court', ((await disbanded)?.status() ?? 0) === 200)
  chk(
    'Postgres deletes it',
    await eventually(async () => ((await db`select 1 from teams where id = ${teamId}`) as unknown[]).length === 0, 10_000),
  )
  chk('without reloading, Ava’s bell says Ben disbanded it', await bellSays(ava, ben.first, `disbanded ${court}`))
  await tab(ava, 'MyCourt')
  chk(
    'and Ava’s MyCourt no longer shows it',
    await eventually(async () => !((await ava.page.locator('.screen').first().textContent()) ?? '').includes(court)),
  )

  // ---- report and block, from a real chat, seen from both phones
  await tab(ava, 'Chat')
  await ava.page.locator('.thread-item', { hasText: ben.name }).click()
  await ava.page.getByRole('button', { name: `Report or block ${ben.first}` }).click()
  const sheet = ava.page.getByRole('dialog', { name: `Report or block ${ben.first}` })
  await sheet.getByRole('radio', { name: /Harassment/ }).click()
  const filed = responseTo(ava.page, 'POST', '/api/activity')
  await sheet.getByRole('button', { name: 'Send report' }).click()
  chk('Ava can report Ben from their chat', ((await filed)?.status() ?? 0) === 200)
  await sheet.getByRole('button', { name: 'Done' }).click()
  const [rep] = (await db`
    select jsonb_array_length(evidence) as n from reports where reporter_id = ${ava.id} and reported_id = ${ben.id}
  `) as { n: number }[]
  const [blk] = (await db`select 1 as y from blocks where blocker_id = ${ava.id} and blocked_id = ${ben.id}`) as unknown[]
  chk('Postgres has the report, with their chat attached, and the block', !!rep && rep.n > 0 && !!blk, `${rep?.n} messages`)
  chk(
    'Ava is back on her chats, and Ben is gone from them',
    await eventually(
      async () =>
        (await ava.page.locator('.thread-item').first().isVisible()) &&
        !(await ava.page.locator('.thread-item', { hasText: ben.name }).count()),
      10_000,
    ),
  )
  await tab(ben, 'Chat')
  chk(
    'without reloading, Ava disappears from Ben’s chats',
    await eventually(async () => !(await ben.page.locator('.thread-item', { hasText: ava.name }).count())),
  )

  for (const p of people) chk(`no page errors or 5xx on ${p.first}’s phone`, p.errors.length === 0, p.errors.join(' | '))
} catch (err) {
  if (!(err instanceof StopStory)) {
    checks.push({ label: `harness: ${(err as Error).message.split('\n')[0]}`, ok: false, detail: '' })
    console.log(`FAIL  harness: ${(err as Error).message.split('\n')[0]}`)
  }
  mkdirSync(OUT, { recursive: true })
  for (const p of people) await p.page.screenshot({ path: `${OUT}/${p.first.toLowerCase()}.png` }).catch(() => {})
  for (const p of people) if (p.errors.length) console.log(`${p.first}'s page errors: ${p.errors.join(' | ')}`)
  console.log(`\nstopped there. Screens saved to ${OUT}/`)
} finally {
  const broken = await checkInvariants(db)
  printInvariants(broken)
  if (broken.length) checks.push({ label: 'invariants', ok: false, detail: '' })
  await cleanup()
  await stopServer()
}

const failed = checks.filter((c) => !c.ok).length
console.log(`\n${checks.length - failed}/${checks.length} passed · ${people.length} accounts deleted`)
process.exit(failed ? 1 : 0)
