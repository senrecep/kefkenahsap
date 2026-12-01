import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The admin tokens live in custom.scss (brief "OWN-WORLD"); this reads them back and checks every text pair passes AA.
const scss = readFileSync(new URL('../../../app/(payload)/custom.scss', import.meta.url), 'utf8')
const token = (name: string) => {
  const m = scss.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i'))
  if (!m) throw new Error(`--${name} missing from custom.scss`)
  return m[1]
}

// WCAG 2.2 relative luminance and contrast ratio.
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('admin tokens (#273)', () => {
  it('match the direction contract values', () => {
    expect([token('kp-paper'), token('kp-ink'), token('kp-ink-soft'), token('kp-pending'), token('kp-pending-wash')]).toEqual([
      '#fbfaf7',
      '#1d1f1c',
      '#5c5f58',
      '#8a5300',
      '#fdf3e1',
    ])
  })

  it.each([
    ['kp-ink', 'kp-paper'],
    ['kp-ink-soft', 'kp-paper'],
    ['kp-ink-soft', 'kp-mist'],
    ['kp-pending', 'kp-pending-wash'],
    ['kp-error', 'kp-error-wash'],
    ['kp-white', 'kp-action'],
    ['kp-white', 'kp-action-deep'],
  ])('%s on %s reaches 4.5:1', (fg, bg) => {
    expect(contrast(token(fg), token(bg))).toBeGreaterThanOrEqual(4.5)
  })

  // WCAG 1.4.11: an input's border is its only edge (white field on paper), so it needs 3:1 against both.
  it.each([
    ['kp-field-line', 'kp-white'],
    ['kp-field-line', 'kp-paper'],
    ['kp-field-line', 'kp-mist'],
  ])('%s on %s reaches 3:1', (fg, bg) => {
    expect(contrast(token(fg), token(bg))).toBeGreaterThanOrEqual(3)
  })
})
