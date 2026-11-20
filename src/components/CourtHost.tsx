import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { OpenCourtContext } from '../state/court'
import { useStore } from '../state/store'
import { XIcon } from './Icons'
import { TeamCard } from './TeamCard'

/**
 * Mounts the one shared court sheet: the court card in full, with the roster
 * and each person's role. It's where an invite from chat lands, and where you
 * accept it.
 */
export function CourtHost({ children }: { children: ReactNode }) {
  const { teamById } = useStore()
  const [openId, setOpenId] = useState<string | null>(null)
  const open = useCallback((teamId: string) => setOpenId(teamId), [])
  const close = useCallback(() => setOpenId(null), [])
  const team = openId ? teamById(openId) : undefined

  useEffect(() => {
    if (!openId) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openId, close])

  return (
    <OpenCourtContext.Provider value={open}>
      {children}
      {team && (
        <div className="sheet-backdrop" onClick={close}>
          <div
            className="sheet court-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={team.name}
            onClick={(e) => e.stopPropagation()}
          >
            <button className="ps-icon-btn right court-sheet-close" onClick={close} aria-label="Close court">
              <XIcon size={14} />
            </button>
            <TeamCard team={team} detailed />
          </div>
        </div>
      )}
    </OpenCourtContext.Provider>
  )
}
