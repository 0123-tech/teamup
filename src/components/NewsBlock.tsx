import { useEffect, useState } from 'react'
import { API_BASE } from '../api/client'

/**
 * The feed's description arrives cut at a fixed length, usually mid-word
 * ("…for distinguished service to stud"). End on a whole word and say so.
 */
const tidy = (blurb: string) =>
  blurb.length < 138 ? blurb : `${blurb.slice(0, blurb.lastIndexOf(' ')).replace(/[\s,;:.]+$/, '')}…`

interface NewsItem {
  title: string
  blurb: string
  date: string
  url: string
}

export function NewsBlock() {
  /**
   * Real UCI headlines or none at all.
   *
   * There used to be four hand-written placeholder stories here, shown
   * whenever the feed was unreachable — invented campus news, which is the
   * one kind of content that must never be made up, labelled or not.
   */
  const [items, setItems] = useState<NewsItem[]>([])
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    // Headlines come from our own /api/news proxy (see api/news.ts) —
    // news.uci.edu blocks browser CORS, so the server fetches the RSS.
    const ctrl = new AbortController()
    // 8s: the first request to a cold function plus a slow RSS host ran past 4
    const timer = window.setTimeout(() => ctrl.abort(), 8000)
    // API_BASE, not a bare '/api/news': in the iOS app a relative URL resolves
    // against the app bundle (capacitor://localhost) and never reaches us
    fetch(`${API_BASE}/api/news`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('no proxy'))))
      .then((data: { items: NewsItem[] }) => {
        if (data.items?.length > 0 && data.items[0].title) setItems(data.items)
        else setFailed(true)
      })
      .catch(() => setFailed(true))
      .finally(() => window.clearTimeout(timer))
    return () => {
      ctrl.abort()
      window.clearTimeout(timer)
    }
  }, [])

  // nothing yet and nothing failed = still loading; render no empty shell
  if (items.length === 0 && !failed) return null

  return (
    <section className="news-zone" aria-labelledby="news-h">
      <div className="news-head">
        <h2 id="news-h">Campus bulletin</h2>
        {items.length > 0 && <span className="news-src">live · UCI News</span>}
      </div>
      <ul className="news-list">
        {items.map((n) => (
          <li key={n.title}>
            <a className="news-item" href={n.url} target="_blank" rel="noreferrer">
              <span className="news-item-text">
                <strong>{n.title}</strong>
                <span>{tidy(n.blurb)}</span>
              </span>
              <span className="news-date">{n.date}</span>
            </a>
          </li>
        ))}
      </ul>
      {failed && items.length === 0 && (
        <p className="news-note">UCI News isn&apos;t reachable right now.</p>
      )}
    </section>
  )
}
