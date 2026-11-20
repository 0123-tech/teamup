import { createContext, useContext } from 'react'

/**
 * Open any court in full from anywhere — a Find card, an invite in chat.
 * CourtHost (mounted once in App) owns the sheet. Same shape as profile.ts.
 */
export const OpenCourtContext = createContext<((teamId: string) => void) | null>(null)

export const useOpenCourt = () => useContext(OpenCourtContext)
