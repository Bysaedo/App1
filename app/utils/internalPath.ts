/**
 * A saved path if it is a page in this app, otherwise null.
 *
 * The path comes from a cookie, so it can't be trusted to stay on this site.
 * Resolving it the way a browser would catches the spellings that a check for
 * "//" misses, such as "/\evil.example". Takes `unknown` because Nuxt parses
 * cookies, so a tampered one can be any type.
 */
export function internalPath(path: unknown): string | null {
  if (typeof path !== 'string' || !path.startsWith('/')) return null

  const here = 'https://app.invalid'
  try {
    return new URL(path, here).origin === here ? path : null
  } catch {
    return null
  }
}
