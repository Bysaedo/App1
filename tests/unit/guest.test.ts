import { describe, it, expect } from 'vitest'
import { guestCredentials } from '../../app/utils/guest'

const guestEmail = 'guest@example.com'
const guestPassword = 'look-around'

describe('guestCredentials', () => {
  it('is off when nothing is set', () => {
    expect(guestCredentials({})).toBeNull()
  })

  it('is off when both values are blank, which is the default', () => {
    expect(guestCredentials({ guestEmail: '', guestPassword: '' })).toBeNull()
  })

  it('treats whitespace as blank', () => {
    expect(guestCredentials({ guestEmail: '  ', guestPassword: '\t' })).toBeNull()
    expect(guestCredentials({ guestEmail, guestPassword: ' ' })).toBeNull()
  })

  it('is off when only one of the two is set', () => {
    expect(guestCredentials({ guestEmail, guestPassword: '' })).toBeNull()
    expect(guestCredentials({ guestEmail: '', guestPassword })).toBeNull()
  })

  it('returns the login when both are set', () => {
    expect(guestCredentials({ guestEmail, guestPassword })).toEqual({
      email: guestEmail,
      password: guestPassword
    })
  })

  it('trims both values, as the reset script does when it sets the login', () => {
    expect(
      guestCredentials({ guestEmail: ` ${guestEmail} `, guestPassword: ` ${guestPassword} ` })
    ).toEqual({ email: guestEmail, password: guestPassword })
  })

  it('accepts an all-digit password, which Nuxt hands over as a number', () => {
    expect(guestCredentials({ guestEmail, guestPassword: 123456 })).toEqual({
      email: guestEmail,
      password: '123456'
    })
  })
})
