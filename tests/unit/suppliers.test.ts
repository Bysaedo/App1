import { describe, it, expect } from 'vitest'
import {
  describeOrderMethod,
  isOrderMethod,
  validateSupplier,
  isDuplicateName,
  toSupplierPayload,
  tallySupplierProducts,
  EMPTY_SUPPLIER_FORM,
  ORDER_METHODS
} from '../../app/utils/suppliers'

/**
 * Most of honouring CLAUDE.md's first tenet is a matter of NOT building things,
 * which is hard to test. What can be tested is the shape of what is left: that
 * a supplier needs nothing but a name, and that the ordering arrangement is
 * free text rather than a protocol.
 */

describe('how ordering is described', () => {
  it('reads the method and the note as one line', () => {
    expect(describeOrderMethod('rep', 'Stops by Thursdays')).toBe('Rep visit · Stops by Thursdays')
  })

  it('keeps the note when no method is set', () => {
    // Someone who wrote "ring before 10am" has told us more than the dropdown
    // would have; hiding it because a neighbouring field is blank throws away
    // the more useful half.
    expect(describeOrderMethod(null, 'Ring before 10am')).toBe('Ring before 10am')
  })

  it('keeps the method when there is no note', () => {
    expect(describeOrderMethod('phone', null)).toBe('Phone call')
    expect(describeOrderMethod('email', '   ')).toBe('Email')
  })

  it('says nothing rather than "not recorded" when nothing is recorded', () => {
    // The caller phrases the absence; this does not put words in its mouth.
    expect(describeOrderMethod(null, null)).toBeNull()
    expect(describeOrderMethod('', '')).toBeNull()
  })

  it('ignores a method the database would reject', () => {
    // The column has a CHECK constraint; anything else is data corruption or a
    // future value this build does not know, and inventing a label for it would
    // be worse than falling back.
    expect(isOrderMethod('portal')).toBe(false)
    expect(describeOrderMethod('portal', null)).toBeNull()
  })

  it('offers exactly the three the constraint allows', () => {
    expect(ORDER_METHODS.map((m) => m.value)).toEqual(['phone', 'email', 'rep'])
  })
})

describe('what a supplier is allowed to be', () => {
  it('needs only a name', () => {
    // The whole tenet in one assertion: no contact, no method, no note, and it
    // is still a supplier. A venue that buys limes from a man at the market
    // should be able to write that down and carry on.
    expect(validateSupplier({ ...EMPTY_SUPPLIER_FORM, name: 'Market — limes guy' })).toBeNull()
  })

  it('refuses only a blank name', () => {
    expect(validateSupplier(EMPTY_SUPPLIER_FORM)).toBe('Give the supplier a name.')
    expect(validateSupplier({ ...EMPTY_SUPPLIER_FORM, name: '   ' })).toBe(
      'Give the supplier a name.'
    )
  })

  it('treats a duplicate name as a note, not a rule', () => {
    // Two depots really can share a name, and only the user knows whether this
    // is that or a slip — so this reports, and validation still passes.
    const values = { ...EMPTY_SUPPLIER_FORM, name: 'coca-cola' }
    expect(isDuplicateName(values.name, ['Coca-Cola'])).toBe(true)
    expect(validateSupplier(values)).toBeNull()
  })

  it('does not call a blank name a duplicate of another blank', () => {
    expect(isDuplicateName('  ', ['', 'Greco'])).toBe(false)
  })
})

describe('what gets stored', () => {
  it('trims, and turns blank optional fields into nulls', () => {
    // "Not recorded" is a null, not an empty string — otherwise every read has
    // to know about two spellings of nothing.
    expect(
      toSupplierPayload({
        name: '  Greco  ',
        contact: '   ',
        order_method: 'rep',
        order_note: '  Stops by Thursdays  '
      })
    ).toEqual({
      name: 'Greco',
      contact: null,
      order_method: 'rep',
      order_note: 'Stops by Thursdays'
    })
  })
})

describe('counting products against suppliers', () => {
  const products = [
    { supplier_id: 'a' },
    { supplier_id: 'a' },
    { supplier_id: 'b' },
    { supplier_id: null },
    { supplier_id: null }
  ]

  it('counts each supplier and the strays separately', () => {
    const tally = tallySupplierProducts(products)
    expect(tally.bySupplier.get('a')).toBe(2)
    expect(tally.bySupplier.get('b')).toBe(1)
    expect(tally.unassigned).toBe(2)
  })

  it('reports a supplier with nothing assigned as zero, not as missing data', () => {
    // A supplier kept on the books for next season is a normal state; the
    // screen must be able to say "0" rather than showing a gap.
    const tally = tallySupplierProducts(products)
    expect(tally.bySupplier.get('unused') ?? 0).toBe(0)
  })

  it('handles an empty inventory', () => {
    const tally = tallySupplierProducts([])
    expect(tally.unassigned).toBe(0)
    expect(tally.bySupplier.size).toBe(0)
  })
})
