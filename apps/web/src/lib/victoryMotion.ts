const motions = ['hop', 'flip', 'wiggle'] as const
export type VictoryMotion = typeof motions[number]

// A repeatable draw across displays, independent of roster order and avatar choice.
export function victoryMotion(result: string, playerId: string): VictoryMotion {
  let seed = 0
  for (const char of JSON.stringify([result, playerId])) {
    seed = Math.imul(seed, 31) + char.charCodeAt(0)
  }
  seed = Math.imul(seed ^ (seed >>> 16), 0x45d9f3b)
  return motions[((seed ^ (seed >>> 16)) >>> 0) % motions.length]!
}
