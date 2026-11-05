import { useEffect, useRef, useState } from 'react'
import type { TotpEnrollment } from '../api/client'
import { useStore } from '../state/store'
import { XIcon } from './Icons'

/**
 * Account security: email verification state, an authenticator app, and an
 * honestly-disabled UCI SSO row.
 *
 * Nothing in here is mocked, and the authenticator is no longer *cosmetic*,
 * which it was: the secret was generated in the browser, the code was checked
 * in the browser, and the result was written with `updateMe` — which
 * `PATCH /api/profile` didn't accept, so "2FA on" never reached the database
 * and vanished on reload. A second factor the client decides about isn't one.
 * The server generates the secret, holds it aside as pending, and verifies
 * the code (api/profile.ts).
 *
 * True UCI enrollment verification still requires a university OIT
 * partnership (SAML/Shibboleth or OAuth) and cannot be self-implemented.
 */
export function SecuritySheet({ onClose }: { onClose: () => void }) {
  const { state, beginTotp, confirmTotp, disableTotp } = useStore()
  const me = state.me
  const closeRef = useRef<HTMLButtonElement>(null)

  const [setup, setSetup] = useState<TotpEnrollment | null>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  /** the confirm step doubles as the turn-off step, which also needs a code */
  const [disabling, setDisabling] = useState(false)

  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const reset = () => {
    setSetup(null)
    setDisabling(false)
    setCode('')
    setError('')
  }

  const start = async () => {
    setBusy(true)
    setError('')
    try {
      setSetup(await beginTotp())
      setCode('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start setup. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      if (disabling) await disableTotp(code)
      else await confirmTotp(code)
      reset()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn’t work. Try the next code.')
      setCode('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="sheet-backdrop setup-backdrop" onClick={onClose}>
      <div
        className="setup security"
        role="dialog"
        aria-modal="true"
        aria-label="Account security"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="setup-head">
          <div>
            <p className="setup-step-label">Your account</p>
            <h2>Security</h2>
          </div>
          <button ref={closeRef} className="sheet-close static" onClick={onClose} aria-label="Close">
            <XIcon size={14} />
          </button>
        </header>

        <div className="setup-body">
          <div className="sec-row">
            <div className="sec-row-text">
              <strong>UCI email</strong>
              <span>
                {me.email ?? 'Your @uci.edu address'}. You signed in with a code we emailed
                here, so we know the address is yours.
              </span>
            </div>
            <span className="sec-badge on">Verified</span>
          </div>

          <div className="sec-row">
            <div className="sec-row-text">
              <strong>Authenticator app</strong>
              <span>
                A 6-digit code at sign-in, on top of the emailed one. Works with Duo Mobile,
                Google Authenticator, 1Password or Authy.
              </span>
            </div>
            {me.totpEnabled ? (
              <button
                className="btn ghost small"
                disabled={busy}
                onClick={() => {
                  setDisabling(true)
                  setSetup(null)
                  setCode('')
                  setError('')
                }}
              >
                Turn off
              </button>
            ) : setup ? null : (
              <button className="btn primary small" disabled={busy} onClick={() => void start()}>
                {busy ? 'Starting…' : 'Set up'}
              </button>
            )}
            {me.totpEnabled && <span className="sec-badge on">On</span>}
          </div>

          {setup && (
            <div className="sec-setup">
              <p>1. Add TeamUp to your authenticator:</p>
              {/* On a phone this opens the app with the account filled in,
                  which beats a QR code when both are on the same device.
                  Duo Mobile lists it as a third-party account with a
                  countdown timer rather than a push button. */}
              <a className="btn ghost small wide" href={setup.uri}>
                Open my authenticator app
              </a>
              <p className="sec-or">or add an account by hand with this key:</p>
              <code className="sec-secret">{setup.pretty}</code>
              <p>2. Enter the 6-digit code it shows:</p>
              <div className="sec-code-row">
                <input
                  className="code-input small"
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                    setError('')
                  }}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="123456"
                  aria-label="Authenticator code"
                />
                <button
                  className="btn primary small"
                  disabled={code.length !== 6 || busy}
                  onClick={() => void submit()}
                >
                  {busy ? 'Checking…' : 'Confirm'}
                </button>
                <button className="btn ghost small" onClick={reset}>
                  Cancel
                </button>
              </div>
              {error && <p className="gate-error">{error}</p>}
            </div>
          )}

          {disabling && (
            <div className="sec-setup">
              {/* A current code is required to turn it off. Without that, a
                  stolen session could strip the factor, which would leave it
                  protecting nothing it didn't already protect. */}
              <p>Enter a current code from your authenticator to turn this off:</p>
              <div className="sec-code-row">
                <input
                  className="code-input small"
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                    setError('')
                  }}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="123456"
                  aria-label="Authenticator code"
                  autoFocus
                />
                <button
                  className="btn primary small"
                  disabled={code.length !== 6 || busy}
                  onClick={() => void submit()}
                >
                  {busy ? 'Checking…' : 'Turn off'}
                </button>
                <button className="btn ghost small" onClick={reset}>
                  Cancel
                </button>
              </div>
              {error && <p className="gate-error">{error}</p>}
            </div>
          )}

          <div className="sec-row disabled">
            <div className="sec-row-text">
              <strong>Verify with UCI login</strong>
              <span>
                Coming soon. Real enrollment verification runs through the university’s identity
                system (UCI OIT) and needs an official partnership — including Duo the way UCI
                uses it, with a push to your phone. We won’t fake either.
              </span>
            </div>
            <span className="sec-badge">Not yet</span>
          </div>
        </div>
      </div>
    </div>
  )
}
