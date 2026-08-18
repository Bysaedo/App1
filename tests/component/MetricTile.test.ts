// @vitest-environment happy-dom
import { describe, it, expect, beforeAll } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref, computed, watch } from 'vue'
import MetricTile from '../../app/components/ui/MetricTile.vue'
import Badge from '../../app/components/ui/Badge.vue'

/**
 * The summary numbers on the home screen.
 *
 * Worth mounting because the tile now carries a rule rather than just a layout:
 * the low count is allowed the danger colour, and that permission is narrow
 * enough to be easy to widen by accident.
 */
beforeAll(() => {
  Object.assign(globalThis, { ref, computed, watch })
})

const mountTile = (props: Record<string, unknown>) =>
  mount(MetricTile, { props, global: { components: { UiBadge: Badge } } })

describe('the number itself', () => {
  it('paints the low count in the danger colour when something needs acting on', () => {
    const value = mountTile({ label: 'Items low', value: 3, tone: 'danger' }).find('p.text-3xl')
    expect(value.classes()).toContain('text-danger-600')
  })

  it('stays neutral by default, so a plain figure never borrows a stock colour', () => {
    // Status colours mean stock state and nothing else — a tinted number on an
    // ordinary metric would be saying "out" about something that is fine.
    const value = mountTile({ label: 'Open orders', value: 2 }).find('p.text-3xl')
    expect(value.classes()).toContain('text-slate-900')
    expect(value.classes()).not.toContain('text-danger-600')
  })

  it('keeps the label alongside the colour', () => {
    // Colour is never the only cue.
    const wrapper = mountTile({ label: 'Items low', value: 3, tone: 'danger' })
    expect(wrapper.text()).toContain('Items low')
  })

  it('shows a zero as a zero rather than as nothing', () => {
    expect(mountTile({ label: 'Items low', value: 0 }).find('p.text-3xl').text()).toBe('0')
  })
})

describe('the hint', () => {
  it('carries the reassuring reading of a quiet day', () => {
    const wrapper = mountTile({ label: 'Items low', value: 0, hint: "Everything's stocked" })
    expect(wrapper.text()).toContain("Everything's stocked")
  })

  it('is left out entirely when there is nothing to add', () => {
    expect(mountTile({ label: 'Open orders', value: 2 }).findAll('p')).toHaveLength(2)
  })
})

describe('linking', () => {
  it('anchors the whole tile when given a destination', () => {
    const wrapper = mountTile({ label: 'Items low', value: 3, to: '/inventory' })
    expect(wrapper.find('a').attributes('href')).toBe('/inventory')
  })

  it('renders as a plain block when there is nowhere to go', () => {
    expect(mountTile({ label: 'Items low', value: 3 }).find('a').exists()).toBe(false)
  })
})
