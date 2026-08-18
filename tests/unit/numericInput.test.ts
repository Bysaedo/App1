import { describe, it, expect } from 'vitest'
import {
  parseNumericInput,
  isBlankNumericInput,
  formatNumericInput
} from '../../app/utils/numericInput'

/**
 * Regression cover for the crash that stopped every inline edit in the app.
 *
 * The original parse() took `text: string` and opened with `text.trim()`. Its
 * tests only ever passed strings, so they agreed with the assumption instead of
 * checking it — and the assumption was wrong. Vue's v-model casts the value of
 * an `<input type="number">` to a number on its own, so the very first
 * keystroke put a number into a ref declared as holding a string, and every
 * commit path threw before anything could be enqueued.
 *
 * The cases below are written as the shapes v-model actually produces, not as
 * the shapes the function was designed for.
 */
describe('parseNumericInput', () => {
  describe('what v-model actually hands over', () => {
    it('reads a number, which is what a number input yields once typed in', () => {
      // The case that crashed: "12" typed into <input type="number"> arrives
      // as the number 12, and 12.trim is not a function.
      expect(parseNumericInput(12)).toBe(12)
      expect(parseNumericInput(0)).toBe(0)
      expect(parseNumericInput(7.5)).toBe(7.5)
    })

    it('reads the empty string a cleared number input yields', () => {
      // looseToNumber("") is NaN, so Vue leaves it as the original "".
      expect(parseNumericInput('')).toBeNull()
    })

    it('reads null, which is what an unset par level starts as', () => {
      // Most seeded products have no par levels at all, so this is the common case.
      expect(parseNumericInput(null)).toBeNull()
      expect(parseNumericInput(undefined)).toBeNull()
    })

    it('reads a negative number', () => {
      expect(parseNumericInput(-3)).toBe(-3)
    })
  })

  describe('strings, which is all the original version handled', () => {
    it('reads a numeric string', () => {
      expect(parseNumericInput('12')).toBe(12)
      expect(parseNumericInput('0.25')).toBe(0.25)
    })

    it('reads a padded numeric string', () => {
      expect(parseNumericInput('  8  ')).toBe(8)
    })

    it('treats whitespace as blank', () => {
      expect(parseNumericInput('   ')).toBeNull()
    })

    it('refuses a string that is not a number', () => {
      expect(parseNumericInput('abc')).toBeNull()
      expect(parseNumericInput('1e')).toBeNull()
    })
  })

  describe('values that must never become a stock level', () => {
    it('refuses NaN and Infinity', () => {
      // Reachable by pasting into the field; silently storing either would put
      // a product's stock beyond repair.
      expect(parseNumericInput(Number.NaN)).toBeNull()
      expect(parseNumericInput(Number.POSITIVE_INFINITY)).toBeNull()
      expect(parseNumericInput(Number.NEGATIVE_INFINITY)).toBeNull()
    })
  })

  it('never throws, whatever it is handed', () => {
    // The original threw a TypeError on the commit path, which is why no save
    // ever fired and no error ever surfaced to the user.
    for (const value of [null, undefined, '', '  ', 'abc', 0, 12, -1, 7.5, Number.NaN]) {
      expect(() => parseNumericInput(value as never), String(value)).not.toThrow()
    }
  })
})

describe('isBlankNumericInput', () => {
  it('separates an empty field from an unreadable one', () => {
    // Blank is a real answer for a par level and a rejected one for stock, so
    // the two cannot be collapsed into "parse returned null".
    expect(isBlankNumericInput(null)).toBe(true)
    expect(isBlankNumericInput(undefined)).toBe(true)
    expect(isBlankNumericInput('')).toBe(true)
    expect(isBlankNumericInput('   ')).toBe(true)

    expect(isBlankNumericInput('abc')).toBe(false)
    expect(isBlankNumericInput(0)).toBe(false)
    expect(isBlankNumericInput(12)).toBe(false)
  })

  it('does not treat zero as blank', () => {
    // An empty shelf counted as 0 is a real count, not a missing answer.
    expect(isBlankNumericInput(0)).toBe(false)
    expect(parseNumericInput(0)).toBe(0)
  })

  it('never throws, whatever it is handed', () => {
    for (const value of [null, undefined, '', 0, 12, 'abc']) {
      expect(() => isBlankNumericInput(value as never), String(value)).not.toThrow()
    }
  })
})

describe('formatNumericInput', () => {
  it('renders an unset value as an empty cell', () => {
    expect(formatNumericInput(null)).toBe('')
    expect(formatNumericInput(undefined)).toBe('')
  })

  it('renders numbers, including zero', () => {
    expect(formatNumericInput(0)).toBe('0')
    expect(formatNumericInput(7.5)).toBe('7.5')
  })

  it('round-trips through parse', () => {
    for (const value of [0, 1, 7.5, -3]) {
      expect(parseNumericInput(formatNumericInput(value))).toBe(value)
    }
  })
})
