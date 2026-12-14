import { describe, expect, it } from 'vitest'
import { incrementPrice, resolvePriceStep, validPriceBounds } from './price-slider.js'

describe('price slider recovery and increments', () => {
  it('keeps valid steps and recovers unusable legacy steps, including sub-unit ranges', () => {
    expect(resolvePriceStep(2, 5, 0.1)).toBe(0.1)
    for (const step of [undefined, null, '1', 0, -1, NaN, Infinity, 10]) {
      expect(resolvePriceStep(0, 0.5, step)).toBe(0.5)
      expect(resolvePriceStep(0, 5, step)).toBe(1)
    }
    expect(resolvePriceStep(0.1, 0.3, 0.05)).toBe(0.05)
  })

  it('rejects unusable bounds instead of inventing a playable range', () => {
    for (const [min, max] of [[0, 0], [5, 2], [-1, 2], [0, NaN], [0, Infinity]]) {
      expect(validPriceBounds(min!, max!)).toBe(false)
    }
  })

  it('does not accumulate decimal errors on repeated min-relative increments', () => {
    let value = 0.05
    for (let count = 0; count < 10; count++) value = incrementPrice(value, 1, 0.05, 2, 0.1)
    expect(value).toBe(1.05)
    for (let count = 0; count < 10; count++) value = incrementPrice(value, -1, 0.05, 2, 0.1)
    expect(value).toBe(0.05)
    expect(incrementPrice(2, 1, 0, 2, 0.1)).toBe(2)
    expect(incrementPrice(0, -1, 0, 2, 0.1)).toBe(0)
    expect(incrementPrice(0.9, 1, 0, 1, 0.3)).toBeCloseTo(0.9)
    expect(incrementPrice(1_000_000_000, 1, 1_000_000_000, 1_000_000_001, 0.000001))
      .toBeGreaterThan(1_000_000_000)
  })
})
