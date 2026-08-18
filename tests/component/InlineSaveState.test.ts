// @vitest-environment happy-dom
import { describe, it, expect, beforeAll } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref, computed, watch } from 'vue'
import InlineSaveState from '../../app/components/InlineSaveState.vue'
import AppIcon from '../../app/components/AppIcon.vue'

/**
 * The per-row save indicator, which is now the only place save state is
 * reported and the only way back from a failure.
 */
beforeAll(() => {
  Object.assign(globalThis, { ref, computed, watch })
})

const mountState = (state: unknown) =>
  mount(InlineSaveState, { props: { state }, global: { components: { AppIcon } } })

describe('reporting state', () => {
  it('says nothing when a row has no pending edit', () => {
    expect(mountState(null).text()).toBe('')
  })

  it('names each state in words, not only in colour', () => {
    // Colour is never the only cue.
    for (const [status, word] of [
      ['pending', 'Waiting to save'],
      ['saving', 'Saving'],
      ['saved', 'Saved'],
      ['failed', 'Not saved']
    ] as const) {
      expect(mountState({ status }).text(), status).toContain(word)
    }
  })

  it('holds its width across every state, so a row never jogs sideways', () => {
    // The reason the summary banner was removed: state changing must not move
    // anything on screen during a shelf walk.
    const widths = new Set(
      [null, { status: 'pending' }, { status: 'saving' }, { status: 'saved' }, { status: 'failed' }]
        .map((state) => mountState(state).find('span,button').classes())
        .map((classes) => classes.filter((c) => c.startsWith('min-w-')).join(','))
    )
    expect(widths.size).toBe(1)
    expect([...widths][0]).toBe('min-w-24')
  })
})

describe('recovering from a failure', () => {
  it('offers the retry as the indicator itself', async () => {
    // With the banner gone, this is the only route back — so it has to be a
    // real control rather than a label.
    const wrapper = mountState({ status: 'failed', message: 'offline' })
    const button = wrapper.get('button')

    await button.trigger('click')
    expect(wrapper.emitted('retry')).toHaveLength(1)
  })

  it('carries the reason it failed', () => {
    const wrapper = mountState({ status: 'failed', message: 'network is down' })
    expect(wrapper.get('button').attributes('title')).toContain('network is down')
  })

  it('is not a control in any other state', () => {
    // Nothing to retry, so nothing to click.
    for (const status of ['pending', 'saving', 'saved'] as const) {
      expect(mountState({ status }).find('button').exists(), status).toBe(false)
    }
  })
})
