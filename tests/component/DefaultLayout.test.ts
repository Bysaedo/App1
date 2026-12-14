// @vitest-environment happy-dom
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { computed, ref, watch } from 'vue'
import DefaultLayout from '../../app/layouts/default.vue'
import { useGuest } from '../../app/composables/useGuest'
import { accessTokenClaims } from '../../app/utils/accessToken'
import { DEMO_ORG_ID, isDemoOrganization } from '../../app/utils/demo'
import { guestCredentials, isGuestEmail } from '../../app/utils/guest'
import { fakeAccessToken } from '../stubs/access-token'

const signOut = vi.fn()
const navigateTo = vi.fn()

const GUEST_EMAIL = 'guest@example.com'
const MANAGER_EMAIL = 'sam@example.com'
const GUEST_ON = { guestEmail: GUEST_EMAIL, guestPassword: 'look-around' }
const GUEST_OFF = { guestEmail: '', guestPassword: '' }

type OrgState = 'loading' | 'ready' | 'none' | 'error'

let publicConfig = GUEST_ON
let organizationId: string | null = null
let orgState: OrgState = 'ready'
let token = ''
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
    useRoute: () => ({ path: '/' }),
    useSupabaseClient: () => ({ auth: { signOut } }),
    useSupabaseUser: () => ref(user),
    useSupabaseSession: () => ref({ access_token: token }),
    useOrganization: () => ({
      organization: ref(null),
      organizationId: ref(organizationId),
      state: ref(orgState),
      refresh: () => {}
    })
  })
})

beforeEach(() => {
  signOut.mockReset().mockResolvedValue({ error: null })
  navigateTo.mockReset()
  publicConfig = GUEST_ON
})

const VENUE = '11111111-1111-4111-8111-111111111111'

interface Account {
  email: string
  state: OrgState
  organization?: string | null
}

/** Signs in as `email`, by token alone: the user check may have failed. */
async function signOutFrom(component: string, { email, state, organization = null }: Account) {
  organizationId = organization
  orgState = state
  token = fakeAccessToken({ sub: 'someone', email })
  user = null
  await pressSignOut(component)
}

async function pressSignOut(component: string) {
  const layout = mount(DefaultLayout, {
    global: { stubs: { AppMobileNav: true, AppSidebar: true, GuestBanner: true } }
  })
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
    token = 'unreadable'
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
