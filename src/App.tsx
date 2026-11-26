import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react'
import { ChatIcon, CourtIcon, FindIcon, HomeIcon } from './components/Icons'
import { LegalSheet } from './components/LegalSheet'
import { MatchCelebration } from './components/MatchCelebration'
import { CourtCreation } from './components/CourtCreation'
import { Onboarding } from './components/Onboarding'
import { CourtHost } from './components/CourtHost'
import { ProfileHost } from './components/ProfileHost'
import { ProfileSetup } from './components/ProfileSetup'
import { Chat } from './screens/Chat'
import { Find } from './screens/Find'
import { Home } from './screens/Home'
import { MyCourt } from './screens/MyCourt'
import { needsTotp } from './api/client'
import { startPush } from './push'
import { StoreProvider, useStore } from './state/store'
import type { Match } from './types'

type Tab = 'home' | 'find' | 'court' | 'chat'

/**
 * Matches already celebrated, per account per device.
 *
 * This was memory only, so every reload and every sign-in celebrated every
 * match you'd ever had, one after another. `null` means this device has
 * never recorded any for this account: the first time, today's matches are
 * marked seen without a celebration, because they happened before this
 * device was watching. Anything new after that celebrates once.
 */
const seenKey = (myId: string) => `teamup.seenMatches.${myId}`
function readSeen(myId: string): string[] | null {
  try {
    const raw = window.localStorage.getItem(seenKey(myId))
    if (raw === null) return null
    const v = JSON.parse(raw)
    return Array.isArray(v) ? v : []
  } catch {
    return null
  }
}
function writeSeen(myId: string, ids: string[]) {
  try {
    window.localStorage.setItem(seenKey(myId), JSON.stringify(ids.slice(-500)))
  } catch {
    /* private mode: it can't remember, so it falls back to celebrating per load */
  }
}

const TABS: { id: Tab; label: string; Icon: ComponentType<{ size?: number }> }[] = [
  { id: 'home', label: 'Home', Icon: HomeIcon },
  { id: 'find', label: 'Find', Icon: FindIcon },
  { id: 'court', label: 'MyCourt', Icon: CourtIcon },
  { id: 'chat', label: 'Chat', Icon: ChatIcon },
]

/**
 * Sign-in, in two steps: prove you own the address, then prove it's you.
 *
 * The code step is REAL now. It was removed once, when it was a code the
 * browser generated and the browser checked — which verified nothing, so a
 * fake step was worse than none. The server issues it, emails it, and decides
 * (see api/auth.ts and api/_lib/verify.ts); this screen only collects it.
 *
 * Why it matters: without it, typing a classmate's @uci.edu signed you into
 * THEIR account, and because sign-in refreshes the display name, let you
 * rename it on the way in. One account per address was never the gap — a
 * unique index already guaranteed that — owning the address was.
 *
 * Accounts with an authenticator get a third field, but only after the
 * emailed code checks out, and the emailed code survives that step so it
 * never costs a second email.
 */
function Gate({
  onRequestCode,
  onEnter,
}: {
  onRequestCode: (email: string) => Promise<void>
  onEnter: (name: string, email: string, code: string, totp?: string) => Promise<void>
}) {
  const [step, setStep] = useState<'identify' | 'code'>('identify')
  const [legal, setLegal] = useState<null | 'terms' | 'privacy'>(null)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [totp, setTotp] = useState('')
  const [wantsTotp, setWantsTotp] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [sending, setSending] = useState(false)
  /** seconds until "Send another" is offered; every send costs a real email */
  const [cooldown, setCooldown] = useState(0)
  const codeRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (cooldown <= 0) return
    const t = window.setTimeout(() => setCooldown((n) => n - 1), 1000)
    return () => window.clearTimeout(t)
  }, [cooldown])

  useEffect(() => {
    if (step === 'code') codeRef.current?.focus()
  }, [step])

  const sendCode = async (resend = false) => {
    if (sending) return
    if (!name.trim()) {
      setError('Please enter your full name.')
      return
    }
    // The server checks this too — this copy is here so the user finds out
    // before a round trip, not because the client is trusted.
    // (@teamup.invalid is App Review's sandbox account, api/_lib/review.ts;
    // the server admits only the one configured address)
    if (!/^[^\s@]+@(uci\.edu|teamup\.invalid)$/i.test(email.trim())) {
      setError('TeamUp is UCI-only for now. Use your @uci.edu email.')
      return
    }
    setSending(true)
    setError('')
    try {
      await onRequestCode(email.trim().toLowerCase())
      setStep('code')
      setCooldown(30)
      setNotice(resend ? 'Sent another code.' : '')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send a code. Try again.')
    } finally {
      setSending(false)
    }
  }

  const submitCode = async () => {
    if (sending) return
    setSending(true)
    setError('')
    setNotice('')
    try {
      await onEnter(name.trim(), email.trim().toLowerCase(), code, totp || undefined)
    } catch (err) {
      // Not a failure: the account has an authenticator and we didn't ask.
      // The emailed code is still good, so only the extra field is needed.
      if (needsTotp(err)) {
        setWantsTotp(true)
        setTotp('')
      }
      setError(err instanceof Error ? err.message : 'Could not sign you in. Try again.')
      setSending(false)
    }
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    void (step === 'identify' ? sendCode() : submitCode())
  }

  if (step === 'code') {
    return (
      <div className="gate">
        <div className="gate-card">
          <span className="gate-mark" aria-hidden="true">
            <CourtIcon size={30} />
          </span>
          <h1 className="logo big">TeamUp</h1>
          <p className="gate-sub">
            We emailed a 6-digit code to <strong>{email.trim().toLowerCase()}</strong>.
          </p>
          <form onSubmit={submit}>
            <label className="field">
              Code from your email
              <input
                ref={codeRef}
                className="code-input"
                value={code}
                onChange={(e) => {
                  setCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                  setError('')
                }}
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123456"
                aria-label="Six-digit code from your email"
              />
            </label>

            {wantsTotp && (
              <label className="field">
                Code from your authenticator app
                <input
                  className="code-input"
                  value={totp}
                  onChange={(e) => {
                    setTotp(e.target.value.replace(/\D/g, '').slice(0, 6))
                    setError('')
                  }}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="123456"
                  aria-label="Six-digit code from your authenticator app"
                  autoFocus
                />
              </label>
            )}

            {error && (
              <p id="gate-error" className="gate-error" role="alert">
                {error}
              </p>
            )}
            {notice && !error && (
              <p className="gate-note" role="status">
                {notice}
              </p>
            )}

            <button
              className="btn primary wide"
              type="submit"
              disabled={sending || code.length !== 6 || (wantsTotp && totp.length !== 6)}
            >
              {sending ? 'Checking…' : 'Sign in'}
            </button>

            <div className="gate-alt">
              <button
                className="btn ghost small"
                type="button"
                disabled={sending || cooldown > 0}
                onClick={() => void sendCode(true)}
              >
                {cooldown > 0 ? `Send another in ${cooldown}s` : 'Send another code'}
              </button>
              <button
                className="btn ghost small"
                type="button"
                onClick={() => {
                  setStep('identify')
                  setCode('')
                  setTotp('')
                  setWantsTotp(false)
                  setError('')
                  setNotice('')
                }}
              >
                Use a different email
              </button>
            </div>

            <p className="gate-note">
              The code works once and expires in 10 minutes. It proves you own the address.
              It does not prove you&apos;re an enrolled UCI student, which only UCI can confirm.
            </p>
          </form>
        </div>
      </div>
    )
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
            {sending ? 'Sending a code…' : 'Email me a code'}
          </button>
          <p className="gate-note">
            We&apos;ll email you a 6-digit code to confirm the address is yours. One account per
            @uci.edu address.
          </p>
          {/* Agreeing to the terms before an account exists is what App Review
              asks of an app where strangers message each other (1.2). */}
          <p className="gate-note gate-legal">
            By continuing you agree to the{' '}
            <button type="button" className="link-btn" onClick={() => setLegal('terms')}>
              Terms
            </button>
            , including zero tolerance for abuse, and the{' '}
            <button type="button" className="link-btn" onClick={() => setLegal('privacy')}>
              Privacy Policy
            </button>
            .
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
      {legal && <LegalSheet page={legal} onClose={() => setLegal(null)} />}
    </div>
  )
}

function Shell() {
  const { state, matches, unreadTotal, requestCode, signIn, toggleOpenToJoin, markMatchSeen, setActiveTeam } =
    useStore()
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
  /** a conversation for the Chat tab to open on arrival */
  const [chatThread, setChatThread] = useState<string | null>(null)
  const clearChatThread = useCallback(() => setChatThread(null), [])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [tab])

  // Notifications start once someone is in the app (src/push.ts says why
  // not sooner). A tap lands where the bell's version of it would.
  const inApp = phase === 'app'
  useEffect(() => {
    if (!inApp) return
    return startPush((link) => {
      if (link.kind === 'chat') {
        setChatThread(link.threadId)
        setTab('chat')
      } else if (link.kind === 'myCourt') {
        setActiveTeam(link.teamId)
        setTab('court')
      } else setTab('home')
    })
  }, [inApp, setActiveTeam])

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

  // Celebrate a match once, when it's new (instant or delayed reciprocation)
  useEffect(() => {
    if (phase !== 'app' || celebrating || !state.myId) return
    const seen = readSeen(state.myId)
    if (seen === null) {
      writeSeen(state.myId, matches.map((m) => m.id))
      matches.forEach((m) => markMatchSeen(m.id))
      return
    }
    const fresh = matches.find((m) => !seen.includes(m.id) && !state.seenMatchIds.includes(m.id))
    if (fresh) {
      writeSeen(state.myId, [...seen, fresh.id])
      setCelebrating(fresh)
      markMatchSeen(fresh.id)
    }
  }, [matches, state.seenMatchIds, state.myId, phase, celebrating, markMatchSeen])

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
            the server. This device just can&apos;t get to them.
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
        onRequestCode={requestCode}
        onEnter={async (name, email, code, totp) => {
          await signIn(name, email, code, totp)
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
    <ProfileHost
      onInterested={(name, mutual) =>
        showToast(
          mutual ? `It's a match with ${name.split(' ')[0]}` : `${name.split(' ')[0]} will see you're interested`,
        )
      }
    >
    <CourtHost>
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
          <span className={`switch ${state.me.openToJoin !== false ? 'on' : ''}`}>
            <input type="checkbox" checked={state.me.openToJoin !== false} onChange={toggleOpenToJoin} />
          </span>
        </label>
      </header>

      <main className={`surface-${tab}`}>
        {tab === 'home' && (
          <Home
            goFind={() => setTab('find')}
            goCourt={() => setTab('court')}
            goChat={(threadId) => {
              setChatThread(threadId)
              setTab('chat')
            }}
          />
        )}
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
        {tab === 'court' && (
          <MyCourt
            goFind={() => setTab('find')}
            goChat={(threadId) => {
              setChatThread(threadId ?? null)
              setTab('chat')
            }}
          />
        )}
        {tab === 'chat' && (
          <Chat goFind={() => setTab('find')} openThread={chatThread} onOpenedThread={clearChatThread} />
        )}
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
            // a match's id IS its thread id, so "Open chat" can open THAT
            // conversation; it used to drop you on the list (check:trio)
            setChatThread(celebrating.id)
            setCelebrating(null)
            setTab('chat')
          }}
          onClose={() => setCelebrating(null)}
        />
      )}
    </div>
    </CourtHost>
    </ProfileHost>
  )
}

export default function App() {
  return (
    <StoreProvider>
      <Shell />
    </StoreProvider>
  )
}
