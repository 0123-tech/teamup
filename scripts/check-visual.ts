/**
 * Does it LOOK right? `npm run check:visual`
 *
 *   OWN_SERVER=1 npm run check:visual
 *   DEVICES="iPhone SE" THEMES=dark OWN_SERVER=1 npm run check:visual
 *
 * Every other check reads the database or the DOM's text. None of them would
 * notice a card spilling off the side of the phone, a label cut in half, navy
 * text on the dark theme's navy, or a button sitting under another one. This
 * one looks.
 *
 * It seeds a believable group around one viewer, Maya: a court she runs with
 * two teammates, an invite out and a request in, a teammate who left, a
 * public court she could join, a private one that invited her, two matches,
 * a group chat, long names and long messages. Then on each phone size, in
 * each theme, it walks every screen top to bottom and at every scroll stop:
 *
 *   - saves a screenshot to test-results/visual/, to LOOK at
 *   - audits what's actually on screen (hit-tested, so a sheet's backdrop
 *     doesn't count the page behind it):
 *       FAIL  the page scrolls sideways
 *       FAIL  something sticks out past the edge of the phone
 *       FAIL  text cut off by its own box or a clipping parent, with no "…"
 *       FAIL  text below 3:1 contrast against what's really behind it
 *       FAIL  an image that didn't load
 *       FAIL  a page error or a 5xx
 *       warn  text below 4.5:1 (AA for body text)
 *       warn  a control under 24×24 (WCAG 2.5.8), two controls overlapping
 *
 * Accounts are made in the database (as check:crowd does) and deleted after.
 */
/// <reference lib="dom" />

import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { neon } from '@neondatabase/serverless'
import { devices, webkit, type Browser, type Page } from 'playwright'
import { matchThreadId } from '../src/logic/team-rules.ts'
import { BASE, bootServer, onInterrupt, stopServer } from './lib/server.ts'

const OUT = 'test-results/visual'
const DEVICES = (process.env.DEVICES ?? 'iPhone 14 Pro,iPhone SE').split(',').map((d) => d.trim())
const THEMES = (process.env.THEMES ?? 'light,dark').split(',').map((t) => t.trim()) as ('light' | 'dark')[]

const host = new URL(BASE).hostname
if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
  console.error(`refusing to run against ${BASE}: it makes and messages accounts`)
  process.exit(1)
}
const dbUrl = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL
if (!dbUrl) {
  console.error('DATABASE_URL is not set. This needs it to make accounts and clean up.')
  process.exit(1)
}
const db = neon(dbUrl)

// ----------------------------------------------------------------- accounts

interface Person {
  key: string
  name: string
  email: string
  id: string
  token: string
}
const tag = Math.random().toString(36).slice(2, 7)
const people: Person[] = []
let browser: Browser | null = null

async function account(key: string, name: string): Promise<Person> {
  const email = `teamup-visual-${tag}-${key}@uci.edu`
  const [row] = (await db`
    insert into users (email, name, email_verified_at) values (${email}, ${name}, now())
    returning id::text as id`) as { id: string }[]
  const token = randomBytes(32).toString('base64url')
  await db`
    insert into sessions (token_hash, user_id, expires_at, user_agent)
    values (${createHash('sha256').update(token).digest('hex')}, ${row.id},
            ${new Date(Date.now() + 86_400_000).toISOString()}, 'check:visual')`
  const p = { key, name, email, id: row.id, token }
  people.push(p)
  return p
}

async function cleanup() {
  await browser?.close().catch(() => {})
  const ids = people.map((p) => p.id)
  if (!ids.length) return
  await db`delete from notice_log where recipients && ${ids}::uuid[] or actor_id = any(${ids})`.catch(() => {})
  await db`delete from users where id = any(${ids})`.catch(() => {})
}
onInterrupt(cleanup)

async function api(p: Person, path: string, method = 'GET', body?: unknown) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: {
      authorization: `Bearer ${p.token}`,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) throw new Error(`seed: ${method} ${path} as ${p.key} → ${res.status} ${json.error ?? ''}`)
  return json
}

// ---------------------------------------------------------------- the group

async function seed() {
  const cast: [string, string, string, string, string][] = [
    // key, name, major, a skill, a class
    ['maya', `Maya Visual${tag}`, 'Dance', 'Choreography', 'DANCE 120'],
    ['ben', `Ben Okafor${tag}`, 'Biology', 'Lighting design', 'DANCE 120'],
    ['cal', `Cal Nguyen${tag}`, 'Film and Media Studies', 'Sound editing', 'DANCE 120'],
    ['dee', `Dee Ramirez${tag}`, 'Mechanical Engineering', 'CAD', 'MAE 151'],
    ['eli', `Eli Park${tag}`, 'Computer Science', 'Firmware', 'MAE 151'],
    ['fay', `Fay Chen${tag}`, 'Psychology', 'User research', 'PSYCH 9A'],
    ['gus', `Gus Adeyemi${tag}`, 'Economics', 'Pitching', 'DANCE 120'],
    // blocked by Maya, so Settings has someone to unblock
    ['hal', `Hal Brennan${tag}`, 'Business', 'Sales', 'PSYCH 9A'],
    // the name a layout meets in real life, eventually
    ['alex', `Alexandria Montgomery-Vasquez${tag}`, 'Drama', 'Stage management', 'DANCE 120'],
  ]
  const by: Record<string, Person> = {}
  for (const [key, name] of cast) by[key] = await account(key, name)
  await Promise.all(
    cast.map(([key, name, major, skill, cls], i) =>
      api(by[key], '/profile', 'PATCH', {
        name,
        year: ['1st year', '2nd year', '3rd year', '4th year'][i % 4],
        major,
        bio:
          key === 'alex'
            ? 'Stage manager for three mainstage shows, looking for a team that actually rehearses on schedule and wants to put on something ambitious this spring.'
            : `${major} student, here for check:visual.`,
        commitment: 1 + (i % 4),
        style: [0.2, 0.5, 0.8, 0.5, 0.2].map((v) => (v + i * 0.1) % 1),
        skills: [
          { name: skill, level: 3, evidence: 'Did it for a year' },
          { name: 'Teamwork', level: 2 },
        ],
        classes: [{ code: cls, visible: true }],
        desiredRoles: [skill],
      }),
    ),
  )
  const { maya, ben, cal, dee, eli, fay, gus, alex } = by

  // matches, and someone who wants Maya
  for (const [a, b] of [[maya, ben], [maya, cal]]) {
    await api(a, '/activity?kind=interest', 'PUT', { userId: b.id, choice: 'yes' })
    await api(b, '/activity?kind=interest', 'PUT', { userId: a.id, choice: 'yes' })
  }
  await api(fay, '/activity?kind=interest', 'PUT', { userId: maya.id, choice: 'yes' })
  await api(maya, '/activity?kind=saved', 'PUT', { userId: alex.id, saved: true })
  await api(maya, '/activity?kind=block', 'PUT', { userId: by.hal.id, blocked: true })

  // Maya's court: two teammates, a role change, a leaver, an invite out, a request in
  const court = (await api(maya, '/teams', 'POST', {
    name: 'Spring Showcase Crew',
    type: 'class',
    classCode: 'DANCE 120',
    size: 5,
    visibility: 'open',
    roles: ['Choreographer', 'Lighting', 'Sound', 'Stage manager'],
    description: 'A 12-minute piece for the spring showcase. Rehearsals Tue/Thu evenings.',
  })) as { id: string }
  const accept = async (who: Person, teamId: string, invitee = true) => {
    const s = (await api(invitee ? who : maya, '/state')) as { requests: { id: string; teamId: string; userId: string; status: string }[] }
    const r = s.requests.find((r) => r.teamId === teamId && r.status === 'pending' && (invitee || r.userId === who.id))
    if (!r) throw new Error(`seed: no pending request for ${who.key}`)
    await api(invitee ? who : maya, `/requests?id=${r.id}`, 'PATCH', { accept: true })
  }
  await api(maya, '/requests', 'POST', { teamId: court.id, userId: ben.id, roleLabel: 'Lighting' })
  await accept(ben, court.id)
  await api(maya, '/requests', 'POST', { teamId: court.id, userId: cal.id, roleLabel: 'Sound' })
  await accept(cal, court.id)
  await api(maya, '/requests', 'POST', { teamId: court.id, userId: alex.id, roleLabel: 'Stage manager' })
  await accept(alex, court.id)
  await api(alex, '/members', 'DELETE', { teamId: court.id }) // Maya's bell: Alex left
  await api(maya, '/members', 'PATCH', { teamId: court.id, userId: ben.id, roleLabel: 'Choreographer' })
  await api(maya, '/members', 'PATCH', { teamId: court.id, userId: cal.id, roleLabel: 'Lighting' })
  await api(maya, '/requests', 'POST', { teamId: court.id, userId: dee.id, roleLabel: 'Stage manager' })
  await api(gus, '/requests', 'POST', { teamId: court.id, roleLabel: 'Sound' })

  // a public court Maya could join, and a private one that invited her
  const robo = (await api(eli, '/teams', 'POST', {
    name: 'Anteater Robotics Sumo Bot',
    type: 'class',
    classCode: 'MAE 151',
    size: 4,
    visibility: 'open',
    roles: ['CAD', 'Firmware', 'Pitch'],
    description: 'Building a sumo robot for the MAE 151 final. We have the chassis, need firmware and a pitch.',
  })) as { id: string }
  await api(eli, '/requests', 'POST', { teamId: robo.id, userId: dee.id, roleLabel: 'CAD' })
  await accept(dee, robo.id)
  const lab = (await api(fay, '/teams', 'POST', {
    name: 'Sleep & Memory Study Group',
    type: 'class',
    classCode: 'PSYCH 9A',
    size: 3,
    visibility: 'invite',
    roles: ['Research', 'Writing'],
  })) as { id: string }
  await api(fay, '/requests', 'POST', { teamId: lab.id, userId: maya.id, roleLabel: 'Research' })

  // conversations: short, long, emoji, a link
  const benThread = matchThreadId(maya.id, ben.id)
  const lines: [Person, string][] = [
    [ben, 'Hey! Saw your choreography reel, it’s really good 🔥'],
    [maya, 'Thank you!! Are you free Thursday to block out the second half?'],
    [ben, 'Thursday works. I’ll bring the lighting plot so we can figure out cues as we go — the theatre has the newer LED rig now, which changes what we can do with the fades.'],
    [maya, 'Perfect. Notes doc: https://docs.example.edu/spring-showcase-crew-rehearsal-notes-and-cue-sheet'],
    [ben, 'ok 👍'],
  ]
  for (const [who, text] of lines) await api(who, '/activity?kind=message', 'POST', { threadId: benThread, text })
  await api(cal, '/activity?kind=message', 'POST', { threadId: matchThreadId(maya.id, cal.id), text: 'Sent you the stems.' })
  const group = (await api(maya, '/activity?kind=group', 'POST', {
    name: 'Showcase leads',
    imageHue: 280,
    memberIds: [ben.id, cal.id],
  })) as { id?: string; threadId?: string }
  const groupId = group.threadId ?? group.id
  if (groupId) {
    await api(cal, '/activity?kind=message', 'POST', { threadId: groupId, text: 'Who has the key to the studio on Sunday?' })
    await api(ben, '/activity?kind=message', 'POST', { threadId: groupId, text: 'Me' })
  }
  return { maya, ben }
}

// ------------------------------------------------------------------ the audit

interface Finding {
  level: 'fail' | 'warn'
  kind: string
  what: string
}

/** runs in the page: everything wrong with what's on screen right now */
function audit(): { level: 'fail' | 'warn'; kind: string; what: string }[] {
  const out: { level: 'fail' | 'warn'; kind: string; what: string }[] = []
  const vw = window.innerWidth
  const vh = window.innerHeight
  const name = (el: Element) => {
    const cls = (el.getAttribute('class') ?? '').trim().split(/\s+/).slice(0, 2).join('.')
    const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)
    return `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}${text ? ` "${text}"` : ''}`
  }
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05
  }
  /** on screen and actually reachable: not under a sheet, not scrolled away */
  const onTop = (el: Element) => {
    const r = el.getBoundingClientRect()
    const x = Math.min(Math.max(r.left + r.width / 2, 1), vw - 1)
    const y = Math.min(Math.max(r.top + r.height / 2, 1), vh - 1)
    if (r.bottom < 0 || r.top > vh) return false
    const hit = document.elementFromPoint(x, y)
    return !!hit && (el.contains(hit) || hit.contains(el))
  }
  const clipper = (el: Element) => {
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const cs = getComputedStyle(a)
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') return { el: a, cs }
    }
    return null
  }
  const pinned = (el: Element) => {
    for (let a: Element | null = el; a; a = a.parentElement)
      if (['fixed', 'sticky'].includes(getComputedStyle(a).position)) return a
    return null
  }
  const animated = (el: Element) => {
    for (let a: Element | null = el; a; a = a.parentElement)
      if (getComputedStyle(a).animationIterationCount === 'infinite' || /ticker|marquee/.test(a.getAttribute('class') ?? '')) return true
      // mid scroll-reveal: faded on its way IN, measured at 0 opacity it reads 1:1
      else if (a.classList.contains('reveal') && !a.classList.contains('revealed')) return true
    return false
  }

  // sideways scroll
  const extra = document.documentElement.scrollWidth - vw
  if (extra > 1) {
    // name the culprit: the outermost element whose own box reaches past the edge
    const held = (el: Element) => {
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement)
        if (getComputedStyle(a).overflowX !== 'visible') return true
      return false
    }
    const wide = [...document.querySelectorAll('body *')].filter(
      (el) => el.getBoundingClientRect().right + window.scrollX > vw + 1 && !held(el),
    )
    const outer = wide.filter((el) => !wide.some((o) => o !== el && o.contains(el) && o.getBoundingClientRect().right >= el.getBoundingClientRect().right))
    const who = outer.slice(0, 3).map((el) => {
      const cls = (el.getAttribute('class') ?? '').trim().split(/\s+/).slice(0, 2).join('.')
      return `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}→${Math.round(el.getBoundingClientRect().right + window.scrollX)}`
    })
    out.push({ level: 'fail', kind: 'scrolls sideways', what: `page is ${extra}px wider than the phone (${who.join(', ')})` })
  }

  const all = [...document.querySelectorAll('body *')].filter(shown)

  // sticking out past the phone, unless a scroller or clipper holds it
  for (const el of all) {
    const r = el.getBoundingClientRect()
    if (r.right <= vw + 1 && r.left >= -1) continue
    // wholly past the edge is invisible; it only matters if the page scrolls to it, checked above
    if (r.left >= vw || r.right <= 0) continue
    // anything inside a sideways scroller (an event rail) bleeding to the edge is the design
    let inScroller = false
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const ox = getComputedStyle(a).overflowX
      if (ox === 'auto' || ox === 'scroll') inScroller = true
    }
    if (inScroller) continue
    const c = clipper(el)
    if (c) {
      const cr = c.el.getBoundingClientRect()
      if (cr.right <= vw + 1 && cr.left >= -1) continue
    }
    if (animated(el) || !onTop(el)) continue
    out.push({ level: 'fail', kind: 'off the edge', what: `${name(el)} spans ${Math.round(r.left)}..${Math.round(r.right)} of ${vw}` })
  }

  // text: the leaves that hold their own words
  const leaves = all.filter((el) =>
    [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 1),
  )
  const parse = (c: string) => {
    const m = c.match(/rgba?\(([^)]+)\)/)
    if (!m) return null
    const [r, g, b, a = '1'] = m[1].split(/[ ,/]+/).filter(Boolean)
    return [Number(r), Number(g), Number(b), Number(a)]
  }
  const lum = ([r, g, b]: number[]) => {
    const f = (v: number) => {
      const s = v / 255
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    }
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
  }
  const over = (top: number[], under: number[]) => {
    const a = top[3]
    return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)).concat(1)
  }
  /** the solid colour behind el, or null when a photo or gradient is (can't judge those) */
  const behind = (el: Element): number[] | null => {
    const layers: number[][] = []
    for (let a: Element | null = el; a; a = a.parentElement) {
      const cs = getComputedStyle(a)
      if (cs.backgroundImage !== 'none') return null
      const bg = parse(cs.backgroundColor)
      if (bg && bg[3] > 0) {
        layers.push(bg)
        if (bg[3] >= 1) break
      }
    }
    let colour = [255, 255, 255, 1]
    for (const l of layers.reverse()) colour = over(l, colour)
    return colour
  }

  for (const el of leaves) {
    if (!onTop(el) || animated(el)) continue
    const cs = getComputedStyle(el)
    // partly hidden under something else (another plate, an avatar): the
    // centre is visible, so test near each end of the text too
    {
      const r = el.getBoundingClientRect()
      const y = r.top + r.height / 2
      for (const x of [r.left + Math.min(6, r.width / 4), r.right - Math.min(6, r.width / 4)]) {
        if (x < 0 || x > vw || y < 0 || y > vh) continue
        const hit = document.elementFromPoint(x, y)
        if (!hit || el.contains(hit) || hit.contains(el) || pinned(hit) !== pinned(el)) continue
        // scrolled partly out of its own scroll area (a sheet's rows passing
        // under its opaque header): that's scrolling, not something on top
        const scroller = (() => {
          for (let a = el.parentElement; a; a = a.parentElement) {
            const o = getComputedStyle(a).overflowY
            if ((o === 'auto' || o === 'scroll') && a.scrollHeight > a.clientHeight) return a
          }
          return null
        })()
        if (scroller && scroller !== document.scrollingElement) {
          const sr = scroller.getBoundingClientRect()
          if (y < sr.top || y > sr.bottom || x < sr.left || x > sr.right) continue
        }
        // an empty, see-through box (an icon button's padding) draws nothing there
        const hs = getComputedStyle(hit)
        const clear = (parse(hs.backgroundColor)?.[3] ?? 0) === 0 && hs.backgroundImage === 'none' && parseFloat(hs.borderTopWidth) === 0
        if (clear && ![...hit.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim())) continue
        // a sibling inside the same small box (an icon beside a label) is fine
        if (hit.closest('button, a, [role=button]') && hit.closest('button, a, [role=button]') === el.closest('button, a, [role=button]')) continue
        out.push({ level: 'fail', kind: 'text covered', what: `${name(el)} under ${name(hit).slice(0, 50)}` })
        break
      }
    }
    // clipped by its own box, with no ellipsis or line clamp to say so
    const clamp = cs.getPropertyValue('-webkit-line-clamp')
    const xCut = cs.overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1 && cs.textOverflow !== 'ellipsis'
    const yCut = cs.overflowY !== 'visible' && cs.overflowY !== 'auto' && cs.overflowY !== 'scroll' &&
      el.scrollHeight > el.clientHeight + 1 && (!clamp || clamp === 'none')
    if (xCut || yCut) out.push({ level: 'fail', kind: 'text cut off', what: `${name(el)} (${xCut ? 'width' : 'height'})` })
    // or spilling out of its own box: overflow visible, so nothing clips it
    // here, but a scrolling parent does (a URL in a chat bubble ran past the
    // bubble and was cut by the message list, which the edge check skips
    // because the list scrolls)
    if (cs.overflowX === 'visible' && cs.display !== 'inline' && el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0) {
      out.push({ level: 'fail', kind: 'text spills out', what: name(el) })
    }
    // or by a parent that hides overflow
    const c = clipper(el)
    if (c && c.cs.overflowX !== 'auto' && c.cs.overflowX !== 'scroll' && c.cs.overflowY !== 'auto' && c.cs.overflowY !== 'scroll') {
      const r = el.getBoundingClientRect()
      const cr = c.el.getBoundingClientRect()
      if (r.right > cr.right + 2 || r.left < cr.left - 2 || r.bottom > cr.bottom + 2 || r.top < cr.top - 2) {
        const ellipsis = getComputedStyle(el).textOverflow === 'ellipsis'
        if (!ellipsis) out.push({ level: 'fail', kind: 'text cut off', what: `${name(el)} by ${name(c.el).slice(0, 40)}` })
      }
    }
    // contrast against what's really behind it. A disabled control is
    // exempt (WCAG 1.4.3 excludes inactive components): it's faded on purpose
    if (el.closest(':disabled, [aria-disabled="true"]')) continue
    const fg = parse(cs.color)
    const bg = behind(el)
    if (!fg || !bg) continue
    let alpha = fg[3]
    for (let a: Element | null = el; a; a = a.parentElement) alpha *= Number(getComputedStyle(a).opacity)
    const ink = over([fg[0], fg[1], fg[2], alpha], bg)
    const [L1, L2] = [lum(ink), lum(bg)].sort((x, y) => y - x)
    const ratio = (L1 + 0.05) / (L2 + 0.05)
    const size = parseFloat(cs.fontSize)
    const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700)
    const label = `${name(el)} ${ratio.toFixed(2)}:1 (${cs.color} on rgb(${bg.slice(0, 3).map(Math.round).join(',')}))`
    if (ratio < 3) out.push({ level: 'fail', kind: 'low contrast', what: label })
    else if (ratio < 4.5 && !large) out.push({ level: 'warn', kind: 'contrast under AA', what: label })
  }

  // images that didn't load
  for (const img of document.querySelectorAll('img'))
    if (shown(img) && img.complete && img.naturalWidth === 0)
      out.push({ level: 'fail', kind: 'broken image', what: img.getAttribute('src')?.slice(0, 80) ?? '(no src)' })

  // controls: big enough to hit, and not on top of each other
  const controls = all.filter(
    (el) => el.matches('button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=switch]') && onTop(el),
  )
  for (const el of controls) {
    const r = el.getBoundingClientRect()
    if (Math.round(r.width) < 24 || Math.round(r.height) < 24) out.push({ level: 'warn', kind: 'small target', what: `${name(el)} ${Math.round(r.width)}×${Math.round(r.height)}` })
  }
  // content scrolling under a fixed bar isn't two controls fighting
  for (let i = 0; i < controls.length; i++)
    for (let j = i + 1; j < controls.length; j++) {
      const [a, b] = [controls[i], controls[j]]
      if (a.contains(b) || b.contains(a)) continue
      if (pinned(a) !== pinned(b)) continue
      const ra = a.getBoundingClientRect()
      const rb = b.getBoundingClientRect()
      const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left)
      const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top)
      if (w > 4 && h > 4) out.push({ level: 'warn', kind: 'controls overlap', what: `${name(a)} / ${name(b)}` })
    }
  return out
}

// ---------------------------------------------------------------- the walk

const findings = new Map<string, Finding & { where: Set<string> }>()
let shots = 0

async function look(page: Page, where: string) {
  // scroll the screen's own scroller (or the window) a phone-height at a time
  const stops = await page.evaluate(() => {
    const cands = [...document.querySelectorAll('*')].filter((el) => {
      const cs = getComputedStyle(el)
      return (cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 20 && el.clientHeight > 200
    })
    // the topmost scroller: a sheet's body over the page's
    const top = cands.filter((el) => {
      const r = el.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 100))
      return hit && el.contains(hit)
    })
    const s = top.sort((a, b) => b.clientHeight - a.clientHeight)[0]
    document.querySelectorAll('[data-visual-scroller]').forEach((e) => e.removeAttribute('data-visual-scroller'))
    if (s) s.setAttribute('data-visual-scroller', '')
    const el = s ?? document.scrollingElement!
    return Math.min(4, Math.ceil(el.scrollHeight / Math.max(el.clientHeight, 1)))
  })
  for (let i = 0; i < Math.max(stops, 1); i++) {
    await page.evaluate((i) => {
      const el = document.querySelector('[data-visual-scroller]') ?? document.scrollingElement!
      el.scrollTop = i * el.clientHeight * 0.85
    }, i)
    await page.waitForTimeout(250)
    const file = `${OUT}/${where}${stops > 1 ? `-${i + 1}` : ''}.png`
    await page.screenshot({ path: file })
    shots++
    for (const f of await page.evaluate(audit)) {
      const key = `${f.level}|${f.kind}|${f.what}`
      const had = findings.get(key)
      if (had) had.where.add(where)
      else findings.set(key, { ...f, where: new Set([where]) })
    }
  }
}

async function closeSheets(page: Page) {
  for (let i = 0; i < 3 && (await page.locator('[role="dialog"]').count()); i++) {
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
  }
  const back = page.getByRole('button', { name: 'Back to chats' })
  if (await back.isVisible().catch(() => false)) await back.click()
}
async function tab(page: Page, name: string) {
  await closeSheets(page)
  // phones get the bottom tab bar, a tablet or laptop the top nav: use
  // whichever is showing
  await page.locator('.tabbar .tab-btn:visible, .topnav .nav-btn:visible', { hasText: name }).first().click()
  await page.waitForTimeout(600)
}

async function walk(device: string, theme: 'light' | 'dark', maya: Person, ben: Person) {
  const ctx = await browser!.newContext({ ...devices[device] })
  // tsx wraps named functions in a __name() helper; audit() runs in the page,
  // where that helper doesn't exist
  await ctx.addInitScript('globalThis.__name = (f) => f')
  await ctx.addInitScript(
    ([t, th]: string[]) => {
      try {
        localStorage.setItem('teamup.session', t)
        localStorage.setItem('teamup.theme', th)
      } catch {
        /* private mode */
      }
    },
    [maya.token, theme],
  )
  const page = await ctx.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    const u = new URL(r.url())
    if (u.pathname.startsWith('/api/') && r.status() >= 500) errors.push(`${r.request().method()} ${u.pathname} ${r.status()}`)
  })
  const at = `${device.replace(/\s+/g, '')}-${theme}`
  const step = async (label: string, fn: () => Promise<unknown>) => {
    try {
      await fn()
      await look(page, `${at}-${label}`)
    } catch (err) {
      findings.set(`fail|couldn't reach|${label}`, {
        level: 'fail', kind: "couldn't reach", what: `${label}: ${(err as Error).message.split('\n')[0]}`, where: new Set([at]),
      })
    }
  }

  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await page.locator('nav[aria-label="Primary"]:visible').first().waitFor({ timeout: 90_000 })
  await page.waitForTimeout(1500) // photos and the first sync

  await step('1-home', async () => {})
  await step('2-bell', () => page.getByRole('button', { name: /^Notifications/ }).click().then(() => page.waitForTimeout(500)))
  await step('3-settings', async () => {
    await closeSheets(page)
    await page.getByRole('button', { name: 'Open settings' }).click()
    await page.waitForTimeout(500)
  })
  await step('3b-delete-account', async () => {
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await page.locator('.delete-account').scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
  })
  await step('3c-privacy', async () => {
    await page.getByRole('button', { name: 'Cancel' }).click()
    await page.getByRole('button', { name: 'Privacy policy' }).click()
    await page.frameLocator('.legal-frame').locator('h1').waitFor()
    await page.waitForTimeout(400)
  })
  await step('4-find-people', () => tab(page, 'Find'))
  await step('5-profile', async () => {
    await page.locator('button.card').first().click()
    await page.waitForTimeout(600)
  })
  await step('5b-report', async () => {
    await page.getByRole('button', { name: /^Report or block/ }).click()
    await page.getByRole('radio', { name: /Harassment/ }).click()
    await page.waitForTimeout(300)
  })
  await step('6-find-courts', async () => {
    await closeSheets(page)
    await page.getByRole('tab', { name: 'Courts' }).click()
    await page.waitForTimeout(500)
  })
  await step('7-mycourt', () => tab(page, 'MyCourt'))
  await step('7b-handover', async () => {
    await page.getByRole('button', { name: 'Hand over team' }).click()
    await page.getByRole('radio').first().click()
    await page.locator('.handover').scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
  })
  await step('8-chats', async () => {
    await page.getByRole('button', { name: 'Cancel' }).click()
    await tab(page, 'Chat')
  })
  await step('9-chat-ben', async () => {
    await page.locator('.thread-item', { hasText: ben.name.split(' ')[0] }).first().click()
    await page.waitForTimeout(600)
  })
  await step('9b-chat-report', async () => {
    await page.getByRole('button', { name: /^Report or block/ }).click()
    await page.waitForTimeout(400)
  })
  await step('9c-chat-filtered', async () => {
    await page.keyboard.press('Escape') // the report sheet, not the chat
    await page.getByRole('textbox', { name: /^Message / }).fill('just kys')
    await page.waitForTimeout(300)
  })
  await step('10-chat-group', async () => {
    await closeSheets(page)
    await page.locator('.thread-item', { hasText: 'Showcase leads' }).first().click()
    await page.waitForTimeout(600)
  })

  for (const e of errors)
    findings.set(`fail|page error|${e}`, { level: 'fail', kind: 'page error', what: e, where: new Set([at]) })
  await ctx.close()
}

// ------------------------------------------------------------------- the run

rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
await bootServer(dbUrl, 'visual')
let ok = false
try {
  const { maya, ben } = await seed()
  browser = await webkit.launch({ headless: !process.env.HEADED })
  for (const device of DEVICES) for (const theme of THEMES) await walk(device, theme, maya, ben)

  const list = [...findings.values()].sort((a, b) => (a.level === b.level ? a.kind.localeCompare(b.kind) : a.level === 'fail' ? -1 : 1))
  for (const f of list) {
    const where = [...f.where]
    console.log(`${f.level === 'fail' ? 'FAIL' : 'warn'}  ${f.kind}: ${f.what}  [${where.slice(0, 3).join(', ')}${where.length > 3 ? ` +${where.length - 3}` : ''}]`)
  }
  const fails = list.filter((f) => f.level === 'fail').length
  console.log(`\n${shots} screenshots in ${OUT}/ · ${fails} failures · ${list.length - fails} warnings`)
  ok = fails === 0
} catch (err) {
  console.log(`HARNESS ERROR: ${(err as Error).message}`)
} finally {
  await cleanup()
  await stopServer()
}
process.exit(ok ? 0 : 1)
