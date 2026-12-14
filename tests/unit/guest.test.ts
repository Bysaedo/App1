import { describe, it, expect } from 'vitest'
import { guestCredentials, isGuestEmail } from '../../app/utils/guest'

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

describe('isGuestEmail', () => {
  const credentials = { email: 'Guest@Example.com', password: guestPassword }

  it('matches whatever the capitals, since Supabase stores emails in lower case', () => {
    expect(isGuestEmail('guest@example.com', credentials)).toBe(true)
  })

  it('does not match another address, or none', () => {
    expect(isGuestEmail('sam@example.com', credentials)).toBe(false)
    expect(isGuestEmail(undefined, credentials)).toBe(false)
  })

  it('never matches when guest access is off', () => {
    expect(isGuestEmail('guest@example.com', null)).toBe(false)
    expect(isGuestEmail(undefined, null)).toBe(false)
  })
})
