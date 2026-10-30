/**
 * Tiny server-side proxy for the UCI News RSS feed (news.uci.edu blocks
 * browser CORS, so the client can't fetch it directly). Vercel serves this
 * at /api/news; when it can't be reached the bulletin renders nothing rather
 * than stand-in headlines — invented campus news is worse than none.
 */
export default async function handler(_req: unknown, res: {
  setHeader: (k: string, v: string) => void
  status: (n: number) => { json: (b: unknown) => void }
}) {
  try {
    const r = await fetch('https://news.uci.edu/feed/', {
      headers: { 'user-agent': 'TeamUp tester (student project)' },
    })
    const xml = await r.text()
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 4).map((m) => {
      const block = m[1]
      const pick = (tag: string) =>
        (block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`))?.[1] ?? '')
          .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
          .replace(/<[^>]+>/g, '')
          .replace(/&#0?39;/g, "'")
          .replace(/&#8217;/g, '’')
          .replace(/&amp;/g, '&')
          .replace(/&quot;/g, '"')
          .replace(/&#8220;|&#8221;/g, '"')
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
    res.setHeader('cache-control', 's-maxage=3600, stale-while-revalidate=86400')
    res.status(200).json({ items })
  } catch {
    res.status(502).json({ items: [] })
  }
}
