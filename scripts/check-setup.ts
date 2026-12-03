/**
 * Drives the profile setup screen in a real browser. `npm run check:setup`
 *
 * Needs a running server (`npm run dev:api`) and writes to whichever database
 * it is pointed at. It signs up its own throwaway account and deletes it.
 *
 * This exists because profile setup had NO coverage at all, and it was
 * rewritten wholesale — 974 lines, every control new. `check:api` proves the
 * endpoints, `check:ui` proves Home's controls, and neither one ever opened
 * this screen beyond asserting that the sheet appears.
 *
 * What that hid: `completedClasses` wrote correctly and `loadUsers` never
 * selected it, so the rows went into Postgres and nothing brought them back.
 * The field reopened empty and looked like it had failed to save. That is the
 * `openToJoin` bug for the second time, so the shape of this check follows
 * CLAUDE.md's rule for it — seed a full profile through the API, then assert
 * every field READS BACK onto the screen, stage by stage, and still survives
 * a save.
 *
 * It asserts the stored value against what the UI shows, which is why it
 * catches mapping bugs a typecheck cannot: `year` is stored '3rd year' and
 * displayed 'Third year', `commitment` is 3 and displayed 'Serious', and a
 * style axis of 0.8 has to light up the SECOND answer, not the first.
 *
 *   BASE=https://… npm run check:setup   to run it against a deployment
 */
import { createHash } from 'node:crypto'
import { neon } from '@neondatabase/serverless'
import { selfHost } from './lib/server.ts'
import { devices, webkit } from 'playwright'
await selfHost()
const BASE = (process.env.BASE ?? 'http://127.0.0.1:3000').replace(/\/$/, '')
const db = neon(process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL!)
const out: {ok:boolean;label:string;detail:string}[] = []
const chk = (label:string, ok:boolean, detail='') => out.push({ok,label,detail})

const EMAIL = `rb-${Math.random().toString(36).slice(2,8)}@uci.edu`, CODE='424242'
await db.query(`insert into email_codes (email,code_hash,expires_at,attempts,sent_at)
 values ($1,$2,now()+interval '10 minutes',0,now()) on conflict (email) do update
 set code_hash=excluded.code_hash,expires_at=excluded.expires_at,attempts=0`,
 [EMAIL, createHash('sha256').update(`${EMAIL}:${CODE}`).digest('hex')])
const { user, token } = await (await fetch(`${BASE}/api/auth`,{method:'POST',
 headers:{'content-type':'application/json'},
 body:JSON.stringify({name:'Read Back',email:EMAIL,code:CODE})})).json() as any

const PROFILE = {
  name:'Read Back', year:'3rd year', major:'Mechanical Engineering',
  bio:'Bridge builder.', matchOnYear:false,
  skills:[{name:'CAD',level:3},{name:'Statics',level:2}],
  desiredRoles:['Builder','Analyst'], commitment:3, lookingFor:'A hackathon crew',
  style:[0.8,0.2,0.8,0.2,0.8],
  classes:[{code:'ICS 162',visible:true}],
  completedClasses:['ICS 31','WRITING 39B'], clubs:['Hack at UCI'],
}
const r = await fetch(`${BASE}/api/profile`,{method:'PATCH',
  headers:{'content-type':'application/json',authorization:`Bearer ${token}`},
  body:JSON.stringify(PROFILE)})
chk('seeding a full profile via the API succeeds', r.ok, `${r.status}`)

const b = await webkit.launch()
const ctx = await b.newContext({ ...devices['iPhone 14 Pro'] })
await ctx.addInitScript((t:string)=>{try{localStorage.setItem('teamup.session',t)}catch{}}, token)
const page = await ctx.newPage()
const errs:string[] = []
page.on('pageerror', e => errs.push(e.message))
await page.goto(BASE,{waitUntil:'domcontentloaded'})
await page.waitForSelector('.screen.home',{timeout:60_000})
await page.waitForTimeout(1200)

// open the redesigned setup in edit mode, via Settings
await page.locator('.me-button').click(); await page.waitForTimeout(800)
await page.locator('.settings-profile').first().click()
await page.waitForTimeout(1500)
const opened = (await page.locator('.setup-overlay').count()) > 0
chk('the setup sheet opens from Settings', opened)
if (!opened) {
  for (const c of out) console.log(`${c.ok?'PASS':'FAIL'}  ${c.label}${c.detail?`  [${c.detail}]`:''}`)
  console.log('\nsheet never opened — aborting the walk'); await b.close()
  await db`delete from users where id=${user.id}`; process.exit(1)
}
// editMode opens on the first gap; walk back to stage 0 so the order is known
for (let i = 0; i < 4; i++) {
  const back = page.locator('.bottom-nav button', { hasText: 'Back' }).first()
  if (await back.isEnabled().catch(() => false)) { await back.click(); await page.waitForTimeout(500) } else break
}

const txt = async (sel:string) => (await page.locator(sel).first().innerText().catch(()=>'')).trim()
const val = async (sel:string) => await page.locator(sel).first().inputValue().catch(()=>'')
const all = async (sel:string) => (await page.locator(sel).allInnerTexts()).map(s=>s.trim().split('\n')[0])
const next = async () => { await page.locator('.bottom-nav button', {hasText:/Continue|Finish|Save/}).last().click(); await page.waitForTimeout(700) }

// ---- stage 0
chk('name reads back', (await val('.form-card input')) === 'Read Back', await val('.form-card input'))
chk("year reads back as the UI's own label", (await txt('.pill-grid button.selected')).startsWith('Third year'), await txt('.pill-grid button.selected'))
chk('major reads back', (await txt('.selected-value b')) === 'Mechanical Engineering', await txt('.selected-value b'))
chk('bio reads back', (await val('.form-card textarea')) === 'Bridge builder.', await val('.form-card textarea'))
// the redesign's Toggle is a button[role=switch], not a hidden checkbox
const sw = page.locator('.preference-row [role="switch"]').first()
chk('matchOnYear=false reads back as OFF',
  (await sw.getAttribute('aria-checked')) === 'false', `aria-checked=${await sw.getAttribute('aria-checked')}`)

// ---- the colour tile is the persisted `gen:<hue>` photoUrl, not local state
const swatches = page.locator('.colors button')
chk('the colour tiles are the hues Avatar actually draws', (await swatches.count()) === 7, `${await swatches.count()} tiles`)
await swatches.nth(3).click()        // AVATAR_HUES[3] === 262
await page.waitForTimeout(400)
chk('picking a colour marks it chosen', (await swatches.nth(3).getAttribute('aria-pressed')) === 'true')

// ---- stage 1
await next()
const skillNames = await all('.skill-row > div > b')
chk('skills read back', skillNames.includes('CAD') && skillNames.includes('Statics'), skillNames.join(','))
chk('skill LEVEL reads back (CAD=3)',
  (await page.locator('.skill-row', {hasText:'CAD'}).first().locator('.levels button.filled').count()) === 3)
// A skill found by search usually lives in an area folded away under "More
// areas", so once the search clears it was only in the list at the very
// bottom and looked like it hadn't been added. This came back once already.
const skillSearch = page.getByLabel('Search skills')
await skillSearch.fill('lab res')
await page.locator('.skill-options button', {hasText:'Lab Research'}).first().click()
await skillSearch.fill('')
chk('a skill picked through search stays in view after the search clears',
  (await page.locator('.own-skills').innerText().catch(() => '')).includes('Lab Research'))
await page.locator('.own-skills button', {hasText:'Lab Research'}).click()  // undo: the save below expects two

// ---- stage 2
await next()
const rolesSel = await all('.role-grid button.selected b')
chk('roles read back', rolesSel.includes('Builder') && rolesSel.includes('Analyst'), rolesSel.join(','))
chk('commitment reads back (3 = Serious)', (await txt('.commitment-grid button.selected b')) === 'Serious', await txt('.commitment-grid button.selected b'))
chk('lookingFor reads back', (await val('.team-layout input')) === 'A hackathon crew', await val('.team-layout input'))
chk('style quiz answer reads back (0.8 -> second option)',
  (await txt('.choice-grid button.selected b')) === 'Figure it out', await txt('.choice-grid button.selected b'))

// ---- stage 3
await next()
// Completed coursework is no longer asked for: nobody wants to list every
// course they have taken, and current classes are what a team forms around.
// The rows are NOT deleted, though — the save below still expects both of
// them, which is what proves setup leaves the field alone rather than
// wiping it by sending an empty list.
chk('completed coursework is not asked for', !(await page.locator('.campus-layout').innerText()).includes('Completed'))
const cls = await all('.campus-class b')
chk('current classes read back', cls.includes('ICS 162'), cls.join(','))
const pageText = await page.locator('.campus-layout').innerText()
chk('clubs read back', pageText.includes('Hack at UCI'))
// the picker searches UCI's registry (src/data/clubs.ts), and by the name
// students actually use, not only the registered one
await page.getByLabel('Search clubs').fill('AI@UCI')
const clubHit = page.locator('.campus-suggestions button', {hasText:'Artificial Intelligence at UCI'})
await clubHit.first().waitFor({timeout:5000}).catch(() => {})
chk('club search finds AI@UCI by its nickname', (await clubHit.count()) > 0)
await page.getByLabel('Search clubs').fill('')

// ---- appearance: applies on tap, and survives a reload (it's per device)
await page.locator('.appearance button.dark').click()
await page.waitForTimeout(300)
chk('choosing Dark applies it immediately',
  (await page.evaluate('document.documentElement.dataset.theme')) === 'dark')
await page.locator('.appearance button.light').click()
await page.waitForTimeout(300)
chk('choosing Light puts it back',
  (await page.evaluate('document.documentElement.dataset.theme')) === 'light')

// ---- change something and save
await page.locator('.bottom-nav button', {hasText:/Finish|Save/}).last().click()
await page.waitForTimeout(2500)
const after = await (await fetch(`${BASE}/api/auth`,{headers:{authorization:`Bearer ${token}`}})).json() as any
const u = after.user
chk('saving preserves the whole profile — nothing dropped',
  u.name==='Read Back' && u.year==='3rd year' && u.major==='Mechanical Engineering' &&
  u.bio==='Bridge builder.' && u.matchOnYear===false && u.commitment===3 &&
  u.lookingFor==='A hackathon crew' && u.skills?.length===2 &&
  (u.desiredRoles??[]).length===2 && (u.completedClasses??[]).length===2 &&
  (u.classes??[]).length===1 && (u.clubs??[]).length===1,
  JSON.stringify({name:u.name,year:u.year,major:u.major,matchOnYear:u.matchOnYear,commitment:u.commitment,skills:u.skills?.length,roles:(u.desiredRoles??[]).length,done:(u.completedClasses??[]).length,classes:(u.classes??[]).length,clubs:(u.clubs??[]).length,style:u.style}))
chk('the chosen colour PERSISTS as gen:<hue>, so it shows everywhere',
  u.photoUrl === 'gen:262', JSON.stringify(u.photoUrl))

// reopen and confirm the screen agrees with the stored value
await page.locator('.settings-profile').first().click()
await page.waitForTimeout(1500)
for (let i = 0; i < 4; i++) {
  const back = page.locator('.bottom-nav button', { hasText: 'Back' }).first()
  if (await back.isEnabled().catch(() => false)) { await back.click(); await page.waitForTimeout(500) } else break
}
chk('the chosen colour reads back after a save and reopen',
  (await page.locator('.colors button').nth(3).getAttribute('aria-pressed')) === 'true')

chk('the style axes survive a save', JSON.stringify(u.style)===JSON.stringify([0.8,0.2,0.8,0.2,0.8]), JSON.stringify(u.style))
chk('no uncaught page errors', errs.length===0, errs.join(' | '))

await b.close()
await db`delete from users where id=${user.id}`
await db.query('delete from email_codes where email=$1',[EMAIL])
for (const c of out) console.log(`${c.ok?'PASS':'FAIL'}  ${c.label}${c.detail?`  [${c.detail}]`:''}`)
const f = out.filter(c=>!c.ok).length
console.log(`\n${out.length-f}/${out.length} passed`)
