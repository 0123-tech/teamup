import { useEffect, useRef, useState } from 'react'
import { generateSecret, prettySecret, verifyTotp } from '../logic/totp'
import { useStore } from '../state/store'
import { XIcon } from './Icons'

/**
 * Account security for the TeamUp account: email status, real RFC-6238 TOTP
 * 2FA, and an honestly-disabled UCI SSO row.
 *
 * Nothing in here is mocked. The old SMS factor generated and checked its own
 * code in the browser, which verifies nothing, so it's gone until there's a
 * provider (Twilio et al.) behind the API. True UCI enrollment verification
 * requires a university OIT partnership (SAML/Shibboleth or OAuth) and cannot
 * be self-implemented here.
 */
export function SecuritySheet({ onClose }: { onClose: () => void }) {
  const { state, updateMe } = useStore()
  const me = state.me
  const closeRef = useRef<HTMLButtonElement>(null)

  const [totpSetup, setTotpSetup] = useState<string | null>(null) // pending secret
  const [totpCode, setTotpCode] = useState('')
  const [totpError, setTotpError] = useState('')

  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const startTotp = () => {
    setTotpSetup(generateSecret())
    setTotpCode('')
    setTotpError('')
  }

  const confirmTotp = async () => {
    if (!totpSetup) return
    if (await verifyTotp(totpSetup, totpCode)) {
      updateMe({ totpSecret: totpSetup, totpEnabled: true })
      setTotpSetup(null)
    } else {
      setTotpError('That code didn’t match. Check your authenticator and try again.')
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
                {me.email ?? 'Your @uci.edu address'}. Email verification is switched off while
                we test — we're not going to show a green check we haven't earned.
              </span>
            </div>
            <span className="sec-badge">Not verified</span>
          </div>

          <div className="sec-row">
            <div className="sec-row-text">
              <strong>Authenticator app</strong>
              <span>Six-digit codes from Google Authenticator, Authy, or 1Password.</span>
            </div>
            {me.totpEnabled ? (
              <button
                className="btn ghost small"
                onClick={() => updateMe({ totpEnabled: false, totpSecret: undefined })}
              >
                Turn off
              </button>
            ) : totpSetup ? null : (
              <button className="btn primary small" onClick={startTotp}>
                Set up
              </button>
            )}
            {me.totpEnabled && <span className="sec-badge on">On</span>}
          </div>

          {totpSetup && (
            <div className="sec-setup">
              <p>1. In your authenticator app, add an account with this key:</p>
              <code className="sec-secret">{prettySecret(totpSetup)}</code>
              <p>2. Enter the 6-digit code it shows:</p>
              <div className="sec-code-row">
                <input
                  className="code-input small"
                  value={totpCode}
                  onChange={(e) => {
                    setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                    setTotpError('')
                  }}
                  inputMode="numeric"
                  placeholder="123456"
                  aria-label="Authenticator code"
                />
                <button className="btn primary small" disabled={totpCode.length !== 6} onClick={confirmTotp}>
                  Confirm
                </button>
                <button className="btn ghost small" onClick={() => setTotpSetup(null)}>
                  Cancel
                </button>
              </div>
              {totpError && <p className="gate-error">{totpError}</p>}
            </div>
          )}

          <div className="sec-row disabled">
            <div className="sec-row-text">
              <strong>Verify with UCI login</strong>
              <span>
                Coming soon. Real enrollment verification runs through the university’s identity
                system (UCI OIT) and needs an official partnership. We won’t fake it.
              </span>
            </div>
            <span className="sec-badge">Not yet</span>
          </div>
        </div>
      </div>
    </div>
  )
}
