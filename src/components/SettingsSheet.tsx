import { useEffect, useRef, useState } from 'react'
import { useTheme } from '../theme'
import { profileLine, profileStatus } from '../logic/profile'
import { useStore } from '../state/store'
import { Avatar } from './Avatar'
import { ChevronIcon, XIcon } from './Icons'
import { ProfileSetup } from './ProfileSetup'
import { LegalSheet } from './LegalSheet'
import { SecuritySheet } from './SecuritySheet'
import { useFocusTrap } from './useFocusTrap'

/**
 * The settings hub: everything collected at signup is editable here at any
 * time. Profile fields (name, photo, year, major, bio, skills, classes,
 * clubs, commitment, year-matching) live in the ProfileSetup editor; the
 * quick toggles and account security sit inline.
 */
export function SettingsSheet({ onClose }: { onClose: () => void }) {
  const { state, matches, toggleOpenToJoin, updateMe, signOut, setBlocked, userById } = useStore()
  const me = state.me
  const [editingProfile, setEditingProfile] = useState<number | null>(null)
  const [securityOpen, setSecurityOpen] = useState(false)
  const [theme, setTheme] = useTheme()
  const profile = profileStatus(me)
  const closeRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  useFocusTrap(dialogRef)

  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="sheet-backdrop setup-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        className="setup settings-hub"
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="setup-head">
          <div>
            <p className="setup-step-label">Your account</p>
            <h2>Settings</h2>
          </div>
          <button ref={closeRef} className="sheet-close static" onClick={onClose} aria-label="Close">
            <XIcon size={14} />
          </button>
        </header>

        <div className="setup-body">
          <button className="settings-profile" onClick={() => setEditingProfile(profile.nextStep)}>
            <Avatar name={me.name} photoUrl={me.photoUrl} size={52} />
            <span className="settings-profile-text">
              <strong>{me.name}</strong>
              <span>{profileLine(me)}</span>
              <em>
                {me.skills.length} skills · {me.classes.length} classes ·{' '}
                {me.clubs?.length ?? 0} clubs
              </em>
            </span>
            <span className="row-chevron" aria-hidden="true">
              <ChevronIcon />
            </span>
          </button>
          <p className="settings-note-line">
            {profile.complete
              ? 'Edit your name, photo, year, major, bio, skills, classes, clubs, and commitment.'
              : `Profile ${profile.percent}% complete. Next up: ${profile.nextLabel}.`}
          </p>

          <div className="sec-row">
            <div className="sec-row-text">
              <strong>Open to join</strong>
              <span>Let others find you without building a court.</span>
            </div>
            <span className={`switch ${state.me.openToJoin !== false ? 'on' : ''}`}>
              <input type="checkbox" checked={state.me.openToJoin !== false} onChange={toggleOpenToJoin} />
            </span>
          </div>

          <div className="sec-row">
            <div className="sec-row-text">
              <strong>Use my year in matching</strong>
              <span>A gentle similar-year nudge. Optional, never a filter.</span>
            </div>
            <span className={`switch ${me.matchOnYear !== false ? 'on' : ''}`}>
              <input
                type="checkbox"
                checked={me.matchOnYear !== false}
                onChange={() => updateMe({ matchOnYear: me.matchOnYear === false })}
              />
            </span>
          </div>

          <div className="sec-row">
            <div className="sec-row-text">
              <strong>Dark mode</strong>
              <span>The court&apos;s night-game look, everywhere. Saved on this device.</span>
            </div>
            <span className={`switch ${theme === 'dark' ? 'on' : ''}`}>
              <input
                type="checkbox"
                aria-label="Dark mode"
                checked={theme === 'dark'}
                onChange={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              />
            </span>
          </div>

          {/* Say plainly whether anything is being saved. There is no local
              mode to fall back to, so this is either connected or it isn't. */}
          {state.backend === 'checking' ? (
            <p className="settings-note-line warn">Checking for a connection…</p>
          ) : state.backend === 'live' ? (
            <p className="settings-note-line">
              Profile, teams, matches and chats are saved to your account.
            </p>
          ) : (
            <p className="settings-note-line warn">
              Can&apos;t reach TeamUp. Nothing you change right now will be saved.
            </p>
          )}

          <div className="sec-row">
            <div className="sec-row-text">
              <strong>Account &amp; security</strong>
              <span>
                {me.email ?? 'UCI email'} · 2FA {me.totpEnabled ? 'on' : 'off'} ·{' '}
                {matches.length} {matches.length === 1 ? 'match' : 'matches'}
              </span>
            </div>
            <button className="btn ghost small" onClick={() => setSecurityOpen(true)}>
              Manage
            </button>
          </div>

          {/* Only shown once there's someone in it. Blocking happens on a
              person (their profile, a chat); this is just the way back. */}
          {state.blocked.length > 0 && (
            <div className="blocked-list">
              <strong>Blocked</strong>
              <span>They can’t find or message you, and weren’t told.</span>
              <ul>
                {state.blocked.map((id) => {
                  const u = userById(id)
                  return (
                    <li key={id}>
                      <Avatar name={u?.name ?? '?'} photoUrl={u?.photoUrl ?? ''} size={32} />
                      <span className="blocked-name">{u?.name ?? 'Someone you blocked'}</span>
                      <button className="btn ghost small" onClick={() => setBlocked(id, false)}>
                        Unblock
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}

          <div className="sec-row">
            <div className="sec-row-text">
              <strong>Sign out</strong>
              <span>Ends this session on this device.</span>
            </div>
            <button className="btn ghost small" onClick={() => void signOut()}>
              Sign out
            </button>
          </div>

          <LegalLinks />
          <DeleteAccount />
        </div>

        {editingProfile !== null && (
          <ProfileSetup editMode startStep={editingProfile} onDone={() => setEditingProfile(null)} />
        )}
        {securityOpen && <SecuritySheet onClose={() => setSecurityOpen(false)} />}
      </div>
    </div>
  )
}

/** the policy, the terms and a way to reach a person (App Store 1.2, 5.1.1) */
function LegalLinks() {
  const [open, setOpen] = useState<null | 'privacy' | 'terms' | 'support'>(null)
  return (
    <div className="legal-links">
      <button className="btn ghost small" onClick={() => setOpen('privacy')}>
        Privacy policy
      </button>
      <button className="btn ghost small" onClick={() => setOpen('terms')}>
        Terms
      </button>
      <button className="btn ghost small" onClick={() => setOpen('support')}>
        Contact &amp; support
      </button>
      {open && <LegalSheet page={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

/**
 * Deleting the account. Two steps, the second asking you to type DELETE,
 * because it's the one action in the app that can't be undone or asked
 * back: the teams you run go with it, and your messages leave other
 * people's chats.
 */
function DeleteAccount() {
  const { state, deleteAccount } = useStore()
  const [armed, setArmed] = useState(false)
  const [typed, setTyped] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const needsCode = !!state.me.totpEnabled

  if (!armed) {
    return (
      <div className="sec-row">
        <div className="sec-row-text">
          <strong>Delete account</strong>
          <span>Your profile, teams you run, and your messages. Permanent.</span>
        </div>
        <button className="btn ghost small danger-text" onClick={() => setArmed(true)}>
          Delete
        </button>
      </div>
    )
  }
  const ready = typed.trim() === 'DELETE' && (!needsCode || code.trim().length === 6)
  return (
    <div className="delete-account" role="group" aria-label="Delete account">
      <strong>Delete your account?</strong>
      <ul>
        <li>Your profile, swipes, saved people and blocks are erased.</li>
        <li>Teams you run are disbanded, and everyone on them is told.</li>
        <li>Messages you sent disappear from other people’s chats.</li>
        <li>Reports you made or that were made about you are kept for safety.</li>
      </ul>
      <label>
        Type DELETE to confirm
        <input value={typed} onChange={(e) => setTyped(e.target.value)} autoCapitalize="characters" autoComplete="off" />
      </label>
      {needsCode && (
        <label>
          Code from your authenticator app
          <input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" maxLength={6} autoComplete="one-time-code" />
        </label>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="delete-account-actions">
        <button className="btn ghost small" onClick={() => setArmed(false)} disabled={busy}>
          Cancel
        </button>
        <button
          className="btn primary small danger"
          disabled={!ready || busy}
          onClick={() => {
            setBusy(true)
            setError('')
            deleteAccount(needsCode ? code.trim() : undefined).catch((err: unknown) => {
              setError((err as Error).message || 'That didn’t work. Try again.')
              setBusy(false)
            })
          }}
        >
          {busy ? 'Deleting…' : 'Delete my account'}
        </button>
      </div>
    </div>
  )
}
