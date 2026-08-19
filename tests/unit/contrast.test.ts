import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, sep } from 'node:path'

/**
 * WCAG 2.1 AA contrast, measured against the real tokens.
 *
 * This exists because the audit had already been done once, in Layer 3, and
 * three controls still shipped below the line — the inventory filter chips, the
 * login inputs, and the receive difference chip — plus the inline cell's
 * placeholder. Every one of them was a control written by hand rather than
 * assembled from the component vocabulary, so the rule was applied where the
 * rule was being read and nowhere else.
 *
 * A comment in main.css cannot catch that. Two things here can: the ratios are
 * recomputed from the palette, so changing a brand anchor and re-deriving the
 * ramp fails loudly rather than silently; and the light borders left in the app
 * are enumerated, so a new one has to be argued for rather than merely added.
 */

const CSS = readFileSync('app/assets/css/main.css', 'utf8')

const TOKENS: Record<string, string> = Object.fromEntries(
  [...CSS.matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1]!, m[2]!])
)

function channel(value: number): number {
  const c = value / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [
    number,
    number,
    number
  ]
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

/** Accepts a token name or a raw hex. */
function ratio(a: string, b: string): number {
  const [la, lb] = [TOKENS[a] ?? a, TOKENS[b] ?? b].map(luminance) as [number, number]
  const [hi, lo] = la > lb ? [la, lb] : [lb, la]
  return (hi + 0.05) / (lo + 0.05)
}

/** What a tint actually looks like once painted at `alpha` over white. */
function overWhite(token: string, alpha: number): string {
  const hex = TOKENS[token]!
  const mixed = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16))
    .map((c) => Math.round(alpha * c + (1 - alpha) * 255))
    .map((c) => c.toString(16).padStart(2, '0'))
    .join('')
  return `#${mixed}`
}

const TEXT = 4.5
const NON_TEXT = 3

describe('the palette still supports the rules main.css states', () => {
  it('resolves every token it is asked about', () => {
    // A renamed or removed step would otherwise make every ratio below compare
    // a literal string against itself and pass at 1:1.
    for (const token of ['slate-400', 'slate-500', 'teal-500', 'teal-600', 'warning-600']) {
      expect(TOKENS[token], token).toMatch(/^#[0-9a-f]{6}$/i)
    }
  })

  it('keeps white text off teal-500 and on teal-600', () => {
    expect(ratio('slate-50', 'teal-500')).toBeLessThan(TEXT)
    expect(ratio('slate-50', 'teal-600')).toBeGreaterThanOrEqual(TEXT)
  })

  it('gives control borders a 3:1 boundary at slate-500', () => {
    expect(ratio('slate-300', 'slate-50')).toBeLessThan(NON_TEXT)
    expect(ratio('slate-400', 'slate-50')).toBeLessThan(NON_TEXT)
    expect(ratio('slate-500', 'slate-50')).toBeGreaterThanOrEqual(NON_TEXT)
    // Chips also sit on the page tint rather than on a white card.
    expect(ratio('slate-500', 'slate-100')).toBeGreaterThanOrEqual(NON_TEXT)
  })

  it('needs the 600 step for a ring that stays in the status family', () => {
    expect(ratio('warning-500', 'warning-50')).toBeLessThan(NON_TEXT)
    expect(ratio('warning-600', 'warning-50')).toBeGreaterThanOrEqual(NON_TEXT)
  })

  it('gives placeholders 4.5:1 wherever they are drawn', () => {
    expect(ratio('slate-400', 'slate-50')).toBeLessThan(TEXT)
    expect(ratio('slate-500', 'slate-50')).toBeGreaterThanOrEqual(TEXT)

    // The inline cell is transparent, so its placeholder sits on whatever tint
    // the row carries — and those are painted at 60% over white.
    for (const tint of ['danger-50', 'warning-50']) {
      expect(ratio('slate-500', overWhite(tint, 0.6)), tint).toBeGreaterThanOrEqual(TEXT)
    }
  })

  it('keeps status text readable on its own tint', () => {
    for (const family of ['warning', 'success', 'danger', 'harbor']) {
      expect(ratio(`${family}-700`, `${family}-50`), family).toBeGreaterThanOrEqual(TEXT)
    }
  })

  it('keeps muted body text above 4.5:1 on both surfaces', () => {
    for (const surface of ['slate-50', 'slate-100']) {
      expect(ratio('slate-500', surface), surface).toBeGreaterThanOrEqual(TEXT)
    }
  })
})

/**
 * Every light boundary left in the app, and why it is allowed to be light.
 *
 * The point is not the list — it is that adding a sixth entry has to be a
 * decision someone writes down. That is the step that was missing when the
 * filter chips were built by copying a class string from somewhere else.
 */
const ALLOWED_LIGHT_BOUNDARIES: Record<string, string> = {
  'ui/Badge.vue ring-slate-300': 'A badge is a label, not a control. 1.4.11 does not reach it.',
  'ui/DataTable.vue border-slate-300': 'Dashed box around an empty table. Decorative.',
  'ui/EmptyState.vue border-slate-300': 'Dashed box around an empty state. Decorative.',
  'ui/Input.vue disabled:border-slate-300': 'Disabled controls are exempt from the minimums.',
  'ui/Select.vue disabled:border-slate-300': 'Disabled controls are exempt from the minimums.',
  'ui/Badge.vue ring-success-200': 'Badge again — a status label carries no affordance.',
  'ui/Badge.vue ring-warning-200': 'Badge again — a status label carries no affordance.',
  'ui/Badge.vue ring-danger-200': 'Badge again — a status label carries no affordance.',
  'ui/Badge.vue ring-harbor-200': 'Badge again — a status label carries no affordance.',
  'orders.vue ring-harbor-200': 'The "already on order" span. A label, not a control.'
}

/**
 * Utilities light enough to fail 1.4.11 if they ever identify a control.
 *
 * The status 200 rings are in here for the same reason the slate ones are: no
 * regex can tell a badge from a button, so both land in the list and the
 * difference gets written down once. That is exactly the call that went
 * unmade on the receive screen, where a real <button> borrowed a badge's ring
 * and sat at 1.37:1.
 *
 * Only RINGS are watched in the status families, not borders. A status border
 * is the edge of an alert panel — fifteen of them, all decorative, all the same
 * shape — and listing those would bury the one case that matters. A pill with a
 * ring is the thing that turns out to be a button.
 */
const LIGHT =
  /(?:disabled:)?(?:(?:ring|border)-slate-(?:300|400)|ring-(?:success|warning|danger|harbor)-200)/g

function vueFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) return vueFiles(path)
    return path.endsWith('.vue') ? [path] : []
  })
}

describe('light boundaries are enumerated, not accidental', () => {
  const found = vueFiles('app').flatMap((path) => {
    const shortPath = path
      .split(sep)
      .join('/')
      .replace(/^app\/(components|pages|layouts)\//, '')
    return [...new Set(readFileSync(path, 'utf8').match(LIGHT) ?? [])].map(
      (utility) => `${shortPath} ${utility}`
    )
  })

  it('finds no light boundary that has not been argued for', () => {
    const unexplained = found.filter((entry) => !(entry in ALLOWED_LIGHT_BOUNDARIES))
    // If this fails: is the thing a control? Then it needs slate-500. Is it a
    // divider, a disabled state or a label? Then add it above with the reason.
    expect(unexplained).toEqual([])
  })

  it('keeps the list honest by failing on a stale entry', () => {
    // An allow-list nobody prunes stops describing the app it guards.
    const stale = Object.keys(ALLOWED_LIGHT_BOUNDARIES).filter((entry) => !found.includes(entry))
    expect(stale).toEqual([])
  })

  it('never draws a placeholder in the disabled colour', () => {
    // slate-400 is the disabled token. A placeholder carries information, so it
    // needs 4.5:1 and slate-400 gives 2.44:1.
    const offenders = vueFiles('app').filter((path) =>
      readFileSync(path, 'utf8').includes('placeholder:text-slate-400')
    )
    expect(offenders).toEqual([])
    expect(CSS).not.toMatch(/::placeholder\s*\{\s*color:\s*var\(--color-slate-400\)/)
  })
})
