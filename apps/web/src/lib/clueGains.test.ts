import { describe, expect, it } from 'vitest'
import { mostGained } from './clueGains'

const entries = (deltas: (number | undefined)[]) => deltas.map((delta, index) => ({
  playerId: String(index), nickname: `Player ${index}`, teamName: null, score: 1000 - index, rank: index + 1, delta,
}))

describe('most gained this clue', () => {
  it('uses the largest actual positive award rather than total score, including special/Final ties', () => {
    const players = entries([-400, 0, 800, 800, 200])
    expect(mostGained(players)).toEqual([players[2], players[3]])
  })
  it('distinguishes no positive gain from unavailable results', () => {
    expect(mostGained(entries([-100, 0]))).toEqual([])
    expect(mostGained(entries([undefined, undefined]))).toBeUndefined()
    expect(mostGained([])).toBeUndefined()
  })
})
