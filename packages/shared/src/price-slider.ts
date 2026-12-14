export function validPriceBounds(min: number, max: number): boolean {
  return Number.isFinite(min) && Number.isFinite(max) && min >= 0 && max > min &&
    Number.isFinite(max - min)
}

export function resolvePriceStep(min: number, max: number, step: unknown): number {
  if (!validPriceBounds(min, max)) return 1
  return typeof step === 'number' && Number.isFinite(step) && step > 0 && step <= max - min
    ? step : Math.min(1, max - min)
}

export function incrementPrice(value: number, direction: -1 | 1, min: number, max: number, step: number): number {
  const lastStep = Math.floor((max - min) / step + Number.EPSILON * 4 * Math.abs((max - min) / step))
  const index = Math.min(lastStep, Math.max(0, Math.round((value - min) / step) + direction))
  const next = min + index * step
  return Math.min(max, Math.max(min, next))
}
