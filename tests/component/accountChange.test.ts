// @vitest-environment happy-dom
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { computed, effectScope, ref, watch, type Ref } from 'vue'
import DefaultLayout from '../../app/layouts/default.vue'
import AppIcon from '../../app/components/AppIcon.vue'
import AppMobileNav from '../../app/components/AppMobileNav.vue'
import AppSidebar from '../../app/components/AppSidebar.vue'
import GuestBanner from '../../app/components/GuestBanner.vue'
import { useEntityList } from '../../app/composables/useDataAccess'
import { useOrganization } from '../../app/composables/useOrganization'
import { useSignedInUserId } from '../../app/composables/useSignedInUserId'
import { accessTokenClaims } from '../../app/utils/accessToken'
import { DEMO_ORG_ID, DEMO_ORG_NAME, isDemoOrganization } from '../../app/utils/demo'
import { fakeAccessToken } from '../stubs/access-token'
import { useAsyncData } from '../stubs/async-data'

/**
 * What happens on screen when the signed-in user changes under a page that is
 * already open, as it does when someone switches account in another tab.
 *
 * useOrganization and the layout are the real ones. Stubbing useOrganization is
 * how the original bug got through: it watched `user.id`, but the Supabase
 * module supplies JWT claims, which call it `sub`. The claims type allows any
 * property, so the compiler could not object either. The users here therefore
 * have the shape of claims, and no `id`.
 */
type Claims = { sub: string; email: string; exp: number }

const GUEST: Claims = { sub: 'guest-user', email: 'guest@example.com', exp: 1 }
const MANAGER: Claims = { sub: 'venue-user', email: 'sam@example.com', exp: 1 }

const ORGANIZATIONS: Record<string, { id: string; name: string }> = {
  [GUEST.sub]: { id: DEMO_ORG_ID, name: DEMO_ORG_NAME },
  [MANAGER.sub]: { id: '11111111-1111-4111-8111-111111111111', name: 'The Venue' }
}

const BANNER = "You're exploring a demo with sample data"

const user = ref<Claims | null>(null)
/** The module keeps these apart: a failed token check clears only the user. */
const session = ref<{ access_token: string } | null>(null)
const navigateTo = vi.fn()

/** Nuxt's useState: one shared ref per key. */
const shared = new Map<string, Ref>()
function useState<T>(key: string, init: () => T): Ref<T> {
  if (!shared.has(key)) shared.set(key, ref(init()) as Ref)
  return shared.get(key) as Ref<T>
}

/** Whose token the database sees. Losing the user object does not change it. */
let signedInAs = ''

/** The organizations query. Answers for whoever holds the token, as RLS does. */
const lookUp = vi.fn(async () => ({
  data: ORGANIZATIONS[signedInAs] ?? null,
  error: null
}))

beforeAll(() => {
  const query = {
    select: () => query,
    order: () => query,
    limit: () => query,
    maybeSingle: lookUp
  }
  Object.assign(globalThis, {
    ref,
    computed,
    watch,
    accessTokenClaims,
    isDemoOrganization,
    navigateTo,
    useAsyncData,
    useSessionEnded: () => ref(false),
    useSignOutNotice: () => ({ announce: () => {}, wasAnnounced: () => false }),
    useSupabaseCookieRedirect: () => ({ path: ref(null) }),
    useGuest: () => ({ credentials: null, enabled: false }),
    useOrganization,
    useSignedInUserId,
    useState,
    useRoute: () => ({ path: '/' }),
    useSupabaseClient: () => ({ auth: {}, from: () => query }),
    useSupabaseUser: () => user,
    useSupabaseSession: () => session
  })
})

// A layout left mounted would go on reacting to the next test's user.
enableAutoUnmount(afterEach)

beforeEach(() => {
  shared.clear()
  session.value = null
  user.value = null
  signedInAs = ''
  navigateTo.mockReset()
  lookUp.mockClear()
})

function signInAs(claims: Claims) {
  signedInAs = claims.sub
  session.value = { access_token: fakeAccessToken(claims) }
  user.value = claims
}

/** The session is now this account's, but the check that says who it is failed. */
function signInUnchecked(claims: Claims) {
  signedInAs = claims.sub
  session.value = { access_token: fakeAccessToken(claims) }
  // Never the new claims, not even for a moment: the app would notice them.
  user.value = null
}

/** Holds the next lookup open, to see the screen before the answer arrives. */
function holdNextLookup() {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  lookUp.mockImplementationOnce(async () => {
    await held
    return { data: ORGANIZATIONS[signedInAs] ?? null, error: null }
  })
  return release
}

/** A typical page, with something half-typed into it. */
const PAGE = '<p>Page content</p><input id="count" />'

async function openApp(as: Claims | null) {
  if (as) signInAs(as)
  // Signed in, but nothing says who as yet: no claims, and an unreadable token.
  else session.value = { access_token: 'token' }
  const layout = mount(DefaultLayout, {
    slots: { default: PAGE },
    global: {
      components: { GuestBanner, AppIcon, AppMobileNav, AppSidebar },
      stubs: { AppMobileNav: true, AppSidebar: true }
    }
  })
  await flushPromises()
  return layout
}

describe('switching account while the app is open', () => {
  it('drops the demo banner when the guest becomes someone else', async () => {
    const layout = await openApp(GUEST)
    expect(layout.text()).toContain(BANNER)

    signInAs(MANAGER)
    await flushPromises()

    expect(lookUp).toHaveBeenCalledTimes(2)
    expect(layout.text()).not.toContain(BANNER)
    expect(layout.text()).toContain('Page content')
  })

  it('shows the demo banner when someone else becomes the guest', async () => {
    const layout = await openApp(MANAGER)
    expect(layout.text()).not.toContain(BANNER)

    signInAs(GUEST)
    await flushPromises()

    expect(layout.text()).toContain(BANNER)
  })

  it('does not look again when the same user gets a new token', async () => {
    await openApp(GUEST)

    user.value = { ...GUEST, exp: 2 }
    await flushPromises()

    expect(lookUp).toHaveBeenCalledTimes(1)
  })
})

describe('losing the user while a page is open', () => {
  async function openAndType(as: Claims) {
    const layout = await openApp(as)
    const input = layout.find<HTMLInputElement>('#count').element
    input.value = '7.5'
    return { layout, input }
  }

  it('keeps the page, and what was typed, while the session is still there', async () => {
    const { layout, input } = await openAndType(GUEST)

    // A network blip while the token is checked: user gone, session intact.
    user.value = null
    await flushPromises()
    expect(layout.find('#count').element).toBe(input)
    expect(input.value).toBe('7.5')
    expect(layout.text()).toContain(BANNER)

    user.value = { ...GUEST, exp: 2 }
    await flushPromises()
    expect(layout.find('#count').element).toBe(input)
    expect(input.value).toBe('7.5')
    expect(lookUp).toHaveBeenCalledTimes(1)
    expect(navigateTo).not.toHaveBeenCalled()
  })

  it('survives part of the page asking for the organization meanwhile', async () => {
    const { layout, input } = await openAndType(GUEST)
    user.value = null
    await flushPromises()

    // Outside a component, so it needs a scope of its own to be cleaned up.
    const scope = effectScope()
    const late = scope.run(() => useOrganization())!
    user.value = GUEST
    await flushPromises()

    expect(late.state.value).toBe('ready')
    expect(layout.find('#count').element).toBe(input)
    scope.stop()
  })

  it('goes to login when the session is gone', async () => {
    const { layout } = await openAndType(MANAGER)

    session.value = null
    user.value = null
    await flushPromises()

    expect(navigateTo).toHaveBeenCalledExactlyOnceWith('/login')
    expect(layout.text()).not.toContain('No organization yet')
  })

  it.each([
    ['directly', false],
    ['after a gap with no user', true]
  ])('throws the page away when a different user arrives %s', async (_how, gap) => {
    const { layout, input } = await openAndType(GUEST)

    if (gap) {
      user.value = null
      await flushPromises()
    }

    const answer = holdNextLookup()
    signInAs(MANAGER)
    await flushPromises()
    expect(layout.text()).not.toContain('Page content')

    answer()
    await flushPromises()
    expect(lookUp).toHaveBeenCalledTimes(2)
    expect(layout.text()).not.toContain(BANNER)
    const fresh = layout.find<HTMLInputElement>('#count').element
    expect(fresh).not.toBe(input)
    expect(fresh.value).toBe('')
  })
})

const shownOrganization = (layout: Awaited<ReturnType<typeof openApp>>) =>
  layout.findComponent(AppSidebar).props('orgName')

describe('when the check that says who is signed in fails', () => {
  async function openAndType(as: Claims) {
    const layout = await openApp(as)
    const input = layout.find<HTMLInputElement>('#count').element
    input.value = '7.5'
    return { layout, input }
  }

  it('drops the page and the banner when the session is now a different user', async () => {
    const { layout, input } = await openAndType(GUEST)
    expect(layout.text()).toContain(BANNER)
    expect(shownOrganization(layout)).toBe(DEMO_ORG_NAME)

    const answer = holdNextLookup()
    signInUnchecked(MANAGER)
    await flushPromises()

    // Before the new organization is known, nothing may still say "demo".
    expect(layout.text()).not.toContain('Page content')
    expect(layout.text()).not.toContain(BANNER)
    expect(shownOrganization(layout)).toBeUndefined()

    answer()
    await flushPromises()
    expect(lookUp).toHaveBeenCalledTimes(2)
    expect(layout.text()).not.toContain(BANNER)
    expect(shownOrganization(layout)).toBe('The Venue')
    const fresh = layout.find<HTMLInputElement>('#count').element
    expect(fresh).not.toBe(input)
    expect(fresh.value).toBe('')
  })

  it('shows no banner when the new lookup fails too', async () => {
    const { layout } = await openAndType(GUEST)

    lookUp.mockRejectedValueOnce(new Error('offline'))
    signInUnchecked(MANAGER)
    await flushPromises()

    expect(layout.text()).toContain("Couldn't load your workspace")
    expect(layout.text()).not.toContain(BANNER)
    expect(layout.text()).not.toContain('Page content')
  })

  it('notices the switch even if the user was lost first', async () => {
    const { layout } = await openAndType(GUEST)
    user.value = null
    await flushPromises()

    signInUnchecked(MANAGER)
    await flushPromises()

    expect(lookUp).toHaveBeenCalledTimes(2)
    expect(layout.text()).not.toContain(BANNER)
  })

  it('believes the session when a late answer about the old user arrives', async () => {
    const { layout } = await openAndType(GUEST)
    signInUnchecked(MANAGER)
    await flushPromises()

    // The old user's check finishing late, then the new user's failing.
    user.value = GUEST
    await flushPromises()
    user.value = null
    await flushPromises()

    expect(layout.text()).not.toContain(BANNER)
    expect(layout.text()).toContain('Page content')
  })

  it('keeps the page, and what was typed, when the new token is the same user', async () => {
    const { layout, input } = await openAndType(GUEST)

    signInUnchecked({ ...GUEST, exp: 2 })
    await flushPromises()

    expect(layout.find('#count').element).toBe(input)
    expect(input.value).toBe('7.5')
    expect(layout.text()).toContain(BANNER)
    expect(lookUp).toHaveBeenCalledTimes(1)
  })

  it('keeps the page when the token cannot be read', async () => {
    const { layout, input } = await openAndType(GUEST)

    session.value = { access_token: 'unreadable' }
    user.value = null
    await flushPromises()

    expect(layout.find('#count').element).toBe(input)
    expect(lookUp).toHaveBeenCalledTimes(1)
  })
})

describe('the email in the navigation', () => {
  /** What the sidebar and the mobile menu each show. */
  const shownEmails = (layout: Awaited<ReturnType<typeof openApp>>) =>
    [AppSidebar, AppMobileNav].map((nav) => layout.findComponent(nav).props('userEmail'))

  it('never shows the old email once the session is someone else', async () => {
    const layout = await openApp(GUEST)
    expect(shownEmails(layout)).toEqual([GUEST.email, GUEST.email])

    // The session has changed, but the check has not answered yet, so the app
    // still holds the old user.
    const answer = holdNextLookup()
    signedInAs = MANAGER.sub
    session.value = { access_token: fakeAccessToken(MANAGER) }
    await flushPromises()
    expect(shownEmails(layout)).toEqual([undefined, undefined])

    // The organization can be known before the user is.
    answer()
    await flushPromises()
    expect(shownOrganization(layout)).toBe('The Venue')
    expect(shownEmails(layout)).toEqual([undefined, undefined])

    user.value = MANAGER
    await flushPromises()
    expect(shownEmails(layout)).toEqual([MANAGER.email, MANAGER.email])
  })

  it('is left out of "No organization yet" too, until it is known', async () => {
    const layout = await openApp(GUEST)
    const newcomer = { sub: 'new-user', email: 'new@example.com', exp: 1 }

    signedInAs = newcomer.sub
    session.value = { access_token: fakeAccessToken(newcomer) }
    await flushPromises()
    // Nobody has answered for the newcomer, so the app still holds the guest.
    expect(layout.text()).toContain("You're signed in, but")
    expect(layout.text()).not.toContain(GUEST.email)

    user.value = newcomer
    await flushPromises()
    expect(layout.text()).toContain("You're signed in as new@example.com, but")
  })

  it('stays when the same user gets a new token', async () => {
    const layout = await openApp(GUEST)
    session.value = { access_token: fakeAccessToken({ ...GUEST, exp: 2 }) }
    await flushPromises()
    expect(shownEmails(layout)).toEqual([GUEST.email, GUEST.email])
  })
})

describe('landing in the app straight after signing in', () => {
  // The session arrives before the claims do, so the app can open with no user
  // for a moment. The first lookup then finds nothing.
  it('finds the organization once the user is known', async () => {
    const layout = await openApp(null)

    signInAs(GUEST)
    await flushPromises()

    expect(layout.text()).not.toContain('No organization yet')
    expect(layout.text()).toContain('Page content')
  })

  it('does not say "No organization yet" while the user is still unknown', async () => {
    const layout = await openApp(null)
    expect(layout.text()).not.toContain('No organization yet')
  })

  it('still says so for someone who really has no organization', async () => {
    const layout = await openApp({ sub: 'new-user', email: 'new@example.com', exp: 1 })
    expect(layout.text()).toContain('No organization yet')
  })
})

describe('useEntityList', () => {
  it('fetches again for a new user, but not for a new token', async () => {
    signInAs(GUEST)
    const fetcher = vi.fn(async () => [`row for ${signedInAs}`])
    const { data } = useEntityList('rows', fetcher)
    await flushPromises()
    expect(data.value).toEqual(['row for guest-user'])

    user.value = { ...GUEST, exp: 2 }
    await flushPromises()
    expect(fetcher).toHaveBeenCalledTimes(1)

    // A blip must not empty the list under someone reading it.
    user.value = null
    await flushPromises()
    expect(data.value).toEqual(['row for guest-user'])

    signInAs(MANAGER)
    await flushPromises()
    expect(data.value).toEqual(['row for venue-user'])
  })

  it('fetches again when only the session says the user is new', async () => {
    signInAs(GUEST)
    const { data } = useEntityList('rows', async () => [`row for ${signedInAs}`])
    await flushPromises()

    signInUnchecked(MANAGER)
    await flushPromises()
    expect(data.value).toEqual(['row for venue-user'])
  })
})
