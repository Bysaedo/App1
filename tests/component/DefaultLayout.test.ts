// @vitest-environment happy-dom
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { computed, ref, watch } from 'vue'
import DefaultLayout from '../../app/layouts/default.vue'
import { isDemoOrganization } from '../../app/utils/demo'

const signOut = vi.fn()
const navigateTo = vi.fn()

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
      organizationId: ref(null),
      state: ref('loading'),
      refresh: () => {}
    })
  })
})

beforeEach(() => {
  signOut.mockReset().mockResolvedValue({ error: null })
  navigateTo.mockReset()
})

describe('signing out', () => {
  it.each(['AppSidebar', 'AppMobileNav'])(
    'from %s ends this session only, because every guest shares one login',
    async (name) => {
      const layout = mount(DefaultLayout, {
        global: { stubs: { AppMobileNav: true, AppSidebar: true } }
      })
      // Supabase's default scope is 'global': one guest leaving would sign out
      // every other guest.
      layout.findComponent({ name }).vm.$emit('signOut')
      await flushPromises()

      expect(signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' })
      expect(navigateTo).toHaveBeenCalledExactlyOnceWith('/login')
    }
  )
})
