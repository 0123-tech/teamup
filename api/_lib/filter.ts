import { BLOCKED_MESSAGE, findBlocked, type Tier } from '../../src/logic/content-filter.js'
import { badRequest } from './http.js'

/**
 * Refuse a request whose text the content filter blocks. The rules are in
 * src/logic/content-filter.ts; this only walks a body to find the text.
 *
 * Walks EVERY string, nested arrays and objects included (skills carry an
 * `evidence` line, classes a code), so a new free-text field is covered
 * without anyone remembering to add it here. The exception is a photo: a
 * data URL is 100k characters of base64, which spells out a short word now
 * and then purely by chance.
 */
const SKIP = new Set(['photoUrl', 'photo'])

function* strings(value: unknown, key = ''): Generator<[string, string]> {
  if (SKIP.has(key)) return
  if (typeof value === 'string') yield [key, value]
  else if (Array.isArray(value)) for (const v of value) yield* strings(v, key)
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) yield* strings(v, k)
  }
}

export function assertClean(body: unknown, tier: Tier): void {
  for (const [key, text] of strings(body)) {
    if (findBlocked(text, tier)) {
      // the field, so the client can point at it; never the word itself
      throw badRequest(BLOCKED_MESSAGE, key ? { [key]: BLOCKED_MESSAGE } : undefined)
    }
  }
}
