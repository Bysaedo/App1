// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeAll, beforeEach, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import DefaultLayout from '../../app/layouts/default.vue'
import { useSessionEnded } from '../../app/composables/useSessionEnded'
import { useSignOutNotice } from '../../app/composables/useSignOutNotice'
import { useGuest } from '../../app/composables/useGuest'
import { accessTokenClaims } from '../../app/utils/accessToken'
import { DEMO_ORG_ID, isDemoOrganization } from '../../app/utils/demo'
import { guestCredentials, isGuestEmail } from '../../app/utils/guest'
import { fakeAccessToken } from '../stubs/access-token'

const signOut = vi.fn()
/** Reads the browser's stored session, which can be newer than the tab's copy. */
const getSession = vi.fn()
const navigateTo = vi.fn()

const GUEST_EMAIL = 'guest@example.com'
const MANAGER_EMAIL = 'sam@example.com'
const GUEST_ON = { guestEmail: GUEST_EMAIL, guestPassword: 'look-around' }
const GUEST_OFF = { guestEmail: '', guestPassword: '' }

type OrgState = 'loading' | 'ready' | 'none' | 'error'

let publicConfig = GUEST_ON
let organizationId: string | null = null
let orgState: OrgState = 'ready'
/** The tab being mounted. Each browser tab has its own copy of the session. */
let session = ref<{ access_token: string } | null>(null)
const sessionEnded = ref(false)
const savedPage = ref<string | null>(null)
let user: { sub: string; email: string } | null = null

beforeAll(() => {
  Object.assign(globalThis, {
    ref,
    computed,
    watch,
    accessTokenClaims,
    guestCredentials,
    isDemoOrganization,
    isGuestEmail,
    navigateTo,
    useGuest,
    useRuntimeConfig: () => ({ public: publicConfig }),
    useRoute: () => ({ path: '/inventory', fullPath: '/inventory?area=food' }),
    useSupabaseClient: () => ({ auth: { getSession, signOut } }),
    useSupabaseUser: () => ref(user),
    useSupabaseSession: () => session,
    useSupabaseCookieRedirect: () => ({ path: savedPage }),
    useSessionEnded,
    // Who the organization was looked up for: the user this tab knows about.
    useSignedInUserId: () => ref(accessTokenClaims(session.value?.access_token)?.sub ?? null),
    useSignOutNotice,
    onBeforeUnmount,
    onMounted,
    useState: () => sessionEnded,
    useOrganization: () => ({
      organization: ref(null),
      organizationId: ref(organizationId),
      state: ref(orgState),
      refresh: () => {}
    })
  })
})

// A layout left mounted would react to the next test's session.
enableAutoUnmount(afterEach)

beforeEach(() => {
  session = ref(null)
  signOut.mockReset().mockResolvedValue({ error: null })
  getSession
    .mockReset()
    .mockImplementation(async () => ({ data: { session: session.value }, error: null }))
  navigateTo.mockReset()
  publicConfig = GUEST_ON
  sessionEnded.value = false
  savedPage.value = null
})

const VENUE = '11111111-1111-4111-8111-111111111111'

interface Account {
  email: string
  state: OrgState
  organization?: string | null
}

/** Signs in as `email`, by token alone: the user check may have failed. */
function signInAs({ email, state, organization = null }: Account) {
  organizationId = organization
  orgState = state
  session.value = { access_token: fakeAccessToken({ sub: 'someone', email }) }
  user = null
}

async function signOutFrom(component: string, account: Account) {
  signInAs(account)
  await pressSignOut(component)
}

function mountLayout() {
  return mount(DefaultLayout, {
    global: { stubs: { AppMobileNav: true, AppSidebar: true, GuestBanner: true } }
  })
}

async function pressSignOut(component: string) {
  const layout = mountLayout()
  layout.findComponent({ name: component }).vm.$emit('signOut')
  await flushPromises()
}

function expectSignedOut(scope: 'local' | 'global') {
  expect(signOut).toHaveBeenCalledExactlyOnceWith({ scope })
  expect(navigateTo).toHaveBeenCalledExactlyOnceWith('/login')
}

describe.each(['AppSidebar', 'AppMobileNav'])('signing out from %s', (component) => {
  // Every guest shares one login, so ending every session would end theirs too.
  it.each<[string, OrgState, string | null]>([
    ['is ready', 'ready', DEMO_ORG_ID],
    ['is loading', 'loading', null],
    ['failed to load', 'error', null],
    ['is missing', 'none', null]
  ])(
    'ends only this session for a guest whose organization %s',
    async (_w, state, organization) => {
      await signOutFrom(component, { email: GUEST_EMAIL, state, organization })
      expectSignedOut('local')
    }
  )

  it.each<[string, OrgState, string | null]>([
    ['is ready', 'ready', VENUE],
    ['is loading', 'loading', null],
    ['failed to load', 'error', null],
    ['is missing', 'none', null]
  ])(
    'ends every session for a real account whose organization %s',
    async (_w, state, organization) => {
      await signOutFrom(component, { email: MANAGER_EMAIL, state, organization })
      expectSignedOut('global')
    }
  )
})

describe('telling a guest from a real account when signing out', () => {
  it('goes by the organization, not the email, once it is known', async () => {
    // A guest can change the guest login's address.
    await signOutFrom('AppSidebar', {
      email: 'changed@example.com',
      state: 'ready',
      organization: DEMO_ORG_ID
    })
    expectSignedOut('local')
  })

  it('ignores the previous organization while the next one is loading', async () => {
    // Straight after a guest's tab becomes the venue's.
    await signOutFrom('AppSidebar', {
      email: MANAGER_EMAIL,
      state: 'loading',
      organization: DEMO_ORG_ID
    })
    expectSignedOut('global')
  })

  it('uses the checked user when the token cannot be read', async () => {
    organizationId = null
    orgState = 'error'
    session.value = { access_token: 'unreadable' }
    user = { sub: 'guest-user', email: GUEST_EMAIL }
    await pressSignOut('AppSidebar')
    expectSignedOut('local')
  })

  it('treats everyone as a real account when guest access is off', async () => {
    publicConfig = GUEST_OFF
    await signOutFrom('AppSidebar', { email: '', state: 'error' })
    expectSignedOut('global')
  })
})

describe('when the session ends without signing out here', () => {
  async function expire(account: Account) {
    signInAs(account)
    mountLayout()
    session.value = null
    await flushPromises()
  }

  it('remembers the page, filters included, and says why at login', async () => {
    await expire({ email: MANAGER_EMAIL, state: 'ready', organization: VENUE })

    expect(savedPage.value).toBe('/inventory?area=food')
    expect(sessionEnded.value).toBe(true)
    expect(navigateTo).toHaveBeenCalledExactlyOnceWith('/login')
  })

  // The next person to sign in may be the venue, and it isn't their page.
  it.each<[string, OrgState, string | null]>([
    ['is ready', 'ready', DEMO_ORG_ID],
    ['failed to load', 'error', null]
  ])(
    "does not remember a guest's page when the organization %s",
    async (_w, state, organization) => {
      await expire({ email: GUEST_EMAIL, state, organization })

      expect(savedPage.value).toBeNull()
      expect(sessionEnded.value).toBe(true)
      expect(navigateTo).toHaveBeenCalledExactlyOnceWith('/login')
    }
  )

  it('does neither when the person pressed sign out', async () => {
    signOut.mockImplementation(async () => {
      session.value = null
      return { error: null }
    })
    await signOutFrom('AppSidebar', { email: MANAGER_EMAIL, state: 'ready', organization: VENUE })

    expect(savedPage.value).toBeNull()
    expect(sessionEnded.value).toBe(false)
    expect(navigateTo).toHaveBeenCalledExactlyOnceWith('/login')
  })
})

describe('signing out in another tab', () => {
  const tokenFor = (sessionId: string) => ({
    access_token: fakeAccessToken({
      sub: 'venue-user',
      email: MANAGER_EMAIL,
      session_id: sessionId
    })
  })

  /** A tab of its own: the real layout, with its own copy of the session. */
  function openTab(sessionId: string) {
    organizationId = VENUE
    orgState = 'ready'
    session = ref(tokenFor(sessionId))
    return { session, layout: mountLayout() }
  }

  /** Long enough for a message between tabs, as the sign-out request is. */
  const requestTime = () => new Promise((resolve) => setTimeout(resolve, 50))

  it('goes to login without a message or a saved page', async () => {
    const pressed = openTab('session-1')
    const other = openTab('session-1')
    signOut.mockImplementation(async () => {
      await requestTime()
      // Supabase then clears the session in every tab.
      other.session.value = null
      pressed.session.value = null
      return { error: null }
    })

    pressed.layout.findComponent({ name: 'AppSidebar' }).vm.$emit('signOut')
    await vi.waitFor(() => expect(navigateTo).toHaveBeenCalledTimes(2))

    expect(navigateTo.mock.calls).toEqual([['/login'], ['/login']])
    expect(sessionEnded.value).toBe(false)
    expect(savedPage.value).toBeNull()
  })

  it('still explains a later session expiring', async () => {
    const pressed = openTab('session-1')
    const other = openTab('session-1')
    signOut.mockImplementation(async () => {
      await requestTime()
      return { error: null }
    })
    pressed.layout.findComponent({ name: 'AppSidebar' }).vm.$emit('signOut')
    await requestTime()
    await flushPromises()

    // Signed in again since, and nobody signed out of that session.
    other.session.value = tokenFor('session-2')
    await flushPromises()
    other.session.value = null
    await flushPromises()

    expect(sessionEnded.value).toBe(true)
    expect(savedPage.value).toBe('/inventory?area=food')
  })
})

describe('signing out of a tab that missed an account switch', () => {
  const GUEST_TOKEN = fakeAccessToken({ sub: 'guest', email: GUEST_EMAIL, session_id: 'guest-1' })
  const VENUE_TOKEN = fakeAccessToken({ sub: 'venue', email: MANAGER_EMAIL, session_id: 'venue-1' })

  async function signOutWhen(shown: string, organization: string, stored: string | null) {
    organizationId = organization
    orgState = 'ready'
    session.value = { access_token: shown }
    getSession.mockResolvedValue({
      data: { session: stored && { access_token: stored } },
      error: null
    })
    await pressSignOut('AppSidebar')
  }

  it("signs out everywhere when the tab shows the demo but the session is the venue's", async () => {
    await signOutWhen(GUEST_TOKEN, DEMO_ORG_ID, VENUE_TOKEN)
    expectSignedOut('global')
  })

  it("ends only this session when the tab shows the venue but the session is the guest's", async () => {
    await signOutWhen(VENUE_TOKEN, VENUE, GUEST_TOKEN)
    expectSignedOut('local')
  })

  it('goes by what the tab shows when there is no stored session to read', async () => {
    await signOutWhen(GUEST_TOKEN, DEMO_ORG_ID, null)
    expectSignedOut('local')
  })

  it('tells the other tabs about the session that is really ending', async () => {
    const heard: string[] = []
    const otherTab = new BroadcastChannel('kitchenops-sign-out')
    otherTab.onmessage = (event) => heard.push(event.data)
    try {
      await signOutWhen(GUEST_TOKEN, DEMO_ORG_ID, VENUE_TOKEN)
      await vi.waitFor(() => expect(heard).toEqual(['venue-1']))
    } finally {
      otherTab.close()
    }
  })
})
