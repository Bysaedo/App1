// @vitest-environment happy-dom
import { describe, it, expect, beforeAll } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, ref, watch } from 'vue'
import GuestBanner from '../../app/components/GuestBanner.vue'
import AppIcon from '../../app/components/AppIcon.vue'
import DefaultLayout from '../../app/layouts/default.vue'
import { DEMO_ORG_ID, DEMO_ORG_NAME, isDemoOrganization } from '../../app/utils/demo'

const TEXT = "You're exploring a demo with sample data"

type Organization = { id: string; name: string }
let organization: Organization | null = null

beforeAll(() => {
  Object.assign(globalThis, {
    ref,
    computed,
    watch,
    isDemoOrganization,
    useSignedInUserId: () => ref(null),
    useSessionEnded: () => ref(false),
    useSignOutNotice: () => ({ announce: () => {}, wasAnnounced: () => false }),
    useSupabaseCookieRedirect: () => ({ path: ref(null) }),
    useGuest: () => ({ credentials: null, enabled: false }),
    navigateTo: async () => {},
    useRoute: () => ({ path: '/' }),
    useSupabaseClient: () => ({ auth: {} }),
    // Any address at all: the guest can change theirs, and the banner must not care.
    useSupabaseUser: () => ref({ email: 'changed@example.com' }),
    useSupabaseSession: () => ref({ access_token: 'token' }),
    useOrganization: () => ({
      organization: ref(organization),
      organizationId: ref(organization?.id ?? null),
      state: ref(organization ? 'ready' : 'none'),
      refresh: () => {}
    })
  })
})

function mountLayout(current: Organization | null) {
  organization = current
  return mount(DefaultLayout, {
    slots: { default: '<p>Page content</p>' },
    global: {
      components: { GuestBanner, AppIcon },
      stubs: { AppMobileNav: true, AppSidebar: true }
    }
  })
}

describe('GuestBanner', () => {
  it('says this is a demo, and announces it', () => {
    const banner = mount(GuestBanner, { global: { components: { AppIcon } } })
    expect(banner.attributes('role')).toBe('status')
    expect(banner.text()).toBe(TEXT)
  })
})

describe('where the banner shows', () => {
  it('sits above the page in Demo Kitchen', () => {
    const text = mountLayout({ id: DEMO_ORG_ID, name: DEMO_ORG_NAME }).find('main').text()
    expect(text).toContain(TEXT)
    expect(text.indexOf(TEXT)).toBeLessThan(text.indexOf('Page content'))
  })

  it('never shows for another organization, even one with the same name', () => {
    const venue = { id: '11111111-1111-4111-8111-111111111111', name: DEMO_ORG_NAME }
    const layout = mountLayout(venue)
    expect(layout.text()).not.toContain(TEXT)
    expect(layout.text()).toContain('Page content')
  })

  it('does not show without an organization', () => {
    expect(mountLayout(null).text()).not.toContain(TEXT)
  })
})
