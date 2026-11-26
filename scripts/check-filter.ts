/**
 * The content filter, both ways. `npm run check`
 *
 * A filter that misses a slur is a gap; a filter that blocks "Scunthorpe",
 * a Thai first name or "pros and cons" is a bug that tells a real student
 * their name is obscene. Both lists matter equally.
 */
import { findBlocked } from '../src/logic/content-filter'

const checks: { label: string; ok: boolean; detail: string }[] = []
const chk = (label: string, ok: boolean, detail = '') => checks.push({ label, ok, detail })

const caught = (tier: 'chat' | 'public', texts: string[]) => texts.filter((t) => !findBlocked(t, tier))
const passed = (tier: 'chat' | 'public', texts: string[]) => texts.filter((t) => findBlocked(t, tier))

let miss = caught('chat', [
  'you are a faggot',
  'f4gg0t',
  'N.I.G.G.E.R',
  'n i g g a',
  'niggggger',
  'what a retard',
  'stop being retarded',
  'kill yourself',
  'just kys',
  'KILL   YOURSELF!!',
  'wetbacks',
  'Ñigger',
])
chk('slurs are caught in chat, through leetspeak, spacing, repeats and accents', miss.length === 0, miss.join(' | '))

miss = caught('public', ['Fuck this class', 'fuuuuck', 'shitty team', 'motherfucker', 'dumbass bitch', 'f u c k', 'porn'])
chk('strong profanity is caught where the whole campus reads it', miss.length === 0, miss.join(' | '))

let wrong = passed('chat', ['this is fucking hard lol', 'shit, the demo broke', 'what the hell'])
chk('chats allow ordinary swearing between people who chose to talk', wrong.length === 0, wrong.join(' | '))

wrong = passed('public', [
  'Scunthorpe',
  'cocktail party',
  'Hancock',
  'peacock',
  'assassin',
  'class of 2027',
  'raccoon',
  'pros and cons',
  'Niger and Nigeria',
  'he sniggered',
  'spicy food',
  'shiitake',
  'fire retardant',
  'ritardando',
  'Dickens',
  'Pornchai Srisuk',
  'Classic Assignment',
  'Spice Girls',
  'Shitake? no, shiitake',
  'Analytics & Assessment',
  'ICS 33, 4th year, $500 prize',
  'Kyle Sato',
  'Van Dyke',
  'Paris',
])
chk('ordinary words, names and places pass', wrong.length === 0, wrong.map((w) => `${w} → ${findBlocked(w, 'public')}`).join(' | '))

let failed = 0
for (const { label, ok, detail } of checks) {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  [${detail}]` : ''}`)
}
console.log(`\n${checks.length - failed}/${checks.length} passed`)
process.exit(failed ? 1 : 0)
