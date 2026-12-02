/**
 * Club search for profile setup. The list itself is src/data/clubs.ts
 * (ZotSpot's registry, ~770 names), imported lazily so it isn't in the main
 * bundle.
 *
 * Registry names are formal ("Women in Information and Computer Sciences")
 * and students search by what the club calls itself ("WICS", "AI@UCI").
 * Names that carry their acronym in brackets already match; ALIASES covers
 * the ones that don't, and must point at an exact registry name.
 */
export const ALIASES: Record<string, string> = {
  'ai@uci': 'Artificial Intelligence at UCI',
  'ai at uci': 'Artificial Intelligence at UCI',
  wics: 'Women in Information and Computer Sciences',
  vgdc: 'Video Game Development Club',
  hackuci: 'Hack at UCI',
  'hack uci': 'Hack at UCI',
  swe: 'Society of Women Engineers',
  fada: 'FADA Film Arts Drama Alliance Network at UCI',
  ctc: 'Commit the Change',
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9@&]+/g, ' ').trim()

/** Best matches first: alias, then name start, then a word start, then anywhere. */
export function searchClubs(all: string[], query: string, exclude: string[] = [], limit = 6): string[] {
  const q = norm(query)
  if (!q) return []
  const skip = new Set(exclude)
  const scored: [number, string][] = []
  const alias = Object.entries(ALIASES).filter(([k]) => norm(k).startsWith(q)).map(([, v]) => v)
  for (const name of all) {
    if (skip.has(name)) continue
    const n = norm(name)
    const score = alias.includes(name) ? 0
      : n.startsWith(q) ? 1
      : (' ' + n).includes(' ' + q) ? 2
      : n.includes(q) ? 3
      : -1
    if (score >= 0) scored.push([score, name])
  }
  return scored.sort((a, b) => a[0] - b[0] || a[1].length - b[1].length).slice(0, limit).map(([, n]) => n)
}
