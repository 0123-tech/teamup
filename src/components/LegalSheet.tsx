import { useEffect, useRef } from 'react'
import { XIcon } from './Icons'
import { useFocusTrap } from './useFocusTrap'

const TITLES = { privacy: 'Privacy policy', terms: 'Terms', support: 'Contact & support' } as const

/**
 * The public policy pages (public/legal/), shown inside the app.
 *
 * One copy of each page, not one for the web and one for the app: the same
 * file is the App Store's privacy URL, the link under the sign-in button and
 * this sheet. It's framed rather than linked because in the iOS app a link
 * would navigate the whole web view away with no way back. The pages ship
 * inside the app bundle, so this works offline too.
 */
export function LegalSheet({ page, onClose }: { page: keyof typeof TITLES; onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null)
  useFocusTrap(dialogRef)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  return (
    <div
      className="sheet-backdrop setup-backdrop legal-backdrop"
      onClick={(e) => {
        e.stopPropagation()
        onClose()
      }}
    >
      <div
        ref={dialogRef}
        className="setup legal-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={TITLES[page]}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="setup-head">
          <div>
            <p className="setup-step-label">TeamUp</p>
            <h2>{TITLES[page]}</h2>
          </div>
          <button className="sheet-close static" onClick={onClose} aria-label="Close">
            <XIcon size={14} />
          </button>
        </header>
        <iframe className="legal-frame" title={TITLES[page]} src={`${import.meta.env.BASE_URL}legal/${page}.html?theme=${document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'}`} />
      </div>
    </div>
  )
}
