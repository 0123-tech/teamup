import { useMemo } from 'react'
import { clusterOf } from '../data/domains'
import { OPPORTUNITIES } from '../data/seed'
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
 * Tailored opportunities. HONESTY RULES: every listing is preview/seed data
 * and says so on the card; only genuinely real, publicly available student
 * offers with verified links (`real: true`) get a working Claim link-out.
 * Nothing ever fakes a completed transaction — there is no "Claimed" state.
 * Real listings will come from partnered clubs/vendors or a curation tool.
 */
export function Opportunities() {
  const { state } = useStore()
  const cluster = clusterOf(state.me)

  const items = useMemo(() => {
    const mine = cluster ? OPPORTUNITIES.filter((o) => o.clusters.includes(cluster.id)) : []
    const general = OPPORTUNITIES.filter((o) => o.clusters.length === 0 && !mine.includes(o))
    const rest = OPPORTUNITIES.filter((o) => !mine.includes(o) && !general.includes(o))
    return [...mine, ...general, ...rest].slice(0, 6)
  }, [cluster])

  return (
    <section className="opps-zone" aria-labelledby="opps-h">
      <div className="opps-head">
        <h2 id="opps-h">Opportunities</h2>
        <span className="opps-sub">
          {cluster ? `picked for ${state.me.major}` : 'around campus'}
        </span>
      </div>
      <p className="opps-preview-note">
        Preview listings. Real perks will come from partnered clubs and vendors.
      </p>
      <div className="opps-grid">
        {items.map((o, i) => (
          <article
            key={o.id}
            className={`opp-card enter type-${o.type}`}
            style={{ ['--i' as string]: i }}
          >
            <header className="opp-top">
              <span className="opp-type">{TYPE_LABELS[o.type]}</span>
              <span className="opp-badges">
                {o.value && <span className="opp-value">{o.value}</span>}
                {o.real ? (
                  <span className="opp-real">Real student offer</span>
                ) : (
                  <span className="opp-sample">Sample</span>
                )}
              </span>
            </header>
            <h3>{o.title}</h3>
            <p className="opp-org">{o.org}</p>
            <p className="opp-desc">{o.description}</p>
            <footer className="opp-foot">
              {o.when && <span className="opp-when">{o.when}</span>}
              {o.url ? (
                <a className="opp-cta link" href={o.url} target="_blank" rel="noreferrer">
                  {o.real ? o.cta : 'Learn more'} ↗
                </a>
              ) : (
                <button className="opp-cta" disabled title="Sample listing — not claimable">
                  Sample listing
                </button>
              )}
            </footer>
          </article>
        ))}
      </div>
    </section>
  )
}
