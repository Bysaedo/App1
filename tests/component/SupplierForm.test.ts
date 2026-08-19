// @vitest-environment happy-dom
import { describe, it, expect, beforeAll } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref, computed, watch, useId } from 'vue'
import SupplierForm from '../../app/components/SupplierForm.vue'
import AppIcon from '../../app/components/AppIcon.vue'
import Field from '../../app/components/ui/Field.vue'
import Input from '../../app/components/ui/Input.vue'
import Select from '../../app/components/ui/Select.vue'
import Button from '../../app/components/ui/Button.vue'
import { EMPTY_SUPPLIER_FORM, type SupplierFormValues } from '../../app/utils/suppliers'

/**
 * The form is where the vendor-agnostic promise is either kept or quietly
 * broken. A required contact field, a method that could not be left blank, or a
 * duplicate name treated as an error would each reintroduce exactly the
 * friction the product exists to avoid — and none of that is visible from
 * reading the composable.
 */
beforeAll(() => {
  Object.assign(globalThis, { ref, computed, watch, useId })
})

function mountForm(values: Partial<SupplierFormValues> = {}, props: Record<string, unknown> = {}) {
  return mount(SupplierForm, {
    props: {
      modelValue: { ...EMPTY_SUPPLIER_FORM, ...values },
      submitLabel: 'Add supplier',
      ...props
    },
    global: {
      components: { AppIcon, UiField: Field, UiInput: Input, UiSelect: Select, UiButton: Button }
    }
  })
}

/** Labels carrying the required marker. */
function requiredLabels(wrapper: ReturnType<typeof mountForm>): string[] {
  return wrapper
    .findAll('label')
    .filter((label) => label.find('span.sr-only').exists())
    .map((label) => label.text().replace('*', '').replace('(required)', '').trim())
}

describe('what the form demands', () => {
  it('accepts a supplier with nothing but a name', async () => {
    const wrapper = mountForm({ name: 'Market — limes guy' })
    await wrapper.find('form').trigger('submit')
    expect(wrapper.emitted('submit')).toHaveLength(1)
  })

  it('marks only the name required', () => {
    const required = requiredLabels(mountForm())
    expect(required).toEqual(['Name'])
  })

  it('will not submit without a name', async () => {
    const wrapper = mountForm()
    await wrapper.find('form').trigger('submit')
    expect(wrapper.emitted('submit')).toBeUndefined()
    expect(wrapper.text()).toContain('Give the supplier a name.')
  })

  it('lets the order method be left unset', () => {
    // "Not recorded" is a real answer — plenty of venues have not thought about
    // it, and being made to choose is friction for nothing.
    const select = mountForm().find('select')
    const placeholder = select.findAll('option')[0]!
    expect(placeholder.text()).toBe('Not recorded')
  })
})

describe('the vendor-agnostic promise, in the copy', () => {
  it('says on the name field that anyone can be added', () => {
    expect(mountForm().text()).toContain('No approved list, no catalogue.')
  })

  it('warns about a duplicate name without blocking it', async () => {
    // Two Coca-Cola depots is a real arrangement, and only the user knows
    // whether this is that or a slip.
    const wrapper = mountForm({ name: 'Greco' }, { existingNames: ['Greco'] })
    expect(wrapper.text()).toContain('That is allowed')

    await wrapper.find('form').trigger('submit')
    expect(wrapper.emitted('submit')).toHaveLength(1)
  })

  it('invites the arrangement that fits no field', () => {
    // The requirement that started the extra column: "Rep stops by Thursdays"
    // has to have somewhere to go.
    expect(mountForm().text()).toContain('Rep stops by Thursdays')
  })

  it('describes the chosen method as a habit rather than a protocol', async () => {
    const wrapper = mountForm({ order_method: 'rep' })
    expect(wrapper.text()).toContain('Someone stops by and takes it.')
  })
})

describe('editing', () => {
  it('shows the values it was given', () => {
    const wrapper = mountForm({
      name: 'Greco',
      contact: 'Dave — 555 0142',
      order_method: 'rep',
      order_note: 'Stops by Thursdays'
    })
    const values = wrapper.findAll('input').map((input) => input.element.value)
    expect(values).toContain('Greco')
    expect(values).toContain('Dave — 555 0142')
    expect(values).toContain('Stops by Thursdays')
  })

  it('emits a whole patched object rather than mutating its prop', async () => {
    const wrapper = mountForm({ name: 'Greco' })
    await wrapper.findAll('input')[1]!.setValue('555 0142')

    const emitted = wrapper.emitted('update:modelValue')
    expect(emitted).toHaveLength(1)
    expect(emitted![0]![0]).toMatchObject({ name: 'Greco', contact: '555 0142' })
  })
})
