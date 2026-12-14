import { describe, it, expect } from 'vitest'
import { accessTokenClaims } from '../../app/utils/accessToken'
import { fakeAccessToken } from '../stubs/access-token'

describe('accessTokenClaims', () => {
  it('reads who the token is for', () => {
    const token = fakeAccessToken({ sub: 'user-1', email: 'sam@example.com', exp: 1 })
    expect(accessTokenClaims(token)).toEqual({ sub: 'user-1', email: 'sam@example.com' })
  })

  it('reads a token whose encoding uses the URL-safe characters and non-English text', () => {
    const claims = { sub: 'user-1', email: 'zoë??>>~~ÿ@example.com' }
    const token = fakeAccessToken(claims)
    // Otherwise this would not be testing what it says.
    expect(token.split('.')[1]).toMatch(/[-_]/)
    expect(accessTokenClaims(token)).toEqual(claims)
  })

  it('reads which session it belongs to', () => {
    const token = fakeAccessToken({ sub: 'user-1', session_id: 'session-1' })
    expect(accessTokenClaims(token)).toEqual({ sub: 'user-1', sessionId: 'session-1' })
  })

  it('leaves the email out when the token has none', () => {
    expect(accessTokenClaims(fakeAccessToken({ sub: 'user-1' }))).toEqual({ sub: 'user-1' })
  })

  it.each([
    ['missing', undefined],
    ['null', null],
    ['empty', ''],
    ['not a token', 'token'],
    ['not base64', 'a.%%%.c'],
    ['not JSON', `a.${Buffer.from('hello').toString('base64url')}.c`],
    ['JSON null', `a.${Buffer.from('null').toString('base64url')}.c`],
    ['without a user', fakeAccessToken({ email: 'sam@example.com' })],
    ['with a user that is not text', fakeAccessToken({ sub: 7 })]
  ])('returns null for a token that is %s', (_what, token) => {
    expect(accessTokenClaims(token)).toBeNull()
  })
})
