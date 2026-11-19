import { createContext, useContext } from 'react'

/**
 * Open anyone's profile sheet from anywhere: a court pad, a chat header, a
 * roster row. ProfileHost (mounted once in App) owns the sheet, so callers
 * pass an id and don't each carry their own copy of ProfileSheet.
 *
 * The default is a no-op so a component rendered outside the app shell (the
 * setup overlay, a test) just doesn't open anything instead of crashing.
 */
export const OpenProfileContext = createContext<(userId: string) => void>(() => {})

export const useOpenProfile = () => useContext(OpenProfileContext)
