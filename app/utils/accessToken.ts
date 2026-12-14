export type AccessTokenClaims = { sub: string; email?: string; sessionId?: string }

/**
 * Who an access token says it is for, or null if it can't be read.
 *
 * The signature is NOT checked, so this must never decide what someone may see
 * or do; Row-Level Security does that. It is for noticing that the session now
 * belongs to someone else when the check that would normally say so has failed.
 */
export function accessTokenClaims(token: string | null | undefined): AccessTokenClaims | null {
  try {
    const payload = token!.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/')
    // atob gives one character per byte; names outside ASCII need decoding.
    const bytes = Uint8Array.from(atob(payload), (char) => char.charCodeAt(0))
    const { sub, email, session_id: sessionId } = JSON.parse(new TextDecoder().decode(bytes))

    if (typeof sub !== 'string' || !sub) return null
    return {
      sub,
      ...(typeof email === 'string' && { email }),
      ...(typeof sessionId === 'string' && { sessionId })
    }
  } catch {
    return null
  }
}
