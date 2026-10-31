import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * TOTP (RFC 6238), SERVER-SIDE.
 *
 * It has to be server-side to mean anything. The previous version generated
 * the secret in the browser, verified the code in the browser, and set
 * `totpEnabled` on the local store — which `PATCH /api/profile` didn't even
 * accept, so it never reached the database and reset on reload. A second
 * factor the client decides about is not a second factor; it's the same
 * mistake as checking an email code in the page that generated it.
 *
 * Uses node:crypto rather than Web Crypto on purpose: it's synchronous, and
 * Vercel compiles `api/` with an older `lib` than this repo declares, so
 * global Web Crypto typings there are a risk that buys nothing.
 *
 * Six digits, 30-second step, SHA-1 — not a preference, it's what every
 * authenticator assumes when the URI omits them. Duo Mobile, Google
 * Authenticator, 1Password and Authy all read the same enrollment.
 */

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const DIGITS = 6
const STEP = 30

/** 20 bytes = 160 bits, the RFC's recommendation for SHA-1 HMAC */
export function generateSecret(bytes = 20): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of randomBytes(bytes)) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31]
  return out
}

function base32Decode(secret: string): Buffer {
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, '')
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const ch of clean) {
    value = (value << 5) | B32.indexOf(ch)
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

function hotp(secret: string, counter: number): string {
  const buf = Buffer.alloc(8)
  // counters stay well under 2^32 for the next few millennia
  buf.writeUInt32BE(counter, 4)
  const mac = createHmac('sha1', base32Decode(secret)).update(buf).digest()
  const offset = mac[mac.length - 1] & 0xf
  const code =
    (((mac[offset] & 0x7f) << 24) |
      (mac[offset + 1] << 16) |
      (mac[offset + 2] << 8) |
      mac[offset + 3]) %
    10 ** DIGITS
  return String(code).padStart(DIGITS, '0')
}

/**
 * Accepts the current window ±1, which absorbs clock drift and the case of
 * typing a code as it rolls over. Compared with timingSafeEqual: the window
 * makes three comparisons per attempt, and a timing side channel on any of
 * them is a free oracle.
 */
export function verifyTotp(secret: string, code: string): boolean {
  const given = code.replace(/\D/g, '')
  if (given.length !== DIGITS) return false
  const counter = Math.floor(Date.now() / 1000 / STEP)
  let ok = false
  for (const c of [counter, counter - 1, counter + 1]) {
    const expected = Buffer.from(hotp(secret, c))
    // lengths are equal by construction, so this never throws
    if (timingSafeEqual(expected, Buffer.from(given))) ok = true
  }
  return ok
}

/**
 * The code an authenticator would be showing right now.
 *
 * The server never needs this — it verifies, it doesn't generate — but
 * scripts/check-api.ts does, to act as the authenticator and prove the
 * sign-in challenge actually holds. Exported rather than reimplemented there
 * so there is one definition of what a valid code is.
 */
export const totpNow = (secret: string): string =>
  hotp(secret, Math.floor(Date.now() / 1000 / STEP))

/**
 * The enrollment URI. Every authenticator reads this, and on a phone TAPPING
 * it opens the app directly with the account filled in — which beats a QR
 * code when the app and the authenticator are on the same device.
 *
 * The label carries the account so somebody with several entries can tell
 * them apart; the issuer is what the app shows as the heading.
 */
export function otpauthUri(secret: string, account: string): string {
  const label = encodeURIComponent(`TeamUp:${account}`)
  const params = new URLSearchParams({
    secret,
    issuer: 'TeamUp',
    algorithm: 'SHA1',
    digits: String(DIGITS),
    period: String(STEP),
  })
  return `otpauth://totp/${label}?${params.toString()}`
}

/** 4-char groups, for the people who type the key in by hand */
export const prettySecret = (s: string) => s.match(/.{1,4}/g)?.join(' ') ?? s
