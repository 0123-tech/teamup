/**
 * What TeamUp won't let anyone post. Shared by the API (which enforces it)
 * and the client (which only says so sooner).
 *
 * Two tiers, because the places text goes aren't alike:
 *
 *   'chat'    slurs and "kill yourself". Chats are between people who chose
 *             to talk, and students swear; blocking "fuck" in a DM would make
 *             the app feel like a school filter and teach people to misspell.
 *   'public'  the above plus strong profanity and sexual terms. Names, bios,
 *             team names and blurbs are shown to the whole campus, to people
 *             who never opted in to anything.
 *
 * The App Store asks for a way to filter objectionable content (guideline
 * 1.2) alongside report and block. This is that filter; reports and blocks
 * catch what a word list never will (tone, threats, spam).
 *
 * Matching is per WORD, not per substring, so innocent words that happen to
 * contain a bad one pass: Scunthorpe, cocktail, assassin, raccoon, Dickens,
 * shiitake, class. Only terms that never occur inside an ordinary word are
 * matched anywhere (`anywhere: true`), which is what catches compounds.
 *
 * It also undoes the usual disguises: leetspeak (f4gg0t), repeated letters
 * (fuuuuck), separators (f.u.c.k, f u c k) and accents.
 */

export type Tier = 'chat' | 'public'

interface Term {
  word: string
  /** safe to match inside other words: it's in no ordinary English word */
  anywhere?: boolean
}

/** never allowed, anywhere */
const SLURS: Term[] = [
  { word: 'nigger', anywhere: true },
  { word: 'nigga', anywhere: true },
  { word: 'faggot', anywhere: true },
  { word: 'fag' },
  { word: 'tranny', anywhere: true },
  { word: 'retard' },
  { word: 'spic' },
  { word: 'chink' },
  { word: 'kike' },
  { word: 'gook' },
  { word: 'coon' },
  { word: 'wetback', anywhere: true },
  { word: 'beaner' },
  { word: 'towelhead', anywhere: true },
  { word: 'raghead', anywhere: true },
  { word: 'paki' },
  { word: 'shemale', anywhere: true },
  { word: 'kys' },
]

/** never allowed anywhere: whole phrases, matched on the normalised words */
const PHRASES = ['kill yourself', 'kill urself']

/** allowed in a chat, not where the whole campus reads it */
const PROFANITY: Term[] = [
  { word: 'fuck', anywhere: true },
  { word: 'shit' },
  { word: 'bitch', anywhere: true },
  { word: 'cunt' },
  { word: 'cock' },
  { word: 'pussy' },
  { word: 'asshole', anywhere: true },
  { word: 'bastard' },
  { word: 'whore', anywhere: true },
  { word: 'slut' },
  // not `anywhere`: Pornchai and Pornsak are common Thai first names
  { word: 'porn' },
  { word: 'porno' },
  { word: 'pornography' },
  { word: 'dildo', anywhere: true },
  { word: 'blowjob', anywhere: true },
  { word: 'handjob', anywhere: true },
]

/**
 * Endings that keep a word the same word: retard → retarded, slut → sluts.
 * No plain 'y': spic + y is "spicy".
 */
const SUFFIXES = ['', 's', 'es', 'ed', 'ing', 'er', 'ers', 'ies', 'z', 'ty', 'head', 'face']

/** ordinary words an `anywhere` term happens to sit inside */
const ALLOWED = new Set(['snigger', 'sniggers', 'sniggered', 'sniggering'])

const LEET: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '!': 'i',
  '|': 'i',
  '3': 'e',
  '4': 'a',
  '@': 'a',
  '5': 's',
  $: 's',
  '7': 't',
  '+': 't',
  '8': 'b',
  '9': 'g',
}

/** lower case, accents off, leetspeak undone, runs of 3+ letters squeezed to 2 */
function normalise(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    // '!' and '|' only between letters, so "yourself!!" stays "yourself";
    // the rest when touching a letter, so "ICS 33" stays digits
    // (no lookbehind: it's a syntax error on iOS before 16.4)
    .replace(/[0-9!|@$+]/g, (c, i: number, all: string) => {
      const before = /[a-z]/.test(all[i - 1] ?? '')
      const after = /[a-z]/.test(all[i + 1] ?? '')
      const swap = c === '!' || c === '|' ? before && after : before || after
      return swap ? (LEET[c] ?? c) : c
    })
    .replace(/([a-z])\1{2,}/g, '$1$1')
}

/**
 * The words in it, plus the spelled-out ones put back together:
 * "f u c k" and "f.u.c.k" are runs of single letters, rejoined.
 */
function wordsOf(text: string): string[] {
  const tokens = normalise(text).split(/[^a-z]+/).filter(Boolean)
  const words = [...tokens]
  let run = ''
  for (const t of [...tokens, '']) {
    if (t.length === 1) run += t
    else {
      if (run.length > 2) words.push(run)
      run = ''
    }
  }
  return words
}

/**
 * Each letter may repeat (fuuuck), but a doubled letter must stay doubled:
 * that is what keeps "coon" off "con" and "nigger" off "Niger".
 */
const lettersOf = (word: string) => [...word].map((c) => `${c}+`).join('')
const compiled = new Map<Term, RegExp>()
function patternOf(term: Term): RegExp {
  let re = compiled.get(term)
  if (!re) {
    const body = lettersOf(term.word)
    re = term.anywhere
      ? new RegExp(body)
      : new RegExp(`^${body}(?:${SUFFIXES.map((e) => [...e].map((c) => `${c}+`).join('')).join('|')})$`)
    compiled.set(term, re)
  }
  return re
}
const hits = (word: string, term: Term) => !ALLOWED.has(word) && patternOf(term).test(word)

/** the first thing that isn't allowed in this tier, or null */
export function findBlocked(text: string, tier: Tier): string | null {
  if (!text) return null
  const words = wordsOf(text)
  const terms = tier === 'public' ? [...SLURS, ...PROFANITY] : SLURS
  for (const w of words) for (const t of terms) if (hits(w, t)) return t.word
  const flat = ` ${normalise(text).split(/[^a-z]+/).filter(Boolean).join(' ')} `
  for (const p of PHRASES) if (flat.includes(` ${p} `)) return p
  return null
}

export const BLOCKED_MESSAGE = 'That includes language TeamUp doesn’t allow. Edit it and try again.'
