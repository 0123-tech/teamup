import { useEffect, useState } from 'react'

interface NewsItem {
  title: string
  blurb: string
  date: string
  url: string
}

/**
 * Sample headlines shown when the live feed isn't reachable (local dev, or
 * the feed is down). Production uses the /api/news Vercel function, which
 * proxies the real UCI News RSS server-side. Clearly labeled either way.
 */
const SAMPLE_NEWS: NewsItem[] = [
  {
    title: 'Undergrad research grants open for winter',
    blurb: 'UROP is funding student projects up to $1,000. Proposals due end of month.',
    date: 'Act by Oct 31',
    url: 'https://urop.uci.edu',
  },
  {
    title: 'Campuswide case competition announced',
    blurb: 'Cross-school teams encouraged. Info session next week at the Merage School.',
    date: 'This week',
    url: 'https://news.uci.edu',
  },
  {
    title: 'Student media crews wanted for winter productions',
    blurb: 'The film co-op is staffing three shorts. All experience levels, all majors.',
    date: 'This week',
    url: 'https://news.uci.edu',
  },
  {
    title: 'Free LinkedIn headshots at the career fair',
    blurb: 'Professional photographers at the Student Center, first come first served.',
    date: 'Oct 23',
    url: 'https://news.uci.edu',
  },
]

export function NewsBlock() {
  const [items, setItems] = useState<NewsItem[]>(SAMPLE_NEWS)
  const [live, setLive] = useState(false)

  useEffect(() => {
    // Live headlines come from our own /api/news proxy (see api/news.ts) —
    // news.uci.edu blocks browser CORS, so the server fetches the RSS.
    // Local dev has no /api, so the labeled samples show instead.
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => ctrl.abort(), 4000)
    fetch('/api/news', { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('no proxy'))))
      .then((data: { items: NewsItem[] }) => {
        if (data.items?.length > 0 && data.items[0].title) {
          setItems(data.items)
          setLive(true)
        }
      })
      .catch(() => {
        /* dev or feed down: keep the labeled samples */
      })
      .finally(() => window.clearTimeout(timer))
    return () => {
      ctrl.abort()
      window.clearTimeout(timer)
    }
  }, [])

  return (
    <section className="news-zone" aria-labelledby="news-h">
      <div className="news-head">
        <h2 id="news-h">Campus bulletin</h2>
        <span className="news-src">{live ? 'live · UCI News' : 'sample items'}</span>
      </div>
      <ul className="news-list">
        {items.map((n) => (
          <li key={n.title}>
            <a className="news-item" href={n.url} target="_blank" rel="noreferrer">
              <span className="news-item-text">
                <strong>{n.title}</strong>
                <span>{n.blurb}</span>
              </span>
              <span className="news-date">{n.date}</span>
            </a>
          </li>
        ))}
      </ul>
      {!live && (
        <p className="news-note">
          Live UCI News needs a small server proxy for the RSS feed. These are placeholders.
        </p>
      )}
    </section>
  )
}
