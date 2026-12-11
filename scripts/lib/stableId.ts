import { createHash } from 'node:crypto'

/**
 * A UUID that is the same every time for the same key.
 *
 * The demo reset recognises its own rows by id, not by name, so a row a visitor
 * renamed is still found and renamed back. That only works if every run of the
 * script computes the same ids, so they are derived from a fixed key rather than
 * generated randomly.
 *
 * Built like a version-5 UUID: the first 16 bytes of a SHA-1 of the key, with
 * the version and variant bits set so the result is a well-formed UUID.
 *
 * CHANGING THIS FUNCTION, OR THE PREFIX, CHANGES EVERY DEMO ID. Rows already in
 * the database would no longer be recognised as demo rows and the reset would
 * treat them as visitor-made. tests/unit/demoData.test.ts pins one value to
 * catch that.
 */
export function stableId(key: string): string {
  const bytes = createHash('sha1').update(`demo-kitchen:${key}`).digest().subarray(0, 16)

  bytes[6] = (bytes[6]! & 0x0f) | 0x50 // version 5
  bytes[8] = (bytes[8]! & 0x3f) | 0x80 // RFC 4122 variant

  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
