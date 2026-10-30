import { useEffect, useRef, useState, type ComponentType } from 'react'
import { ChatIcon, CourtIcon, FindIcon, HomeIcon } from './components/Icons'
import { MatchCelebration } from './components/MatchCelebration'
import { CourtCreation } from './components/CourtCreation'
import { Onboarding } from './components/Onboarding'
import { ProfileSetup } from './components/ProfileSetup'
import { Chat } from './screens/Chat'
import { Find } from './screens/Find'
import { Home } from './screens/Home'
import { MyCourt } from './screens/MyCourt'
import { StoreProvider, useStore } from './state/store'
import type { Match } from './types'

type Tab = 'home' | 'find' | 'court' | 'chat'

const TABS: { id: Tab; label: string; Icon: ComponentType<{ size?: number }> }[] = [
  { id: 'home', label: 'Home', Icon: HomeIcon },
  { id: 'find', label: 'Find', Icon: FindIcon },
  { id: 'court', label: 'MyCourt', Icon: CourtIcon },
  { id: 'chat', label: 'Chat', Icon: ChatIcon },
]

/**
 * Sign-in. The email verification CODE STEP IS DELIBERATELY OFF for now —
 * it can't be honest without a backend (a client that generates and checks
 * its own code verifies nothing), so rather than ship a fake one we take the
 * @uci.edu address on trust while testing.
 *
 * To turn it back on: POST the email to `/api/auth/request-code`, which
 * stores a hashed code server-side and sends it (Resend/SES/Postmark), then
 * POST the typed code to `/api/auth/verify` and let the SERVER decide.
 * Nothing about this screen changes except an added step between the two
 * submits — see `signIn()` in src/api/client.ts for the seam.
 */
function Gate({ onEnter }: { onEnter: (name: string, email: string) => Promise<void> }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (sending) return // guard double-submits
    if (!name.trim()) {
      setError('Please enter your full name.')
      return
    }
    // The server checks this too — this copy is here so the user finds out
    // before a round trip, not because the client is trusted.
    if (!/^[^\s@]+@uci\.edu$/i.test(email.trim())) {
      setError('TeamUp is UCI-only for now. Use your @uci.edu email.')
      return
    }
    setSending(true)
    setError('')
    try {
      await onEnter(name.trim(), email.trim().toLowerCase())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign you in. Try again.')
      setSending(false)
    }
  }

  return (
    <div className="gate">
      <div className="gate-card">
        <span className="gate-mark" aria-hidden="true">
          <CourtIcon size={30} />
        </span>
        <h1 className="logo big">TeamUp</h1>
        <p className="gate-sub">Build your project team at UC Irvine.</p>
        <form onSubmit={submit}>
          <label className="field">
            Full name
            <input
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                setError('')
              }}
              placeholder="Peter Anteater"
              autoComplete="name"
              maxLength={60}
              required
            />
          </label>
          <label className="field">
            UCI email
            <input
              value={email}
              onChange={(e) => {
                setEmail(e.target.value)
                setError('')
              }}
              placeholder="panteater@uci.edu"
              autoComplete="email"
              inputMode="email"
              aria-invalid={!!error}
              aria-describedby={error ? 'gate-error' : undefined}
            />
          </label>
          {error && (
            <p id="gate-error" className="gate-error" role="alert">
              {error}
            </p>
          )}
          <button className="btn primary wide" type="submit" disabled={sending}>
            {sending ? 'Signing in…' : 'Continue'}
          </button>
          <p className="gate-note">
            Preview build. Email verification is off while we test, so any @uci.edu address gets
            you in.
          </p>
          <div className="gate-divider" aria-hidden="true">
            <span>or</span>
          </div>
          <button className="btn ghost wide" type="button" disabled>
            Verify with UCI login
          </button>
          {/* Real enrollment verification requires UCI OIT (SAML/Shibboleth
              or OAuth) via an official university partnership. Deliberately
              not mocked — a fake Duo screen would be dishonest. */}
          <p className="gate-note">
            Coming soon. Needs a university partnership with UCI OIT, so it stays off until
            that's real.
          </p>
        </form>
      </div>
    </div>
  )
}

function Shell() {
  const { state, matches, unreadTotal, signIn, toggleOpenToJoin, markMatchSeen } = useStore()
  /**
   * 'boot' until the session check comes back.
   *
   * This used to start at 'gate', which meant a reload dropped you on the
   * sign-in screen even though the session token was sitting in localStorage
   * and the account, teams and chats were all still on the server. Everything
   * persisted; it just looked like nothing had.
   */
  const [phase, setPhase] = useState<'boot' | 'gate' | 'tour' | 'setup' | 'app'>('boot')
  const [tab, setTab] = useState<Tab>('home')
  const [toast, setToast] = useState<string | null>(null)
  const [celebrating, setCelebrating] = useState<Match | null>(null)
  const toastTimer = useRef<number | undefined>(undefined)

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [tab])

  // An email on `me` only ever comes from the server, so it's the signal that
  // a session was restored.
  const restored = !!state.me.email
  useEffect(() => {
    if (phase !== 'boot') return
    if (state.backend === 'checking') return // still probing
    // `backend` flips to 'live' as soon as the probe answers, which is BEFORE
    // the session fetch resolves — deciding there sent a returning user to
    // the gate a beat before their account arrived. Wait for the hydrate.
    if (state.backend === 'live' && !state.hydrated) return
    setPhase(restored ? 'app' : 'gate')
  }, [phase, state.backend, state.hydrated, restored])

  const showToast = (msg: string) => {
    setToast(msg)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 2600)
  }

  // Celebrate any match the user hasn't seen yet (covers instant + delayed reciprocation)
  useEffect(() => {
    if (phase !== 'app' || celebrating) return
    const fresh = matches.find((m) => !state.seenMatchIds.includes(m.id))
    if (fresh) {
      setCelebrating(fresh)
      markMatchSeen(fresh.id)
    }
  }, [matches, state.seenMatchIds, phase, celebrating, markMatchSeen])

  if (phase === 'boot') {
    return (
      <div className="gate">
        <div className="gate-card boot">
          <span className="gate-mark" aria-hidden="true">
            <CourtIcon size={30} />
          </span>
          <h1 className="logo big">TeamUp</h1>
          <p className="gate-sub" role="status">
            Signing you back in…
          </p>
        </div>
      </div>
    )
  }

  /**
   * No backend, no app.
   *
   * Every profile, team and message lives in Postgres and there is no sample
   * cohort to stand in, so this says so rather than showing an empty campus —
   * "nobody is here" and "we can't reach the server" look identical and mean
   * completely different things to someone deciding whether the app works.
   */
  if (state.backend === 'unavailable') {
    return (
      <div className="gate">
        <div className="gate-card boot">
          <span className="gate-mark" aria-hidden="true">
            <CourtIcon size={30} />
          </span>
          <h1 className="logo big">TeamUp</h1>
          <p className="gate-sub" role="status">
            Can&apos;t reach TeamUp right now. Your account, teams and messages are safe on
            the server — this device just can&apos;t get to them.
          </p>
          <button className="btn primary" onClick={() => window.location.reload()}>
            Try again
          </button>
        </div>
      </div>
    )
  }

  if (phase === 'gate') {
    return (
      <Gate
        onEnter={async (name, email) => {
          await signIn(name, email)
          setPhase('tour')
        }}
      />
    )
  }

  if (phase === 'tour') {
    return <Onboarding onDone={() => setPhase('setup')} />
  }

  if (phase === 'setup') {
    // Skipping is fine and lands on a field-neutral Home; the resume card
    // there picks setup back up at the first unfinished step.
    return <ProfileSetup onDone={() => setPhase('app')} />
  }

  return (
    <div className="app">
      <header className="topbar">
        <span className="logo">TeamUp</span>
        <nav className="topnav" aria-label="Primary">
          {TABS.map((t) => (
            <button
              key={t.id}
              className={`nav-btn ${tab === t.id ? 'on' : ''}`}
              aria-current={tab === t.id ? 'page' : undefined}
              onClick={() => setTab(t.id)}
            >
              {t.label}
              {t.id === 'chat' && unreadTotal > 0 && <span className="badge">{unreadTotal}</span>}
            </button>
          ))}
        </nav>
        <label className="open-toggle" title="Signal you're available without building a court">
          <span>Open to join</span>
          <span className={`switch ${state.openToJoin ? 'on' : ''}`}>
            <input type="checkbox" checked={state.openToJoin} onChange={toggleOpenToJoin} />
          </span>
        </label>
      </header>

      <main className={`surface-${tab}`}>
        {tab === 'home' && <Home goFind={() => setTab('find')} />}
        {tab === 'find' && (
          <Find
            onInterested={(scored) =>
              showToast(
                scored.wantsYou
                  ? `It's a match with ${scored.user.name.split(' ')[0]}`
                  : `${scored.user.name.split(' ')[0]} will see you're interested`,
              )
            }
          />
        )}
        {tab === 'court' && <MyCourt goFind={() => setTab('find')} goChat={() => setTab('chat')} />}
        {tab === 'chat' && <Chat goFind={() => setTab('find')} />}
      </main>

      <nav className="tabbar" aria-label="Primary">
        {TABS.map((t) => (
          <button
            key={t.id}
            className={`tab-btn ${tab === t.id ? 'on' : ''}`}
            aria-current={tab === t.id ? 'page' : undefined}
            onClick={() => setTab(t.id)}
          >
            <span className="tab-icon">
              <t.Icon />
            </span>
            {t.label}
            {t.id === 'chat' && unreadTotal > 0 && <span className="badge">{unreadTotal}</span>}
          </button>
        ))}
      </nav>

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}

      {state.courtFlow.open && (
        <CourtCreation
          onDone={(fromEventId) => {
            if (fromEventId) setTab('find')
            else setTab('court')
          }}
        />
      )}

      {celebrating && (
        <MatchCelebration
          match={celebrating}
          onChat={() => {
            setCelebrating(null)
            setTab('chat')
          }}
          onClose={() => setCelebrating(null)}
        />
      )}
    </div>
  )
}

export default function App() {
  return (
    <StoreProvider>
      <Shell />
    </StoreProvider>
  )
}
