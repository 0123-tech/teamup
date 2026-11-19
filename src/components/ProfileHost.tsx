import { useCallback, useState, type ReactNode } from 'react'
import { scoreCandidate } from '../logic/matching'
import { OpenProfileContext } from '../state/profile'
import { ME_ID } from '../data/seed'
import { useStore } from '../state/store'
import { ProfileSheet } from './ProfileSheet'

/** Mounts the one shared profile sheet; see src/state/profile.ts. */
export function ProfileHost({
  children,
  onInterested,
}: {
  children: ReactNode
  /** a yes from the sheet, so the app can toast it */
  onInterested: (name: string, mutual: boolean) => void
}) {
  const { state, userById, interestedInYou, deprioritized } = useStore()
  const [openId, setOpenId] = useState<string | null>(null)
  // your own face opens nothing: Settings is where you edit yourself
  const open = useCallback((userId: string) => {
    if (userId && userId !== ME_ID) setOpenId(userId)
  }, [])
  const user = openId ? userById(openId) : undefined
  const scored = user
    ? scoreCandidate(user, { viewer: state.me, interestedInYou, deprioritized })
    : undefined

  return (
    <OpenProfileContext.Provider value={open}>
      {children}
      {user && scored && (
        <ProfileSheet
          scored={scored}
          onInterested={() => onInterested(user.name, scored.wantsYou)}
          onClose={() => setOpenId(null)}
        />
      )}
    </OpenProfileContext.Provider>
  )
}
