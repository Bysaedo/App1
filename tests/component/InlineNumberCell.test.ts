// @vitest-environment happy-dom
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref, computed, watch, useTemplateRef } from 'vue'
import InlineNumberCell from '../../app/components/InlineNumberCell.vue'

/**
 * The editable number cell, mounted for real.
 *
 * This tier exists because of what it would have caught. The cell crashed on
 * every commit for three slices — no save, no error, no indicator — and every
 * parser unit test passed throughout, because they fed it the strings the
 * parser was written for. The cast that broke it happens inside Vue's v-model
 * directive, so nothing short of mounting the component and typing into it was
 * ever going to see it.
 *
 * Nuxt's auto-imports are supplied as globals rather than through a Nuxt test
 * harness. This component only reaches for a handful of Vue APIs, and stubbing
 * those keeps the tier fast enough to stay in the normal run.
 */
beforeAll(() => {
  Object.assign(globalThis, { ref, computed, watch, useTemplateRef })
})

function mountCell(props: Record<string, unknown> = {}) {
  return mount(InlineNumberCell, {
    props: { modelValue: null, column: 'test', label: 'Test cell', ...props },
    attachTo: document.body
  })
}

describe('what the field hands back', () => {
  it('emits a number when a number is typed', async () => {
    // The regression. Vue casts the value of <input type="number"> to a number,
    // so the commit path receives 12 rather than "12" — and the original
    // implementation called .trim() on it.
    const wrapper = mountCell({ modelValue: 5 })
    const input = wrapper.get('input')

    await input.setValue('12')
    await input.trigger('blur')

    expect(wrapper.emitted('commit')).toBeTruthy()
    expect(wrapper.emitted('commit')![0]).toEqual([12])
  })

  it('emits from a cell that started empty', async () => {
    // Seeded products have no par levels, so this is the ordinary case: the
    // field begins at null and the very first keystroke used to throw.
    const wrapper = mountCell({ modelValue: null })
    const input = wrapper.get('input')

    await input.setValue('4')
    await input.trigger('blur')

    expect(wrapper.emitted('commit')![0]).toEqual([4])
  })

  it('emits null when the field is cleared', async () => {
    // Clearing a par level means "no reorder point", which is a real answer.
    const wrapper = mountCell({ modelValue: 8 })
    const input = wrapper.get('input')

    await input.setValue('')
    await input.trigger('blur')

    expect(wrapper.emitted('commit')![0]).toEqual([null])
  })

  it('emits zero, which is a real count rather than a blank', async () => {
    const wrapper = mountCell({ modelValue: 6 })
    const input = wrapper.get('input')

    await input.setValue('0')
    await input.trigger('blur')

    expect(wrapper.emitted('commit')![0]).toEqual([0])
  })

  it('emits a fractional quantity', async () => {
    const wrapper = mountCell({ modelValue: 1 })
    const input = wrapper.get('input')

    await input.setValue('0.25')
    await input.trigger('blur')

    expect(wrapper.emitted('commit')![0]).toEqual([0.25])
  })

  it('says nothing when the value has not changed', async () => {
    // Tabbing past a shelf that has not moved should queue nothing.
    const wrapper = mountCell({ modelValue: 7 })
    const input = wrapper.get('input')

    await input.setValue('7')
    await input.trigger('blur')

    expect(wrapper.emitted('commit')).toBeUndefined()
  })
})

describe('the column attribute the count relies on', () => {
  /**
   * Two separate pieces of code find cells by this attribute: the cell's own
   * up/down navigation, and "Start weekly count" on the home screen, which puts
   * the cursor in the first On hand cell so a shelf walk starts by typing. Both
   * hold a copy of the selector string, and neither would fail loudly if the
   * attribute were renamed — the keyboard would just stop moving and the count
   * would land with no focus, silently.
   */
  // Cells attach to the document body and are not torn down, so a query across
  // the whole document would also see the ones earlier tests left behind.
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('tags the input with its column', () => {
    const wrapper = mountCell({ column: 'current_stock' })
    expect(wrapper.get('input').attributes('data-column')).toBe('current_stock')
  })

  it('is findable by the selector the count-mode landing uses', () => {
    mountCell({ column: 'current_stock', modelValue: 4 })
    mountCell({ column: 'current_stock', modelValue: 9 })
    mountCell({ column: 'par_min', modelValue: 2 })

    const stockCells = document.querySelectorAll<HTMLInputElement>(
      'input[data-column="current_stock"]'
    )
    expect(stockCells).toHaveLength(2)

    stockCells[0]!.focus()
    expect(document.activeElement).toBe(stockCells[0])
    // No assertion on the selection: selectionStart is not readable on an
    // <input type="number"> — browsers refuse it too, not just happy-dom — so
    // the select-on-focus behaviour cannot honestly be checked from here.
  })
})
