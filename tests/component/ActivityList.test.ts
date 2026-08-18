// @vitest-environment happy-dom
import { describe, it, expect, beforeAll } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref, computed, watch } from 'vue'
import ActivityList from '../../app/components/ActivityList.vue'
import AppIcon from '../../app/components/AppIcon.vue'
import type { ActivityEvent } from '../../app/utils/activity'

/**
 * The activity feed renders sentences, and a sentence is exactly the kind of
 * thing that comes out subtly wrong — a stray separator, a missing figure —
 * without any test that only checks the data going in ever noticing.
 */
beforeAll(() => {
  Object.assign(globalThis, { ref, computed, watch })
})

function event(overrides: Partial<ActivityEvent> = {}): ActivityEvent {
  return {
    id: 'e1',
    kind: 'received',
    at: new Date().toISOString(),
    title: 'Greco delivery received',
    detail: '+16 units',
    ...overrides
  }
}

const mountList = (events: ActivityEvent[]) =>
  mount(ActivityList, { props: { events }, global: { components: { AppIcon } } })

describe('rendering activity as sentences', () => {
  it('reads as plain language, not as a transaction row', () => {
    const text = mountList([event()]).text().replace(/\s+/g, ' ')
    expect(text).toBe('Greco delivery received · +16 units · just now')
  })

  it('drops the separator when an entry has no figure', () => {
    const text = mountList([event({ detail: '' })])
      .text()
      .replace(/\s+/g, ' ')
    // Not "Greco delivery received · · just now".
    expect(text).toBe('Greco delivery received · just now')
  })

  it('renders one line per event', () => {
    const events = [event({ id: 'a' }), event({ id: 'b' }), event({ id: 'c' })]
    expect(mountList(events).findAll('li')).toHaveLength(3)
  })

  it('renders nothing at all when there is nothing to say', () => {
    // The reassuring empty case is the page's job, not this component's — it
    // must not invent a row to fill the space.
    const wrapper = mountList([])
    expect(wrapper.findAll('li')).toHaveLength(0)
    expect(wrapper.text()).toBe('')
  })
})

describe('telling the kinds apart', () => {
  it('gives each kind its own icon', () => {
    const kinds = ['received', 'placed', 'counted', 'adjusted', 'used'] as const
    const paths = kinds.map((kind) => {
      const wrapper = mountList([event({ kind })])
      return wrapper.find('svg').html()
    })
    expect(new Set(paths).size).toBe(kinds.length)
  })

  it('hides the icon from screen readers, since the sentence already says it', () => {
    // Colour and iconography are second cues here, never the only carrier.
    const wrapper = mountList([event()])
    expect(wrapper.find('svg').attributes('aria-hidden')).toBe('true')
  })
})
