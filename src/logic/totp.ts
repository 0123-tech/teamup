/**
 * Real TOTP (RFC 6238) via Web Crypto — this is genuinely functional: add
 * the secret to Google Authenticator / Authy / 1Password and codes verify.
 * Scope note: this secures the TeamUp ACCOUNT only. It is not, and cannot
 * be, UCI enrollment verification — that requires UCI OIT (SAML/Shibboleth
 * or OAuth via the university), which needs an official partnership.
 */

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function generateSecret(length = 20): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length))
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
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

function base32Decode(secret: string): Uint8Array<ArrayBuffer> {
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
  const buf = new Uint8Array(new ArrayBuffer(out.length))
  buf.set(out)
  return buf
}

async function hotp(secret: string, counter: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    base32Decode(secret),
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign'],
  )
  const buf = new ArrayBuffer(8)
  const view = new DataView(buf)
  view.setUint32(4, counter) // counters stay < 2^32 for the next few millennia
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, buf))
  const offset = mac[mac.length - 1] & 0xf
  const code =
    (((mac[offset] & 0x7f) << 24) |
      (mac[offset + 1] << 16) |
      (mac[offset + 2] << 8) |
      mac[offset + 3]) %
    1_000_000
  return String(code).padStart(6, '0')
}

export async function totpNow(secret: string, step = 30): Promise<string> {
  return hotp(secret, Math.floor(Date.now() / 1000 / step))
}

/** accepts the current window ±1 to absorb clock drift */
export async function verifyTotp(secret: string, code: string, step = 30): Promise<boolean> {
  const counter = Math.floor(Date.now() / 1000 / step)
  for (const c of [counter, counter - 1, counter + 1]) {
    if ((await hotp(secret, c)) === code.trim()) return true
  }
  return false
}

/** format a secret in 4-char groups for manual entry */
export const prettySecret = (s: string) => s.match(/.{1,4}/g)?.join(' ') ?? s
