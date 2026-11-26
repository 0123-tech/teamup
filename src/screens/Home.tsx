import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Avatar } from '../components/Avatar'
import { EventArt } from '../components/EventArt'
import { EventDetail } from '../components/EventDetail'
import { iconForType } from '../components/eventTypes'
import { BellIcon, ChevronIcon } from '../components/Icons'
import { NewsBlock } from '../components/NewsBlock'
import { NoticesSheet } from '../components/NoticesSheet'
import { Opportunities } from '../components/Opportunities'
import { ProfileSetup } from '../components/ProfileSetup'
import { SecuritySheet } from '../components/SecuritySheet'
import { SettingsSheet } from '../components/SettingsSheet'
import { clusterOf, POPULAR_SKILLS } from '../data/domains'
import { CLASS_CHIPS } from '../data/seed'
import { rankCandidates } from '../logic/matching'
import { buildNotices, type Notice } from '../logic/notices'
import { profileStatus } from '../logic/profile'
import { useOpenCourt } from '../state/court'
import { useOpenProfile } from '../state/profile'
import { useStore } from '../state/store'
import type { CampusEvent } from '../types'


/** category color per event type — from the system palette, no rainbow */
const TYPE_ACCENTS: Record<string, string> = {
  Hackathon: 'cobalt',
  'Pitch night': 'cobalt',
  'Case competition': 'brass',
  'Club fair': 'brass',
  'Engineering expo': 'steel',
  'Art & design show': 'coral',
  'Research symposium': 'teal',
  'Health & nursing': 'teal',
  'Service project': 'teal',
}
const accentOf = (type: string) => TYPE_ACCENTS[type] ?? 'cobalt' // Find/discovery only; Home is achromatic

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

/**
 * Home is four blocks: events for your major and classes on top, then
 * campus-wide discovery so the app never feels narrow, then tailored
 * opportunities, then a visually distinct UCI news block. Everything keys
 * off the user's stable majorId.
 *
 * Discovery sits ABOVE opportunities deliberately. Real students are what
 * the app is for; opportunities (a curated catalog in Postgres, like events)
 * are perks and deadlines, not people, so they come after.
 */
export function Home({
  goFind,
  goCourt,
  goChat,
}: {
  goFind: () => void
  /** MyCourt, on whichever court is active */
  goCourt: () => void
  goChat: (threadId: string) => void
}) {
  const {
    state,
    setScope,
    toggleOpenToJoin,
    teammateIds,
    matches,
    interestedInYou,
    deprioritized,
    dismissProfilePrompt,
    userById,
    setActiveTeam,
    availableTeams,
  } = useStore()
  const openProfile = useOpenProfile()
  const openCourt = useOpenCourt()
  const [noticesOpen, setNoticesOpen] = useState(false)
  /** the step ProfileSetup should open on, or null when it's closed */
  const [editingProfile, setEditingProfile] = useState<number | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [securityOpen, setSecurityOpen] = useState(false)
  const [openEventId, setOpenEventId] = useState<string | null>(null)

  const homeCluster = clusterOf(state.me)

  const notices = useMemo(
    () =>
      buildNotices({
        teams: state.teams,
        members: state.members,
        requests: state.requests,
        interests: state.interests,
        events: state.events,
        matches,
        interestedInYou,
        userById,
        clusterId: homeCluster?.id,
        logged: state.logged,
        opportunities: state.opportunities,
        now: Date.now(),
      }),
    [state.teams, state.members, state.requests, state.interests, state.events, state.logged, state.opportunities, matches, interestedInYou, userById, homeCluster?.id],
  )
  const unseen = notices.filter((n) => n.ts > state.noticesSeenAt).length

  const pickNotice = (n: Notice) => {
    setNoticesOpen(false)
    const a = n.action
    if (a.kind === 'court') openCourt?.(a.teamId)
    else if (a.kind === 'myCourt') {
      setActiveTeam(a.teamId)
      goCourt()
    } else if (a.kind === 'chat') goChat(a.threadId)
    else if (a.kind === 'profile') openProfile(a.userId)
    else if (a.kind === 'opportunity') {
      // after the sheet closes, or the scroll lands under it
      requestAnimationFrame(() =>
        document.getElementById(`opp-${a.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
      )
    } else if (state.events.some((e) => e.id === a.eventId)) setOpenEventId(a.eventId)
  }
  const profile = profileStatus(state.me)
  const myClassCodes = state.me.classes.filter((c) => c.visible).map((c) => c.code)

  // Zone 1: events in the user's field; general all-campus events when the
  // field has nothing in seed (never a CS default)
  const { forYou, elsewhere } = useMemo(() => {
    // No major set: lead with genuinely all-campus events (no domain tags)
    // rather than the first three in the array, which put a hackathon hero in
    // front of every undeclared student regardless of what they're into.
    if (!homeCluster) {
      const general = state.events.filter((e) => (e.domains ?? []).length === 0)
      const spread = general.length > 0 ? general : state.events.slice(0, 2)
      return { forYou: spread, elsewhere: state.events.filter((e) => !spread.includes(e)) }
    }
    const mine = state.events.filter((e) => e.domains?.includes(homeCluster.id))
    const rest = state.events.filter((e) => !e.domains?.includes(homeCluster.id))
    if (mine.length === 0) {
      const general = state.events.filter((e) => (e.domains ?? []).length === 0)
      return {
        forYou: general.length > 0 ? general : state.events.slice(0, 2),
        elsewhere: state.events.filter((e) => !general.includes(e)),
      }
    }
    return { forYou: mine, elsewhere: rest }
  }, [state.events, homeCluster])

  // Zone 3: people worth a look, ranked by the real algorithm
  const discover = useMemo(() => {
    return rankCandidates(state.users.filter((u) => u.openToJoin !== false), {
      viewer: state.me,
      exclude: [...teammateIds, ...matches.map((m) => m.userId)],
      interestedInYou,
      deprioritized,
    }).slice(0, 5)
  }, [state, teammateIds, matches, interestedInYou, deprioritized])

  const suggestedSkills = POPULAR_SKILLS.filter(
    (s) => !state.me.skills.some((k) => k.name === s),
  ).slice(0, 3)

  const openClass = (code: string) => {
    setScope({ kind: 'class', id: code })
    goFind()
  }
  /**
   * "Find a team for this event" now just scopes Find to it.
   *
   * It used to force you through court creation first, which was v1 logic
   * leaking out: Find was a drafting surface for a court you owned, so you
   * needed a court before you could look at anyone. That's backwards —
   * browsing who else is going to an event is the thing you do BEFORE
   * deciding to start a team, and plenty of people should never start one at
   * all. Creating a court stays available, deliberately, from MyCourt.
   */
  const findTeamFor = (id: string) => {
    setScope({ kind: 'event', id })
    goFind()
  }

  const heroCard = (e: CampusEvent, tagged: boolean) => {
    const Icon = iconForType(e.type)
    return (
      <button
        className="hero-event enter"
        onClick={() => setOpenEventId(e.id)}
      >
        <EventArt id={e.id} imageUrl={e.imageUrl} type={e.type} className="hero-art" iconSize={150} />
        <span className="hero-event-scrim" aria-hidden="true" />
        <span className="hero-event-top">
          <span className="cat-pill">
            <Icon size={13} /> {e.type}
          </span>
          {e.hot ? (
            <span className="bento-hot">Filling up</span>
          ) : tagged && homeCluster ? (
            <span className="bento-hot major">For your major</span>
          ) : null}
        </span>
        <span className="hero-event-body">
          <h3>{e.name}</h3>
          <span className="hero-event-meta">
            {e.date}
            {e.time ? ` · ${e.time}` : ''} · {e.location}
          </span>
          <span className="hero-event-foot">
            <span className="hero-forming">{e.teamsForming} teams forming</span>
            <span className="hero-cta">See details</span>
          </span>
        </span>
      </button>
    )
  }

  const railCard = (e: CampusEvent, i: number) => {
    return (
      <button
        key={e.id}
        className="rail-card enter"
        style={{ ['--i' as string]: i + 1 }}
        onClick={() => setOpenEventId(e.id)}
      >
        <EventArt id={e.id} imageUrl={e.imageUrl} type={e.type} className="rail-img" iconSize={64} />
        <span className="rail-body">
          <h3>{e.name}</h3>
          <span className="rail-meta">
            {e.date} · {e.teamsForming} teams
          </span>
          <span className="tag-pill">{e.type}</span>
        </span>
      </button>
    )
  }

  return (
    <div className="screen home">
      <header className="screen-head row hero">
        <div>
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
              : 'Events, people, and perks around UCI and Orange County.'}
          </p>
        </div>
        <div className="home-actions">
          <button
            className="bell-button"
            onClick={() => setNoticesOpen(true)}
            aria-label={unseen > 0 ? `Notifications, ${unseen} new` : 'Notifications'}
          >
            <BellIcon />
            {unseen > 0 && <span className="badge bell-badge">{unseen > 9 ? '9+' : unseen}</span>}
          </button>
          <button
            className="me-button"
            onClick={() => setSettingsOpen(true)}
            aria-label="Open settings"
          >
            <Avatar name={state.me.name} photoUrl={state.me.photoUrl} size={40} />
          </button>
        </div>
      </header>

      {/* Setup is skippable, so an unfinished profile gets an honest nudge
          instead of the app quietly inventing a major for you. */}
      {!profile.complete && !state.profilePromptDismissed && (
        <section className="profile-resume" aria-labelledby="resume-h">
          <div className="profile-resume-text">
            <h2 id="resume-h">Finish setting up your profile</h2>
            <p>
              You're {profile.percent}% done. Up next: <strong>{profile.nextLabel}</strong>. Until
              you fill this in we show you everything on campus rather than guessing what you're
              into.
            </p>
            <ul className="profile-resume-checks">
              {profile.checks.map((c) => (
                <li key={c.step} className={c.done ? 'done' : ''}>
                  {c.label}
                </li>
              ))}
            </ul>
          </div>
          <div className="profile-resume-actions">
            <button className="btn primary" onClick={() => setEditingProfile(profile.nextStep)}>
              Continue setup
            </button>
            <button className="btn ghost" onClick={dismissProfilePrompt}>
              Come back later
            </button>
          </div>
        </section>
      )}

      {/* Every figure here is counted, not written down: events and people
          are row counts, and teams forming is the same list Find's Courts tab
          counts (listed, with a seat free). It used to sum only teams tied to
          an event, so a campus full of class courts read "0 teams forming"
          next to Find's "6 courts looking for people". A stat strip is
          exactly where a wrong number would never be questioned. */}
      <div className="stat-row" aria-label="This week at a glance">
        <span className="stat-block">
          <strong>{state.events.length}</strong> events
        </span>
        <span className="stat-block">
          <strong>{availableTeams().length}</strong> teams forming
        </span>
        <span className="stat-block">
          <strong>{state.users.filter((u) => u.openToJoin !== false).length}</strong> people scouting
        </span>
        <button className="stat-jump" onClick={goFind}>
          See who&apos;s here <ChevronIcon size={15} />
        </button>
      </div>

      {/* events for your major & classes: hero + rail, sky-paper band */}
      <section aria-labelledby="zone1-h" className="events-zone">
        <span className="overline">What&apos;s happening</span>
        <h2 id="zone1-h" className="section-h">
          {homeCluster ? 'Events for you' : 'Events around you'}
        </h2>
        {/* An empty catalog is a real state, and it must not read as a
            loading bug — the same reason the discovery zone below says so
            out loud. `backend: 'unavailable'` is a separate dead-end screen,
            so reaching here means the server answered and had nothing
            upcoming. Past events are filtered out server-side. */}
        {state.events.length === 0 && (
          <p className="zone-empty">
            Nothing coming up around campus right now. Events show up here as soon as they&apos;re
            posted, and drop off once they&apos;ve happened.
          </p>
        )}

        {forYou.length > 0 && heroCard(forYou[0], true)}
        {forYou.length > 1 && (
          <div className="event-rail">{forYou.slice(1).map((e, i) => railCard(e, i))}</div>
        )}

        <div className="class-strip">
          <span className="class-strip-label">Team up in your classes</span>
          <span className="chip-row tight">
            {[...myClassCodes, ...CLASS_CHIPS]
              .filter((code, i, arr) => arr.indexOf(code) === i)
              .slice(0, 6)
              .map((code) => (
                <button key={code} className="class-chip clickable" onClick={() => openClass(code)}>
                  {code}
                </button>
              ))}
          </span>
        </div>
      </section>

      {/* discovery beyond your major — people before perks, see the note above */}
      <section aria-labelledby="zone3-h" className="discover-zone">
        <span className="overline">Your campus</span>
        <h2 id="zone3-h" className="section-h">
          Around campus
        </h2>

        {/* An empty pool is a real state now that there is no sample cohort
            topping it up, and it needs saying — a bare heading reads as a
            loading bug. */}
        {discover.length === 0 && (
          <p className="zone-empty">
            No other students yet. Yours is one of the first accounts. Invite the people
            you&apos;d want on a team and they&apos;ll show up here.
          </p>
        )}

        {discover.length > 0 && (
          <div className="discover-row">
            {discover.map((r) => (
              <button
                key={r.user.id}
                className="person-mini"
                onClick={() => openProfile(r.user.id)}
                aria-label={`${r.user.name}, ${r.percent} percent fit, view profile`}
              >
                <Avatar name={r.user.name} photoUrl={r.user.photoUrl} size={52} />
                <strong>{r.user.name.split(' ')[0]}</strong>
                <span>{r.user.major}</span>
                <em>{r.percent}%</em>
              </button>
            ))}
            <button className="person-mini more" onClick={goFind} aria-label="See everyone in Find">
              <span className="more-circle">
                <ChevronIcon size={16} />
              </span>
              <strong>See all</strong>
            </button>
          </div>
        )}

        {elsewhere.length > 0 && (
          <ul className="mini-events">
            {elsewhere.map((e) => {
              const Icon = iconForType(e.type)
              return (
                <li key={e.id}>
                  <button className="mini-event" onClick={() => setOpenEventId(e.id)}>
                    <span className={`mini-event-icon ${accentOf(e.type)}`}>
                      <Icon size={18} />
                    </span>
                    <span className="mini-event-text">
                      <strong>{e.name}</strong>
                      <span>
                        {e.type} · {e.date}
                      </span>
                    </span>
                    <span className="mini-event-forming">{e.teamsForming} teams</span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}

        {suggestedSkills.length > 0 && (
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

      {/* OPPORTUNITIES — tailored perks, clubs, workshops */}
      <Reveal>
        <Opportunities />
      </Reveal>

      {/* campus bulletin, visually its own block */}
      <Reveal>
        <NewsBlock />
      </Reveal>

      {/* settings: L1 action cards on canvas — act-on-this zones stay light */}
      <section className="settings-stack" aria-label="Your settings">
        <label className="bento-card toggle-cell">
          <span className="bento-body">
            <h3>Open to join</h3>
            <span className="bento-meta">Let others find you without building a court.</span>
          </span>
          <span className={`switch ${state.me.openToJoin !== false ? 'on' : ''}`}>
            <input type="checkbox" checked={state.me.openToJoin !== false} onChange={toggleOpenToJoin} />
          </span>
        </label>
        <button className="bento-card toggle-cell" onClick={() => setSettingsOpen(true)}>
          <span className="bento-body">
            <h3>Settings</h3>
            <span className="bento-meta">Profile, matching, account security.</span>
          </span>
          <span className="row-chevron" aria-hidden="true">
            <ChevronIcon />
          </span>
        </button>
      </section>

      {editingProfile !== null && (
        <ProfileSetup
          editMode
          startStep={editingProfile}
          onDone={() => setEditingProfile(null)}
        />
      )}
      {securityOpen && <SecuritySheet onClose={() => setSecurityOpen(false)} />}
      {settingsOpen && <SettingsSheet onClose={() => setSettingsOpen(false)} />}
      {noticesOpen && (
        <NoticesSheet notices={notices} onPick={pickNotice} onClose={() => setNoticesOpen(false)} />
      )}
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
