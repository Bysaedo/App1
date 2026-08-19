// @vitest-environment happy-dom
import { describe, it, expect, beforeAll } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref, computed, watch, useId } from 'vue'
import UnassignedProducts from '../../app/components/UnassignedProducts.vue'
import AppIcon from '../../app/components/AppIcon.vue'
import Field from '../../app/components/ui/Field.vue'
import Select from '../../app/components/ui/Select.vue'
import Button from '../../app/components/ui/Button.vue'

/**
 * The panel that unblocks the ordering loop.
 *
 * Worth mounting because the parts most likely to go wrong are all in the
 * interaction rather than in any function: a selection that keeps counting
 * products which have already left the list, an assign button that fires with
 * nothing chosen, or a bar that appears on first click and pushes the list down
 * under the pointer.
 */
beforeAll(() => {
  Object.assign(globalThis, { ref, computed, watch, useId })
})

const SUPPLIERS = [
  { id: 's1', name: 'Greco' },
  { id: 's2', name: 'Pepsi' }
]

function product(id: string, name = `Product ${id}`, category: string | null = 'Beer') {
  return { id, name, category: category ? { name: category } : null }
}

function mountPanel(props: Record<string, unknown> = {}) {
  return mount(UnassignedProducts, {
    props: { products: [product('p1'), product('p2')], suppliers: SUPPLIERS, ...props },
    global: {
      components: { AppIcon, UiField: Field, UiSelect: Select, UiButton: Button }
    }
  })
}

const assignButton = (wrapper: ReturnType<typeof mountPanel>) =>
  wrapper.findAll('button').find((button) => button.text().includes('Assign'))!

describe('assigning', () => {
  it('sends the picked products and the picked supplier', async () => {
    const wrapper = mountPanel()
    await wrapper.findAll('input[type="checkbox"]')[1]!.setValue(true)
    await wrapper.find('select').setValue('s1')
    await assignButton(wrapper).trigger('click')

    expect(wrapper.emitted('assign')).toEqual([[['p1'], 's1']])
  })

  it('will not assign with nothing selected', async () => {
    const wrapper = mountPanel()
    await wrapper.find('select').setValue('s1')
    await assignButton(wrapper).trigger('click')
    expect(wrapper.emitted('assign')).toBeUndefined()
  })

  it('will not assign without a supplier chosen', async () => {
    const wrapper = mountPanel()
    await wrapper.findAll('input[type="checkbox"]')[1]!.setValue(true)
    await assignButton(wrapper).trigger('click')
    expect(wrapper.emitted('assign')).toBeUndefined()
  })

  it('takes everything shown in one go', async () => {
    // Most of a shelf comes from the same place; picking eleven beers and
    // saying "Greco" once is the point of the panel.
    const wrapper = mountPanel({ products: [product('a'), product('b'), product('c')] })
    await wrapper.find('input[type="checkbox"]').setValue(true)
    await wrapper.find('select').setValue('s2')
    await assignButton(wrapper).trigger('click')

    expect(wrapper.emitted('assign')).toEqual([[['a', 'b', 'c'], 's2']])
  })
})

describe('selection against a list that moves', () => {
  it('stops counting a product once it has left the list', async () => {
    // Assigned products disappear, and a stale id would keep inflating the
    // count for something no longer on screen.
    const wrapper = mountPanel({ products: [product('p1'), product('p2')] })
    await wrapper.findAll('input[type="checkbox"]')[1]!.setValue(true)
    expect(assignButton(wrapper).text()).toContain('Assign 1 product')

    await wrapper.setProps({ products: [product('p2')] })
    expect(assignButton(wrapper).text()).toContain('Assign 0 products')
  })

  it('narrows to a search without losing the rest', async () => {
    const wrapper = mountPanel({
      products: [product('p1', 'Lager', 'Beer'), product('p2', 'Limes', 'Produce')]
    })
    await wrapper.find('input[type="search"]').setValue('produce')

    const labels = wrapper.findAll('li').map((li) => li.text())
    expect(labels).toHaveLength(1)
    expect(labels[0]).toContain('Limes')
  })

  it('caps a very long list and says so', () => {
    const many = Array.from({ length: 60 }, (_, index) => product(`p${index}`))
    const wrapper = mountPanel({ products: many })

    expect(wrapper.findAll('li')).toHaveLength(50)
    expect(wrapper.text()).toContain('Showing 50 of 60')
  })
})

describe('states that are fine, not broken', () => {
  it('explains itself when there is nowhere to assign to', () => {
    const wrapper = mountPanel({ suppliers: [] })
    expect(wrapper.text()).toContain('Add a supplier first')
    expect(wrapper.find('input[type="checkbox"]').exists()).toBe(false)
  })

  it('says so when a search matches nothing', async () => {
    const wrapper = mountPanel()
    await wrapper.find('input[type="search"]').setValue('zzzz')
    expect(wrapper.text()).toContain('Nothing matches that')
  })
})

describe('holding still', () => {
  it('keeps the assign bar present before anything is selected', async () => {
    // The pending-save banner came off the inventory screen for appearing and
    // disappearing mid-task; this bar sits under a list being clicked through,
    // where the same jump would move rows under the pointer.
    const wrapper = mountPanel()
    const before = wrapper.findAll('select').length + wrapper.findAll('button').length

    await wrapper.findAll('input[type="checkbox"]')[1]!.setValue(true)
    const after = wrapper.findAll('select').length + wrapper.findAll('button').length

    expect(after).toBe(before)
  })
})

const chips = (wrapper: ReturnType<typeof mountPanel>) => wrapper.findAll('button[aria-pressed]')

const chipNamed = (wrapper: ReturnType<typeof mountPanel>, label: string) =>
  chips(wrapper).find((chip) => chip.text().startsWith(label))!

describe('taking a whole category', () => {
  it('selects every product in it, including ones not drawn', async () => {
    // The reason this exists. 271 products is six passes of ticking fifty
    // boxes, and a chip that only took the visible ones would be the same
    // grind wearing a different hat.
    const beers = Array.from({ length: 60 }, (_, i) => product(`b${i}`, `Beer ${i}`, 'Beer'))
    const wrapper = mountPanel({ products: [...beers, product('s1', 'Cola', 'Soda')] })

    expect(wrapper.findAll('li')).toHaveLength(50)

    await chipNamed(wrapper, 'Beer').trigger('click')
    expect(assignButton(wrapper).text()).toContain('Assign 60 products')

    await wrapper.find('select').setValue('s1')
    await assignButton(wrapper).trigger('click')
    expect(wrapper.emitted('assign')![0]![0]).toHaveLength(60)
  })

  it('counts the whole category on the chip, not the drawn part', async () => {
    const beers = Array.from({ length: 60 }, (_, i) => product(`b${i}`, `Beer ${i}`, 'Beer'))
    const wrapper = mountPanel({ products: [...beers, product('x', 'Cola', 'Soda')] })
    expect(chipNamed(wrapper, 'Beer').text()).toContain('(60)')
  })

  it('puts the biggest saving first, not the alphabetical one', async () => {
    // Named so the two orderings disagree: Soda is larger, Beer sorts earlier.
    const wrapper = mountPanel({
      products: [
        product('a', 'Lager', 'Beer'),
        product('b', 'Cola', 'Soda'),
        product('c', 'Lemonade', 'Soda'),
        product('d', 'Tonic', 'Soda')
      ]
    })
    expect(chips(wrapper).map((chip) => chip.text().replace(/\s+/g, ' '))).toEqual([
      'Soda (3)',
      'Beer (1)'
    ])
  })

  it('lets a category be put back', async () => {
    const wrapper = mountPanel({
      products: [product('a', 'Lager', 'Beer'), product('b', 'Cola', 'Soda')]
    })
    const beer = () => chipNamed(wrapper, 'Beer')

    await beer().trigger('click')
    expect(beer().attributes('aria-pressed')).toBe('true')
    expect(assignButton(wrapper).text()).toContain('Assign 1 product')

    await beer().trigger('click')
    expect(beer().attributes('aria-pressed')).toBe('false')
    expect(assignButton(wrapper).text()).toContain('Assign 0 products')
  })

  it('files products with no category under one of their own', () => {
    const wrapper = mountPanel({
      products: [product('a', 'Mystery', null), product('b', 'Lager', 'Beer')]
    })
    expect(chipNamed(wrapper, 'No category').text()).toContain('(1)')
  })

  it('offers no chips when everything is in one category', () => {
    // A single chip that selects everything is just the select-all checkbox
    // with extra steps.
    const wrapper = mountPanel({
      products: [product('a', 'Lager', 'Beer'), product('b', 'Stout', 'Beer')]
    })
    expect(chips(wrapper)).toHaveLength(0)
  })
})

describe('a selection wider than the screen', () => {
  it('is not thrown away by searching', async () => {
    // Search narrows what is drawn. It must not quietly un-choose things she
    // has already picked, or the assign would land on a fraction of them.
    const wrapper = mountPanel({
      products: [product('a', 'Lager', 'Beer'), product('b', 'Cola', 'Soda')]
    })
    await chipNamed(wrapper, 'Beer').trigger('click')
    await wrapper.find('input[type="search"]').setValue('cola')

    expect(wrapper.findAll('li')).toHaveLength(1)
    expect(assignButton(wrapper).text()).toContain('Assign 1 product')
  })

  it('is not thrown away by unticking select-all', async () => {
    // Unticking "select all shown" should give back the rows on screen, not
    // the fifty-three others a chip picked up.
    const beers = Array.from({ length: 60 }, (_, i) => product(`b${i}`, `Beer ${i}`, 'Beer'))
    const wrapper = mountPanel({ products: [...beers, product('x', 'Cola', 'Soda')] })

    await chipNamed(wrapper, 'Beer').trigger('click')
    expect(assignButton(wrapper).text()).toContain('Assign 60 products')

    // All fifty drawn rows are Beer and therefore already selected.
    await wrapper.find('#unassigned-select-all').setValue(false)
    expect(assignButton(wrapper).text()).toContain('Assign 10 products')
  })

  it('can be put back in one go', async () => {
    const wrapper = mountPanel({
      products: [product('a', 'Lager', 'Beer'), product('b', 'Cola', 'Soda')]
    })
    await chipNamed(wrapper, 'Beer').trigger('click')

    const clear = wrapper.findAll('button').find((b) => b.text() === 'Clear')!
    expect(clear.attributes('disabled')).toBeUndefined()
    await clear.trigger('click')

    expect(assignButton(wrapper).text()).toContain('Assign 0 products')
  })

  it('keeps the clear control present but inert with nothing selected', () => {
    const clear = mountPanel()
      .findAll('button')
      .find((b) => b.text() === 'Clear')!
    expect(clear.attributes('disabled')).toBeDefined()
  })
})

const rowNames = (wrapper: ReturnType<typeof mountPanel>) =>
  wrapper.findAll('li').map((li) => li.text().split('·')[0]!.trim())

describe('showing what a chip just did', () => {
  it('surfaces products that were never drawn', async () => {
    // The bug this fixes: a chip picks sixty-three products, fifty of them
    // below the drawn window, and nothing on screen moves — the click reads
    // as broken.
    const sodas = Array.from({ length: 55 }, (_, i) => product(`s${i}`, `Soda ${i}`, 'Soda'))
    const beers = Array.from({ length: 8 }, (_, i) => product(`b${i}`, `Beer ${i}`, 'Beer'))
    const wrapper = mountPanel({ products: [...sodas, ...beers] })

    // Beer sits past the fifty-row window to start with.
    expect(rowNames(wrapper)).not.toContain('Beer 0')

    await chipNamed(wrapper, 'Beer').trigger('click')

    const names = rowNames(wrapper)
    expect(names.slice(0, 8)).toEqual(Array.from({ length: 8 }, (_, i) => `Beer ${i}`))
    expect(assignButton(wrapper).text()).toContain('Assign 8 products')
  })

  it('keeps the window at fifty rows once things are pulled up', async () => {
    const sodas = Array.from({ length: 55 }, (_, i) => product(`s${i}`, `Soda ${i}`, 'Soda'))
    const beers = Array.from({ length: 8 }, (_, i) => product(`b${i}`, `Beer ${i}`, 'Beer'))
    const wrapper = mountPanel({ products: [...sodas, ...beers] })

    expect(wrapper.findAll('li')).toHaveLength(50)
    await chipNamed(wrapper, 'Beer').trigger('click')
    expect(wrapper.findAll('li')).toHaveLength(50)
  })

  it('leaves the unselected in the order they were already in', async () => {
    const wrapper = mountPanel({
      products: [
        product('a', 'Cola', 'Soda'),
        product('b', 'Lager', 'Beer'),
        product('c', 'Tonic', 'Soda'),
        product('d', 'Stout', 'Beer')
      ]
    })
    await chipNamed(wrapper, 'Beer').trigger('click')
    // Beers lifted in their own order; sodas untouched beneath them.
    expect(rowNames(wrapper)).toEqual(['Lager', 'Stout', 'Cola', 'Tonic'])
  })

  it('lifts a second category without pushing the first back down', async () => {
    const wrapper = mountPanel({
      products: [
        product('a', 'Crisps', 'Snacks'),
        product('b', 'Lager', 'Beer'),
        product('c', 'Cola', 'Soda')
      ]
    })
    await chipNamed(wrapper, 'Beer').trigger('click')
    await chipNamed(wrapper, 'Soda').trigger('click')

    expect(rowNames(wrapper).slice(0, 2).sort()).toEqual(['Cola', 'Lager'])
    expect(rowNames(wrapper)[2]).toBe('Crisps')
  })

  it('puts the order back when the selection is cleared', async () => {
    const wrapper = mountPanel({
      products: [product('a', 'Cola', 'Soda'), product('b', 'Lager', 'Beer')]
    })
    const original = rowNames(wrapper)

    await chipNamed(wrapper, 'Beer').trigger('click')
    expect(rowNames(wrapper)).not.toEqual(original)

    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Clear')!
      .trigger('click')
    expect(rowNames(wrapper)).toEqual(original)
  })
})

describe('holding still while she ticks', () => {
  it('does not move a row when its own checkbox is ticked', async () => {
    // The failure this prevents is silent: a row jumps to the top, the list
    // closes up under her hand, and the next click lands on a different
    // product than the one she aimed at.
    const wrapper = mountPanel({
      products: [
        product('a', 'Cola', 'Soda'),
        product('b', 'Lager', 'Beer'),
        product('c', 'Tonic', 'Soda')
      ]
    })
    const before = rowNames(wrapper)

    await wrapper.findAll('input[type="checkbox"]')[3]!.setValue(true)

    expect(rowNames(wrapper)).toEqual(before)
    expect(assignButton(wrapper).text()).toContain('Assign 1 product')
  })

  it('holds the order across a run of individual ticks', async () => {
    const wrapper = mountPanel({
      products: [
        product('a', 'Cola', 'Soda'),
        product('b', 'Lager', 'Beer'),
        product('c', 'Tonic', 'Soda'),
        product('d', 'Stout', 'Beer')
      ]
    })
    const before = rowNames(wrapper)

    // Row checkboxes are offset by one: index 0 is "select all shown".
    for (const index of [2, 4, 1]) {
      await wrapper.findAll('input[type="checkbox"]')[index]!.setValue(true)
      expect(rowNames(wrapper)).toEqual(before)
    }
    expect(assignButton(wrapper).text()).toContain('Assign 3 products')
  })

  it('does not reorder when select-all-shown is used', async () => {
    // It acts on the rows already drawn, so it needs no surfacing either.
    const wrapper = mountPanel({
      products: [product('a', 'Cola', 'Soda'), product('b', 'Lager', 'Beer')]
    })
    const before = rowNames(wrapper)

    await wrapper.find('#unassigned-select-all').setValue(true)
    expect(rowNames(wrapper)).toEqual(before)
  })

  it('lifts hand-ticked rows at the next chip click', async () => {
    // Surfacing reflects the whole selection, not just the chip's own
    // products, so nothing she picked earlier is left stranded below.
    // Cola sits second so that surfacing only the chip's own products would
    // leave it below Crisps — otherwise it lands in the top two either way and
    // the assertion proves nothing.
    const wrapper = mountPanel({
      products: [
        product('a', 'Crisps', 'Snacks'),
        product('b', 'Cola', 'Soda'),
        product('c', 'Lager', 'Beer')
      ]
    })
    await wrapper.findAll('input[type="checkbox"]')[2]!.setValue(true)
    expect(rowNames(wrapper)[1]).toBe('Cola')

    await chipNamed(wrapper, 'Beer').trigger('click')
    expect(rowNames(wrapper).slice(0, 2).sort()).toEqual(['Cola', 'Lager'])
  })
})
