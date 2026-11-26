import { safeEqual } from './session.js'

/**
 * Signing in for App Review.
 *
 * Apple's reviewer needs to get past sign-in, and TeamUp's sign-in is a code
 * sent to an @uci.edu inbox they don't have. "No bypass" still holds for
 * every real account; this is one account, defined outside the code:
 *
 *   APP_REVIEW_EMAIL  the review account's address. It must end in
 *                     @teamup.invalid: .invalid is reserved (RFC 2606), so
 *                     it can never be anybody's real mailbox.
 *   APP_REVIEW_CODE   the 6 digits that stand in for the emailed code.
 *
 * Unset either and the account can't sign in at all. Both go in App Store
 * Connect's review notes and nowhere else; rotate the code after a review.
 *
 * What makes it safe to hand out is the cohort, not the code: the account is
 * created in the 'review' cohort, which sees only the demo students seeded
 * for it and is invisible to everyone real (see `cohort` in db/schema.sql).
 * Whoever holds these credentials can reach nobody.
 */
export const REVIEW_DOMAIN = '@teamup.invalid'

const configured = () => {
  const email = process.env.APP_REVIEW_EMAIL?.trim().toLowerCase()
  const code = process.env.APP_REVIEW_CODE?.trim()
  if (!email || !code || !email.endsWith(REVIEW_DOMAIN) || !/^\d{6}$/.test(code)) return null
  return { email, code }
}

/** true only for the configured review address, and only while it's configured */
export const isReviewEmail = (email: string) => configured()?.email === email.toLowerCase()

export function reviewCodeMatches(email: string, code: string): boolean {
  const c = configured()
  return !!c && c.email === email.toLowerCase() && safeEqual(c.code, code)
}
