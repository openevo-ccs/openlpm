// Identifiers that also work where the browser offers no crypto.subtle or crypto.randomUUID
// (a page served over plain http, such as the working copy on the home server).

function sha1(bytes: Uint8Array): Uint8Array {
  const length = (((bytes.length + 8) >> 6) + 1) << 6
  const m = new Uint8Array(length)
  m.set(bytes)
  m[bytes.length] = 0x80
  const view = new DataView(m.buffer)
  view.setUint32(length - 4, bytes.length * 8)
  const h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0]
  const w = new Uint32Array(80)
  const rot = (x: number, n: number) => (x << n) | (x >>> (32 - n))
  for (let at = 0; at < length; at += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(at + i * 4)
    for (let i = 16; i < 80; i++) w[i] = rot(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1)
    let [a, b, c, d, e] = h
    for (let i = 0; i < 80; i++) {
      const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999] : i < 40 ? [b ^ c ^ d, 0x6ed9eba1] : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6]
      const t = (rot(a, 5) + f + e + k + w[i]) | 0
      e = d; d = c; c = rot(b, 30); b = a; a = t
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0; h[4] = (h[4] + e) | 0
  }
  const out = new Uint8Array(20)
  const o = new DataView(out.buffer)
  h.forEach((x, i) => o.setUint32(i * 4, x))
  return out
}

function format(bytes: Uint8Array, version: number): string {
  const b = bytes.slice(0, 16)
  b[6] = (b[6] & 0x0f) | (version << 4)
  b[8] = (b[8] & 0x3f) | 0x80
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** The namespace for web addresses from RFC 4122. */
const NAMESPACE = [0x6b, 0xa7, 0xb8, 0x11, 0x9d, 0xad, 0x11, 0xd1, 0x80, 0xb4, 0x00, 0xc0, 0x4f, 0xd4, 0x30, 0xc8]

/** The same name always gives the same identifier (UUID version 5). */
export function uuidFromName(name: string): string {
  return format(sha1(new Uint8Array([...NAMESPACE, ...new TextEncoder().encode(name)])), 5)
}

/** A new random identifier (UUID version 4). */
export function newUuid(): string {
  return format(crypto.getRandomValues(new Uint8Array(16)), 4)
}
