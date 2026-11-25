import { useMemo } from 'react'
import { clusterOf } from '../data/domains'
import { useStore } from '../state/store'
import type { Opportunity } from '../types'

const TYPE_LABELS: Record<Opportunity['type'], string> = {
  perk: 'Perk',
  club: 'Club',
  workshop: 'Workshop',
  competition: 'Competition',
  info: 'Info session',
}

/**
 * Opportunities: perks, programs and deadlines from the curated catalog
 * (db/opportunities.ts, served by GET /api/events). Every listing is real and
 * links to the provider's own page, which is where anything is claimed: this
 * card never pretends a transaction happened.
 *
 * Your field first, then all-campus, then the rest, all of them: the bell
 * can point at any listing in your reach, so none may be cut off here. An
 * empty catalog hides the section rather than showing a placeholder.
 */
export function Opportunities() {
  const { state } = useStore()
  const cluster = clusterOf(state.me)

  const all = state.opportunities
  const items = useMemo(() => {
    const mine = cluster ? all.filter((o) => o.clusters.includes(cluster.id)) : []
    const general = all.filter((o) => o.clusters.length === 0 && !mine.includes(o))
    const rest = all.filter((o) => !mine.includes(o) && !general.includes(o))
    return [...mine, ...general, ...rest]
  }, [all, cluster])
  if (items.length === 0) return null

  return (
    <section className="opps-zone" aria-labelledby="opps-h">
      <div className="opps-head">
        <h2 id="opps-h">Opportunities</h2>
        <span className="opps-sub">
          {cluster ? `picked for ${state.me.major}` : 'around campus'}
        </span>
      </div>
      <div className="opps-grid">
        {items.map((o, i) => (
          <article
            key={o.id}
            id={`opp-${o.id}`}
            className={`opp-card enter type-${o.type}`}
            style={{ ['--i' as string]: i }}
          >
            <header className="opp-top">
              <span className="opp-type">{TYPE_LABELS[o.type]}</span>
              <span className="opp-badges">
                {o.value && <span className="opp-value">{o.value}</span>}
              </span>
            </header>
            <h3>{o.title}</h3>
            <p className="opp-org">{o.org}</p>
            <p className="opp-desc">{o.description}</p>
            <footer className="opp-foot">
              {o.when && <span className="opp-when">{o.when}</span>}
              <a className="opp-cta link" href={o.url} target="_blank" rel="noreferrer">
                {o.cta} ↗
              </a>
            </footer>
          </article>
        ))}
      </div>
    </section>
  )
}
