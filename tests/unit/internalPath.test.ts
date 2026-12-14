import { describe, it, expect } from 'vitest'
import { internalPath } from '../../app/utils/internalPath'

describe('internalPath', () => {
  it.each(['/', '/orders', '/inventory?area=food&q=a//b#top', '/receive/1?next=https://x.example'])(
    'keeps %s, a page in this app',
    (path) => {
      expect(internalPath(path)).toBe(path)
    }
  )

  it.each([
    ['a full URL', 'https://evil.example/orders'],
    ['a URL without a scheme', '//evil.example'],
    ['a script', 'javascript:alert(1)'],
    ['a path with no leading slash', 'orders'],
    // Browsers read a backslash as a slash and drop tabs and newlines, so all
    // of these would open evil.example.
    ['a backslash for the second slash', '/\\evil.example'],
    ['a tab between the slashes', '/\t/evil.example'],
    ['a newline between the slashes', '/\n/evil.example'],
    ['a leading space', ' /orders'],
    ['nothing', ''],
    ['null', null],
    ['undefined', undefined],
    // Nuxt parses cookies, so a tampered one can be any type.
    ['a number', 7],
    ['an object', { path: '/orders' }]
  ])('refuses %s', (_what, path) => {
    expect(internalPath(path)).toBeNull()
  })
})
