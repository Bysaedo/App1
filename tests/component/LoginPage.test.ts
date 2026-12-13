// @vitest-environment happy-dom
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import LoginPage from '../../app/pages/login.vue'

const signInWithPassword = vi.fn()
const navigateTo = vi.fn()
/** Where the redirect middleware interrupted the user, if it did. */
const pluck = vi.fn()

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
    definePageMeta: () => {},
    useHead: () => {},
    navigateTo,
    useSupabaseClient: () => ({ auth: { signInWithPassword } }),
    useSupabaseCookieRedirect: () => ({ pluck }),
    useRuntimeConfig: () => ({ public: { guestEmail: '', guestPassword: '' } })
  })
})

beforeEach(() => {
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
    const page = withoutComments(mount(LoginPage).element)
    expect(page.innerHTML).not.toContain('<!--')
    expect(page).toMatchSnapshot()
  })
})

describe('signing in with an email and password', () => {
  async function signIn(email: string, password: string) {
    const wrapper = mount(LoginPage)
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
