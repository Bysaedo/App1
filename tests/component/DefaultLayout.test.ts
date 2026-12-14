// @vitest-environment happy-dom
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { computed, ref, watch } from 'vue'
import DefaultLayout from '../../app/layouts/default.vue'
import { DEMO_ORG_ID, isDemoOrganization } from '../../app/utils/demo'

const signOut = vi.fn()
const navigateTo = vi.fn()
let currentOrganization: string | null = null

beforeAll(() => {
  Object.assign(globalThis, {
    ref,
    computed,
    watch,
    isDemoOrganization,
    navigateTo,
    useRoute: () => ({ path: '/' }),
    useSupabaseClient: () => ({ auth: { signOut } }),
    useSupabaseUser: () => ref({ sub: 'guest-user' }),
    useSupabaseSession: () => ref({ access_token: 'token' }),
    useOrganization: () => ({
      organization: ref(null),
      organizationId: ref(currentOrganization),
      state: ref('loading'),
      refresh: () => {}
    })
  })
})

beforeEach(() => {
  signOut.mockReset().mockResolvedValue({ error: null })
  navigateTo.mockReset()
})

const VENUE = '11111111-1111-4111-8111-111111111111'

async function signOutFrom(component: string, organizationId: string | null) {
  currentOrganization = organizationId
  const layout = mount(DefaultLayout, {
    global: { stubs: { AppMobileNav: true, AppSidebar: true, GuestBanner: true } }
  })
  layout.findComponent({ name: component }).vm.$emit('signOut')
  await flushPromises()
}

describe.each(['AppSidebar', 'AppMobileNav'])('signing out from %s', (component) => {
  it('ends only this session for a guest, because every guest shares one login', async () => {
    await signOutFrom(component, DEMO_ORG_ID)

    expect(signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' })
    expect(navigateTo).toHaveBeenCalledExactlyOnceWith('/login')
  })

  it.each([
    ['a real account', VENUE],
    ['an account with no organization', null]
  ])('ends every session for %s', async (_who, organizationId) => {
    await signOutFrom(component, organizationId)

    expect(signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'global' })
    expect(navigateTo).toHaveBeenCalledExactlyOnceWith('/login')
  })
})
