// @vitest-environment happy-dom
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { computed, effectScope, ref, watch, type Ref } from 'vue'
import DefaultLayout from '../../app/layouts/default.vue'
import AppIcon from '../../app/components/AppIcon.vue'
import GuestBanner from '../../app/components/GuestBanner.vue'
import { useEntityList } from '../../app/composables/useDataAccess'
import { useOrganization } from '../../app/composables/useOrganization'
import { useSignedInUserId } from '../../app/composables/useSignedInUserId'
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
    isDemoOrganization,
    navigateTo,
    useAsyncData,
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
  session.value = { access_token: `token for ${claims.sub}` }
  user.value = claims
}

/** A typical page, with something half-typed into it. */
const PAGE = '<p>Page content</p><input id="count" />'

async function openApp(as: Claims | null) {
  if (as) signInAs(as)
  // Signed in, but the claims have not arrived yet.
  else session.value = { access_token: 'token' }
  const layout = mount(DefaultLayout, {
    slots: { default: PAGE },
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

    // Hold the lookup open, to see the screen before the answer arrives.
    let answer = () => {}
    lookUp.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (answer = resolve))
      return { data: ORGANIZATIONS[MANAGER.sub]!, error: null }
    })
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
})
