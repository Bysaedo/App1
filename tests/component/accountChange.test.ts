// @vitest-environment happy-dom
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { computed, ref } from 'vue'
import DefaultLayout from '../../app/layouts/default.vue'
import AppIcon from '../../app/components/AppIcon.vue'
import GuestBanner from '../../app/components/GuestBanner.vue'
import { useEntityList } from '../../app/composables/useDataAccess'
import { useOrganization } from '../../app/composables/useOrganization'
import { DEMO_ORG_ID, DEMO_ORG_NAME, isDemoOrganization } from '../../app/utils/demo'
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

/** The organizations query. Answers for whoever is signed in, as RLS does. */
const lookUp = vi.fn(async () => ({
  data: user.value ? (ORGANIZATIONS[user.value.sub] ?? null) : null,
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
    isDemoOrganization,
    navigateTo: async () => {},
    useAsyncData,
    useOrganization,
    useRoute: () => ({ path: '/' }),
    useSupabaseClient: () => ({ auth: {}, from: () => query }),
    useSupabaseUser: () => user
  })
})

// A layout left mounted would go on reacting to the next test's user.
enableAutoUnmount(afterEach)

beforeEach(() => {
  user.value = null
  lookUp.mockClear()
})

async function openApp(as: Claims | null) {
  user.value = as
  const layout = mount(DefaultLayout, {
    slots: { default: '<p>Page content</p>' },
    global: {
      components: { GuestBanner, AppIcon },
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

    user.value = MANAGER
    await flushPromises()

    expect(lookUp).toHaveBeenCalledTimes(2)
    expect(layout.text()).not.toContain(BANNER)
    expect(layout.text()).toContain('Page content')
  })

  it('shows the demo banner when someone else becomes the guest', async () => {
    const layout = await openApp(MANAGER)
    expect(layout.text()).not.toContain(BANNER)

    user.value = GUEST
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

describe('landing in the app straight after signing in', () => {
  // The session arrives before the claims do, so the app can open with no user
  // for a moment. The first lookup then finds nothing.
  it('finds the organization once the user is known', async () => {
    const layout = await openApp(null)

    user.value = GUEST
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
    user.value = GUEST
    const fetcher = vi.fn(async () => [`row for ${user.value!.sub}`])
    const { data } = useEntityList('rows', fetcher)
    await flushPromises()
    expect(data.value).toEqual(['row for guest-user'])

    user.value = { ...GUEST, exp: 2 }
    await flushPromises()
    expect(fetcher).toHaveBeenCalledTimes(1)

    user.value = MANAGER
    await flushPromises()
    expect(data.value).toEqual(['row for venue-user'])
  })
})
