import { useEffect, useRef, useState } from 'react'
import { useTheme } from '../theme'
import { profileLine, profileStatus } from '../logic/profile'
import { useStore } from '../state/store'
import { Avatar } from './Avatar'
import { ChevronIcon, XIcon } from './Icons'
import { ProfileSetup } from './ProfileSetup'
import { SecuritySheet } from './SecuritySheet'
import { useFocusTrap } from './useFocusTrap'

/**
 * The settings hub: everything collected at signup is editable here at any
 * time. Profile fields (name, photo, year, major, bio, skills, classes,
 * clubs, commitment, year-matching) live in the ProfileSetup editor; the
 * quick toggles and account security sit inline.
 */
export function SettingsSheet({ onClose }: { onClose: () => void }) {
  const { state, matches, toggleOpenToJoin, updateMe, signOut } = useStore()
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
                {matches.length} teammates
              </span>
            </div>
            <button className="btn ghost small" onClick={() => setSecurityOpen(true)}>
              Manage
            </button>
          </div>

          <div className="sec-row">
            <div className="sec-row-text">
              <strong>Sign out</strong>
              <span>Ends this session on this device.</span>
            </div>
            <button className="btn ghost small" onClick={() => void signOut()}>
              Sign out
            </button>
          </div>
        </div>

        {editingProfile !== null && (
          <ProfileSetup editMode startStep={editingProfile} onDone={() => setEditingProfile(null)} />
        )}
        {securityOpen && <SecuritySheet onClose={() => setSecurityOpen(false)} />}
      </div>
    </div>
  )
}
