// @vitest-environment happy-dom
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { computed, ref } from 'vue'
import LoginPage from '../../app/pages/login.vue'
import AppIcon from '../../app/components/AppIcon.vue'
import Button from '../../app/components/ui/Button.vue'
import { useGuest } from '../../app/composables/useGuest'
import { guestCredentials } from '../../app/utils/guest'

const signInWithPassword = vi.fn()
const navigateTo = vi.fn()
/** Where the redirect middleware interrupted the user, if it did. */
const pluck = vi.fn()

const NO_GUEST = { guestEmail: '', guestPassword: '' }
const GUEST = { guestEmail: 'guest@example.com', guestPassword: 'look-around' }
let publicConfig = NO_GUEST

function mountPage() {
  return mount(LoginPage, { global: { components: { AppIcon, UiButton: Button } } })
}

/**
 * Guest access must be invisible until it is configured: with the guest
 * settings unset, the login page has to look exactly as it did before the
 * feature existed. The snapshot was taken from that earlier page, so if this
 * test fails, fix the page. Do not update the snapshot with `-u` unless the
 * login page itself was meant to change.
 */
beforeAll(() => {
  Object.assign(globalThis, {
    ref,
    computed,
    useGuest,
    guestCredentials,
    definePageMeta: () => {},
    useHead: () => {},
    navigateTo,
    useSupabaseClient: () => ({ auth: { signInWithPassword } }),
    useSupabaseCookieRedirect: () => ({ pluck }),
    useRuntimeConfig: () => ({ public: publicConfig })
  })
})

beforeEach(() => {
  publicConfig = NO_GUEST
  signInWithPassword.mockReset().mockResolvedValue({ error: null })
  navigateTo.mockReset().mockResolvedValue(undefined)
  pluck.mockReset().mockReturnValue(null)
})

/**
 * A copy of the page without comment nodes. Vue leaves a `<!--v-if-->`
 * placeholder wherever a condition is false, so a hidden element would change
 * the snapshot while changing nothing a visitor can see.
 */
function withoutComments(element: Element): Element {
  const copy = element.cloneNode(true) as Element
  const strip = (node: Node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === Node.COMMENT_NODE) child.remove()
      else strip(child)
    }
  }
  strip(copy)
  return copy
}

describe('with the guest settings unset', () => {
  it('renders the login page exactly as it was before guest access', () => {
    const page = withoutComments(mountPage().element)
    expect(page.innerHTML).not.toContain('<!--')
    expect(page).toMatchSnapshot()
  })

  it('offers no guest button, even with half the settings', () => {
    expect(mountPage().text()).not.toContain('guest')

    publicConfig = { ...GUEST, guestPassword: '' }
    expect(mountPage().text()).not.toContain('guest')
  })
})

describe('signing in with an email and password', () => {
  async function signIn(email: string, password: string) {
    const wrapper = mountPage()
    await wrapper.find('#email').setValue(email)
    await wrapper.find('#password').setValue(password)
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    return wrapper
  }

  it('sends what was typed, then goes home', async () => {
    const wrapper = await signIn('sam@example.com', 'correct horse')

    expect(signInWithPassword).toHaveBeenCalledExactlyOnceWith({
      email: 'sam@example.com',
      password: 'correct horse'
    })
    expect(navigateTo).toHaveBeenCalledExactlyOnceWith('/')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('trims the email but never the password', async () => {
    // A stray space is a typo in an email, but a real character in a password.
    await signIn(' sam@example.com ', ' correct horse ')

    expect(signInWithPassword).toHaveBeenCalledExactlyOnceWith({
      email: 'sam@example.com',
      password: ' correct horse '
    })
  })

  it('returns to the page the user was sent away from', async () => {
    pluck.mockReturnValue('/orders')
    await signIn('sam@example.com', 'correct horse')

    expect(navigateTo).toHaveBeenCalledExactlyOnceWith('/orders')
  })

  it('explains a wrong password and stays on the page', async () => {
    signInWithPassword.mockResolvedValue({
      error: { code: 'invalid_credentials', message: 'Invalid login credentials', status: 400 }
    })
    const wrapper = await signIn('sam@example.com', 'wrong')

    expect(wrapper.find('[role="alert"]').text()).toBe(
      "That email and password don't match an account. Check both and try again."
    )
    expect(navigateTo).not.toHaveBeenCalled()
    // The form is usable again, so they can have another go.
    expect(wrapper.find('button[type="submit"]').attributes('disabled')).toBeUndefined()
  })
})

describe('continuing as a guest', () => {
  beforeEach(() => {
    publicConfig = GUEST
  })

  function guestButton(wrapper: ReturnType<typeof mountPage>) {
    return wrapper.findAll('button').find((button) => button.text() === 'Continue as guest')!
  }

  async function continueAsGuest() {
    const wrapper = mountPage()
    await guestButton(wrapper).trigger('click')
    await flushPromises()
    return wrapper
  }

  it('signs in with the configured login, then goes home', async () => {
    await continueAsGuest()

    expect(signInWithPassword).toHaveBeenCalledExactlyOnceWith({
      email: GUEST.guestEmail,
      password: GUEST.guestPassword
    })
    expect(navigateTo).toHaveBeenCalledExactlyOnceWith('/')
  })

  it('goes home even if another account was sent away from a page', async () => {
    pluck.mockReturnValue('/inventory/a-venue-product')
    await continueAsGuest()

    expect(navigateTo).toHaveBeenCalledExactlyOnceWith('/')
    // Cleared as well as ignored, so it can't surprise whoever signs in next.
    expect(pluck).toHaveBeenCalledOnce()
  })

  it('ignores anything typed in the form', async () => {
    const wrapper = mountPage()
    await wrapper.find('#email').setValue('sam@example.com')
    await wrapper.find('#password').setValue('correct horse')
    await guestButton(wrapper).trigger('click')
    await flushPromises()

    expect(signInWithPassword).toHaveBeenCalledExactlyOnceWith({
      email: GUEST.guestEmail,
      password: GUEST.guestPassword
    })
  })

  it('blocks both buttons while signing in', async () => {
    signInWithPassword.mockReturnValue(new Promise(() => {}))
    const wrapper = await continueAsGuest()

    const buttons = wrapper.findAll('button')
    expect(buttons).toHaveLength(2)
    for (const button of buttons) expect(button.attributes('disabled')).toBeDefined()
    // The busy state belongs to the button that was pressed.
    expect(wrapper.find('button[type="submit"]').text()).toBe('Sign in')
  })

  it.each(['invalid_credentials', 'email_not_confirmed', 'user_banned'])(
    'says the demo is unavailable when the login fails with %s',
    async (code) => {
      signInWithPassword.mockResolvedValue({ error: { code, message: code, status: 400 } })
      const wrapper = await continueAsGuest()

      expect(wrapper.find('[role="alert"]').text()).toBe(
        'The demo is unavailable right now. Please try again later.'
      )
      expect(navigateTo).not.toHaveBeenCalled()
      expect(guestButton(wrapper).attributes('disabled')).toBeUndefined()
    }
  )

  it('asks for a short wait when rate limited, since that passes on its own', async () => {
    signInWithPassword.mockResolvedValue({
      error: { code: 'over_request_rate_limit', message: 'Rate limit', status: 429 }
    })
    const wrapper = await continueAsGuest()

    expect(wrapper.find('[role="alert"]').text()).toContain('Wait a minute')
  })

  it('still explains a wrong password to someone with an account', async () => {
    signInWithPassword.mockResolvedValue({
      error: { code: 'invalid_credentials', message: 'Invalid login credentials', status: 400 }
    })
    const wrapper = mountPage()
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[role="alert"]').text()).toContain("don't match an account")
  })
})
