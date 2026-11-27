import { route } from './_lib/http.js'

/**
 * Tiny server-side proxy for the UCI News RSS feed (news.uci.edu blocks
 * browser CORS, so the client can't fetch it directly). Vercel serves this
 * at /api/news; when it can't be reached the bulletin renders nothing rather
 * than stand-in headlines — invented campus news is worse than none.
 */
export default route({
  // through route() like every other function, for its CORS headers: the iOS
  // app calls from capacitor://localhost, and without them the browser layer
  // refuses the answer, so the bulletin said "not reachable" on every phone
  GET: async (_req, res) => {
    try {
      const r = await fetch('https://news.uci.edu/feed/', {
        headers: { 'user-agent': 'TeamUp tester (student project)' },
      })
      const xml = await r.text()
      const items = parse(xml)
      res.setHeader('cache-control', 's-maxage=3600, stale-while-revalidate=86400')
      return { items }
    } catch {
      res.status(502).json({ items: [] })
      return undefined
    }
  },
})

function parse(xml: string) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 4).map((m) => {
      const block = m[1]
      const pick = (tag: string) =>
        (block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`))?.[1] ?? '')
          .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
          .replace(/<[^>]+>/g, '')
          // every numeric entity (&#38; &#8217; &#x2014; ...), not a hand-kept list:
          // "&#38;" was reaching the app as literal text
          .replace(/&#(\d+);/g, (_m: string, n: string) => String.fromCodePoint(Number(n)))
          .replace(/&#x([0-9a-f]+);/gi, (_m: string, n: string) => String.fromCodePoint(parseInt(n, 16)))
          .replace(/&amp;/g, '&')
          .replace(/&quot;/g, '"')
          .trim()
      return {
        title: pick('title'),
        blurb: pick('description').slice(0, 140),
        date: new Date(pick('pubDate') || Date.now()).toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
        }),
        url: pick('link') || 'https://news.uci.edu',
      }
    })
}
