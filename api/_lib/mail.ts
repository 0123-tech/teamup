import { ApiError } from './http.js'

/**
 * Transactional email, via Resend's HTTP API.
 *
 * No SDK: one POST with a bearer token is the whole integration, and a
 * dependency for that would be more code than it saves.
 *
 * `RESEND_API_KEY` comes from the Vercel Marketplace integration
 * (`vercel integration add resend/resend-email`). WITHOUT IT, SENDING FAILS
 * LOUDLY — it must never fall back to logging the code, returning it in the
 * response, or letting the sign-in through. Any of those would recreate the
 * exact hole this replaced: a verification step that verifies nothing. The
 * old in-browser code generator was removed for the same reason.
 */

const FROM = process.env.MAIL_FROM ?? 'TeamUp <onboarding@resend.dev>'

/**
 * `onboarding@resend.dev` is Resend's shared test sender and it will only
 * deliver to the address that owns the Resend account. Reaching real students
 * needs a verified domain and MAIL_FROM pointed at it; until then every
 * student but one gets a 403 from Resend, which this surfaces rather than
 * swallows.
 */
export const usingTestSender = () => FROM.includes('@resend.dev')

export interface Mail {
  to: string
  subject: string
  text: string
  html?: string
}

export async function send(mail: Mail): Promise<void> {
  const key = process.env.RESEND_API_KEY
  if (!key) {
    throw new ApiError(
      503,
      'Email isn’t set up on this deployment yet, so we can’t send you a code.',
    )
  }

  let res: Response
  try {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: FROM,
        to: [mail.to],
        subject: mail.subject,
        text: mail.text,
        ...(mail.html ? { html: mail.html } : {}),
      }),
    })
  } catch {
    throw new ApiError(503, 'Couldn’t reach our email service. Try again in a moment.')
  }

  if (!res.ok) {
    // Resend's message names the real cause (unverified domain, bad key, a
    // test sender refusing a third-party address). Log it in full, because
    // every one of those is an operator problem, not a student's — and tell
    // the student only that it didn't send.
    const detail = await res.text().catch(() => '')
    console.error(`[mail] resend ${res.status}: ${detail.slice(0, 400)}`)
    throw new ApiError(503, 'We couldn’t send that email. Try again in a moment.')
  }
}

/**
 * The sign-in code email. Plain text alongside the HTML: a code is the one
 * thing that must survive a client that refuses to render HTML, and plain
 * text keeps it out of spam folders better than markup alone.
 */
export const signInCode = (code: string, minutes: number): Mail => ({
  to: '',
  subject: `${code} is your TeamUp code`,
  text: [
    `Your TeamUp sign-in code is ${code}.`,
    '',
    `It expires in ${minutes} minutes and works once.`,
    '',
    "If you didn't try to sign in, you can ignore this email — somebody typed",
    'your address and this is what stopped them getting in.',
  ].join('\n'),
  html: [
    '<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:420px">',
    '<p style="font-size:15px;color:#333">Your TeamUp sign-in code:</p>',
    `<p style="font-size:34px;font-weight:700;letter-spacing:5px;margin:18px 0">${code}</p>`,
    `<p style="font-size:14px;color:#666">Expires in ${minutes} minutes. Works once.</p>`,
    '<p style="font-size:13px;color:#888;margin-top:22px">If you didn’t try to sign in, ',
    'you can ignore this email — somebody typed your address, and this is what ',
    'stopped them getting in.</p>',
    '</div>',
  ].join(''),
})
