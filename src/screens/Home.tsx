import { useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { Avatar } from '../components/Avatar'
import { EventDetail } from '../components/EventDetail'
import {
  BookIcon,
  BriefcaseIcon,
  ChevronIcon,
  FlaskIcon,
  HeartIcon,
  MicIcon,
  PenIcon,
  UsersIcon,
  ZapIcon,
} from '../components/Icons'
import { NewsBlock } from '../components/NewsBlock'
import { Opportunities } from '../components/Opportunities'
import { ProfileSetup } from '../components/ProfileSetup'
import { SecuritySheet } from '../components/SecuritySheet'
import { SettingsSheet } from '../components/SettingsSheet'
import { clusterOf, POPULAR_SKILLS } from '../data/domains'
import { CLASS_CHIPS } from '../data/seed'
import { rankCandidates } from '../logic/matching'
import { profileStatus } from '../logic/profile'
import { useStore } from '../state/store'

const TYPE_ICONS: Record<string, ComponentType<{ size?: number }>> = {
  Hackathon: ZapIcon,
  'Case competition': BriefcaseIcon,
  'Art & design show': PenIcon,
  'Research symposium': FlaskIcon,
  'Pitch night': MicIcon,
  'Club fair': UsersIcon,
  'Service project': HeartIcon,
  'Engineering expo': BookIcon,
  'Health & nursing': HeartIcon,
}

/** reveal-on-scroll wrapper; instant under reduced motion */
function Reveal({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.classList.add('revealed')
      return
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add('revealed')
            io.unobserve(e.target)
          }
        }
      },
      { rootMargin: '0px 0px -60px 0px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return (
    <div ref={ref} className="reveal">
      {children}
    </div>
  )
}

/** overline + big title + a trailing action: the redesign's section header */
function SectionHead({
  overline,
  title,
  action,
  onAction,
}: {
  overline: string
  title: string
  action?: string
  onAction?: () => void
}) {
  return (
    <div className="section-head">
      <div>
        <span className="overline">{overline}</span>
        <h2 className="section-h">{title}</h2>
      </div>
      {action && onAction && (
        <button className="section-action" onClick={onAction}>
          {action} <ChevronIcon size={15} />
        </button>
      )}
    </div>
  )
}

/**
 * Home, in the layout of the Figma redesign, on nothing but real rows.
 *
 * The mock that came with that design hard-coded its content: nine students
 * with stock faces and invented match percentages, five teams, four news
 * items. Every one of those slots is filled here by something the database
 * actually knows:
 *
 *   people            ranked by src/logic/matching.ts over state.users
 *   events + counts   /api/events, where teamsForming is COUNTED from rosters
 *   the bulletin      /api/news, proxying news.uci.edu, or nothing at all
 *   profile progress  profileStatus(me)
 *   the stat strip    row counts and a sum, never a written-down figure
 *
 * Which makes the empty states matter more than they do in a mock. A thin
 * campus is a real state and has to read as "nobody is here yet", never as a
 * section that failed to load — so the people grid, the events band and the
 * teams block each say so in their own words, or hide.
 */
export function Home({ goFind }: { goFind: () => void }) {
  const {
    state,
    setScope,
    toggleOpenToJoin,
    toggleSaved,
    activeSpots,
    interestedInYou,
    deprioritized,
    dismissProfilePrompt,
  } = useStore()
  /** the step ProfileSetup should open on, or null when it's closed */
  const [editingProfile, setEditingProfile] = useState<number | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [securityOpen, setSecurityOpen] = useState(false)
  const [openEventId, setOpenEventId] = useState<string | null>(null)
  const [eventFilter, setEventFilter] = useState('For you')

  const homeCluster = clusterOf(state.me)
  const profile = profileStatus(state.me)
  const myClassCodes = state.me.classes.filter((c) => c.visible).map((c) => c.code)

  // Events in the user's field; general all-campus events when the field has
  // nothing. Never a CS default, and never events.slice(0, 3) — that array
  // starts with a hackathon, which would hero one in front of every
  // undeclared student regardless of what they are into.
  const forYou = useMemo(() => {
    if (!homeCluster) {
      const general = state.events.filter((e) => (e.domains ?? []).length === 0)
      return general.length > 0 ? general : state.events.slice(0, 2)
    }
    const mine = state.events.filter((e) => e.domains?.includes(homeCluster.id))
    if (mine.length > 0) return mine
    const general = state.events.filter((e) => (e.domains ?? []).length === 0)
    return general.length > 0 ? general : state.events.slice(0, 2)
  }, [state.events, homeCluster])

  /**
   * The mock's filter pills were decorative — four fixed labels that changed
   * nothing. These are built from the event types actually on campus, so
   * every pill has something behind it and none can promise results it has
   * none of. "For you" leads because it is the only one that reads the
   * profile.
   */
  const filters = useMemo(
    () => ['For you', ...[...new Set(state.events.map((e) => e.type))].sort()],
    [state.events],
  )

  const shownEvents = useMemo(
    () =>
      eventFilter === 'For you' ? forYou : state.events.filter((e) => e.type === eventFilter),
    [eventFilter, forYou, state.events],
  )

  // Teams forming, by event. The mock listed five invented ones; this is the
  // same shape over counted rosters, and it hides itself rather than print a
  // column of zeroes on a campus where nobody has started a team.
  const forming = useMemo(
    () =>
      state.events
        .filter((e) => e.teamsForming > 0)
        .sort((a, b) => b.teamsForming - a.teamsForming)
        .slice(0, 5),
    [state.events],
  )

  // People worth a look, ranked by the real algorithm
  const discover = useMemo(() => {
    const onMyTeam = activeSpots
      .map((sp) => sp.member?.userId)
      .filter((id): id is string => !!id)
    return rankCandidates(state.users, {
      viewer: state.me,
      exclude: onMyTeam,
      interestedInYou,
      deprioritized,
    }).slice(0, 6)
  }, [state, activeSpots, interestedInYou, deprioritized])

  const suggestedSkills = POPULAR_SKILLS.filter(
    (s) => !state.me.skills.some((k) => k.name === s),
  ).slice(0, 3)

  const openClass = (code: string) => {
    setScope({ kind: 'class', id: code })
    goFind()
  }

  /**
   * "Find a team for this event" scopes Find to it, and creates nothing. It
   * used to force court creation first, which was v1 logic leaking out:
   * browsing who else is going is what you do BEFORE deciding to start a
   * team, and plenty of people should never start one at all.
   */
  const findTeamFor = (id: string) => {
    setScope({ kind: 'event', id })
    goFind()
  }

  // "Oct 25" and "Oct 17-18" both occur, so the chip keeps whatever the day
  // part is rather than parsing a number out of it and quietly dropping the
  // second half of a two-day event
  const dayOf = (date: string) => date.replace(/^[A-Za-z]+\s*/, '') || date
  const monthOf = (date: string) => date.match(/^[A-Za-z]+/)?.[0]?.toUpperCase() ?? ''

  const featured = shownEvents[0]
  const rail = shownEvents.slice(1)
  const doneChecks = profile.checks.filter((c) => c.done).length
  const FeaturedIcon = featured ? (TYPE_ICONS[featured.type] ?? ZapIcon) : ZapIcon

  return (
    <div className="screen home figma-home">
      {/* ------------------------------------------------------------ hero */}
      <header className="screen-head hero">
        <div className="hero-copy">
          <span className="overline">
            <i aria-hidden="true" /> Made for Anteaters
          </span>
          <h1>
            Big ideas.
            <br />
            Better <em>together.</em>
          </h1>
          <p className="subtitle">
            {homeCluster
              ? `Events, people, and perks picked for ${state.me.major}.`
              : 'Events, people, and perks across UC Irvine.'}
          </p>
        </div>
        <div className="hero-orbit" aria-hidden="true">
          <span>
            <UsersIcon size={22} />
          </span>
          <i />
          <i />
          <i />
        </div>
        <button
          className="me-button"
          onClick={() => setSettingsOpen(true)}
          aria-label="Open settings"
        >
          <Avatar name={state.me.name} photoUrl={state.me.photoUrl} size={40} />
        </button>
      </header>

      {/* Setup is skippable, so an unfinished profile gets an honest nudge
          carrying its real progress, instead of the app inventing a major. */}
      {!profile.complete && !state.profilePromptDismissed && (
        <section className="setup-card" aria-labelledby="resume-h">
          <span className="setup-icon" aria-hidden="true">
            <ZapIcon size={20} />
          </span>
          <div className="setup-copy">
            <span className="overline">Your profile</span>
            <h2 id="resume-h">Make better matches</h2>
            <p>
              Up next: <strong>{profile.nextLabel}</strong>. Until you fill this in we show you
              everything on campus rather than guessing what you&apos;re into.
            </p>
          </div>
          <div className="setup-progress">
            <span>
              <i style={{ width: `${profile.percent}%` }} />
            </span>
            <small>
              {doneChecks} of {profile.checks.length} done
            </small>
          </div>
          <div className="setup-actions">
            <button
              className="home-button primary"
              onClick={() => setEditingProfile(profile.nextStep)}
            >
              Continue setup <ChevronIcon size={15} />
            </button>
            <button className="home-button quiet" onClick={dismissProfilePrompt}>
              Come back later
            </button>
          </div>
        </section>
      )}

      {/* Every figure is counted, not written down: events and people are row
          counts, teamsForming is summed from the rosters the API returns. A
          stat strip is exactly where an invented number would never be
          questioned, so none of them are. */}
      <div className="stats-strip" aria-label="This week at a glance">
        <div>
          <strong>{state.events.length}</strong>
          <span>events</span>
        </div>
        <div>
          <strong>{state.events.reduce((s, e) => s + e.teamsForming, 0)}</strong>
          <span>teams forming</span>
        </div>
        <div>
          <strong>{state.users.length}</strong>
          <span>people scouting</span>
        </div>
        <button className="stat-jump" onClick={goFind}>
          See who&apos;s here <ChevronIcon size={15} />
        </button>
      </div>

      {/* ---------------------------------------------------------- events */}
      <section className="events-section" aria-label="Events">
        <SectionHead
          overline="What's happening"
          title={homeCluster ? 'Events for you' : 'Events on campus'}
          action={eventFilter === 'For you' ? undefined : 'Back to yours'}
          onAction={eventFilter === 'For you' ? undefined : () => setEventFilter('For you')}
        />

        {filters.length > 1 && (
          <div className="event-filters">
            {filters.map((f) => (
              <button
                key={f}
                className={eventFilter === f ? 'active' : ''}
                onClick={() => setEventFilter(f)}
              >
                {f}
              </button>
            ))}
          </div>
        )}

        {!featured && (
          <p className="zone-empty">
            No events listed yet. They&apos;ll appear here as soon as the campus calendar has
            something on it.
          </p>
        )}

        {featured && (
          <button
            className={`featured-event ${featured.imageUrl ? 'photo' : ''}`}
            style={featured.imageUrl ? { backgroundImage: `url(${featured.imageUrl})` } : undefined}
            onClick={() => setOpenEventId(featured.id)}
          >
            <span className="featured-scrim" aria-hidden="true" />
            <span className="event-date">
              <b>{dayOf(featured.date)}</b>
              <span>{monthOf(featured.date)}</span>
            </span>
            <span className="event-content">
              <span className="event-type">
                <FeaturedIcon size={13} /> {featured.type}
              </span>
              <h3>{featured.name}</h3>
              <span className="event-meta">
                {featured.date}
                {featured.time ? ` · ${featured.time}` : ''} · {featured.location}
              </span>
              <span className="event-foot">
                <span className="event-forming">{featured.teamsForming} teams forming</span>
                <span className="home-button outline">See details</span>
              </span>
            </span>
          </button>
        )}

        {rail.length > 0 && (
          <div className="event-rail">
            {rail.map((e, i) => (
              <button
                key={e.id}
                className="rail-card enter"
                style={{ ['--i' as string]: i + 1 }}
                onClick={() => setOpenEventId(e.id)}
              >
                <span
                  className="rail-img"
                  style={e.imageUrl ? { backgroundImage: `url(${e.imageUrl})` } : undefined}
                  aria-hidden="true"
                />
                <span className="rail-body">
                  <h3>{e.name}</h3>
                  <span className="rail-meta">
                    {e.date} · {e.teamsForming} teams
                  </span>
                  <span className="tag-pill">{e.type}</span>
                </span>
              </button>
            ))}
          </div>
        )}

        <div className="class-row">
          <span>Team up in your classes</span>
          <div>
            {[...myClassCodes, ...CLASS_CHIPS]
              .filter((code, i, arr) => arr.indexOf(code) === i)
              .slice(0, 6)
              .map((code) => (
                <button key={code} className="class-chip clickable" onClick={() => openClass(code)}>
                  {code}
                </button>
              ))}
          </div>
        </div>
      </section>

      {/* -------------------------------------------- bulletin (navy band) */}
      <Reveal>
        <NewsBlock />
      </Reveal>

      {/* ------------------------------------------------------- community */}
      <section className="community-section" aria-label="People">
        <SectionHead
          overline="Your campus"
          title="People you may click with"
          action={discover.length > 0 ? 'See everyone' : undefined}
          onAction={discover.length > 0 ? goFind : undefined}
        />

        {/* An empty pool is a real state now that there is no sample cohort
            topping it up, and it needs saying — a bare heading reads as a
            loading bug. */}
        {discover.length === 0 && (
          <p className="zone-empty">
            No other students yet. Yours is one of the first accounts — invite the people
            you&apos;d want on a team and they&apos;ll show up here.
          </p>
        )}

        {discover.length > 0 && (
          <div className="people-grid">
            {discover.map((r) => {
              const saved = state.saved.includes(r.user.id)
              return (
                <article className="person-card" key={r.user.id}>
                  <button
                    className="person-open"
                    onClick={goFind}
                    aria-label={`${r.user.name}, ${r.percent} percent fit — open Find`}
                  >
                    <span className="person-photo">
                      <Avatar
                        name={r.user.name}
                        photoUrl={r.user.photoUrl}
                        size={128}
                        className="person-avatar"
                      />
                      <em>{r.percent}% match</em>
                    </span>
                    <span className="person-name">{r.user.name.split(' ')[0]}</span>
                    <span className="person-major">{r.user.major || 'Major not set'}</span>
                  </button>
                  {/* the mock's connect button toggled a local array and sent
                      nothing; this is the real private bookmark list */}
                  <button
                    className={`person-save ${saved ? 'on' : ''}`}
                    onClick={() => toggleSaved(r.user.id)}
                    aria-pressed={saved}
                    aria-label={saved ? `Remove ${r.user.name} from saved` : `Save ${r.user.name}`}
                  >
                    <HeartIcon size={15} />
                  </button>
                </article>
              )
            })}
          </div>
        )}

        {forming.length > 0 && (
          <div className="teams-block">
            <div className="teams-intro">
              <span className="overline">Build something</span>
              <h2>Teams forming now</h2>
              <p>Events people are already putting teams together for.</p>
            </div>
            <div className="team-list">
              {forming.map((e) => {
                const Icon = TYPE_ICONS[e.type] ?? ZapIcon
                return (
                  <article key={e.id}>
                    <span className="team-icon" aria-hidden="true">
                      <Icon size={16} />
                    </span>
                    <div className="team-copy">
                      <h3>{e.name}</h3>
                      <p>
                        {e.type} · {e.date}
                      </p>
                    </div>
                    <div className="team-count">
                      <strong>{e.teamsForming}</strong>
                      <span>forming</span>
                    </div>
                    {/* "Join court" in the mock joined nothing. Joining is a
                        two-sided handshake, so this opens the people going
                        rather than pretending to seat you. */}
                    <button className="home-button soft" onClick={() => findTeamFor(e.id)}>
                      Find a team
                    </button>
                  </article>
                )
              })}
            </div>
            {suggestedSkills.length > 0 && (
              <div className="skills-prompt">
                <span>Boost your matches</span>
                {suggestedSkills.map((s) => (
                  <button key={s} onClick={() => setEditingProfile(1)}>
                    + {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {forming.length === 0 && suggestedSkills.length > 0 && (
          <div className="suggest-skills">
            <span className="bento-meta">Round out your profile:</span>
            <span className="chip-row tight">
              {suggestedSkills.map((s) => (
                <button key={s} className="skill-chip small" onClick={() => setEditingProfile(1)}>
                  + {s}
                </button>
              ))}
            </span>
          </div>
        )}
      </section>

      {/* ----------------------------------------------- perks (gold band) */}
      <Reveal>
        <Opportunities />
      </Reveal>

      {/* --------------------------------------------------------- account */}
      <section className="account-section" aria-label="Your settings">
        <label className="account-card">
          <span className="account-icon" aria-hidden="true">
            <UsersIcon size={17} />
          </span>
          <span className="account-text">
            <h3>Open to join</h3>
            <p>Let other students find and invite you.</p>
          </span>
          <span className={`switch ${state.me.openToJoin !== false ? 'on' : ''}`}>
            <input
              type="checkbox"
              checked={state.me.openToJoin !== false}
              onChange={toggleOpenToJoin}
            />
          </span>
        </label>
        <button className="account-card" onClick={() => setSettingsOpen(true)}>
          <span className="account-icon" aria-hidden="true">
            <PenIcon size={17} />
          </span>
          <span className="account-text">
            <h3>Profile &amp; settings</h3>
            <p>Matching, visibility, and account security.</p>
          </span>
          <span className="row-chevron" aria-hidden="true">
            <ChevronIcon />
          </span>
        </button>
      </section>

      <footer className="home-footer">
        <div className="footer-brand">
          <span aria-hidden="true">T</span>
          <b>TeamUp</b>
        </div>
        <p>Big things start with the right people.</p>
        <small>Made for Anteaters at UC Irvine.</small>
      </footer>

      {editingProfile !== null && (
        <ProfileSetup editMode startStep={editingProfile} onDone={() => setEditingProfile(null)} />
      )}
      {securityOpen && <SecuritySheet onClose={() => setSecurityOpen(false)} />}
      {settingsOpen && <SettingsSheet onClose={() => setSettingsOpen(false)} />}
      {openEventId && (
        <EventDetail
          event={state.events.find((e) => e.id === openEventId)!}
          onFindTeam={() => {
            setOpenEventId(null)
            findTeamFor(openEventId)
          }}
          onClose={() => setOpenEventId(null)}
        />
      )}
    </div>
  )
}
