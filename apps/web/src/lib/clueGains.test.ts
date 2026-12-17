import { describe, expect, it } from 'vitest'
import { finalWinners, mostGained } from './clueGains'

const entries = (deltas: (number | undefined)[]) => deltas.map((delta, index) => ({
  playerId: String(index), nickname: `Player ${index}`, teamName: null, score: 1000 - index, rank: index + 1, delta,
}))

describe('most gained this clue', () => {
  it('uses the largest actual positive award rather than total score, including special/Final ties', () => {
    const players = entries([-400, 0, 800, 800, 200])
    expect(mostGained(players)).toEqual([players[2], players[3]])
  })

  describe('final winners', () => {
    it('keeps ties beyond the podium even with no positive scores', () => {
      expect(finalWinners([])).toEqual([])
      const players = [-2, -2, -2, -2, -4].map((score, index) => ({ ...entries([0])[0]!, playerId: String(index), score }))
      expect(finalWinners(players)).toEqual(players.slice(0, 4))
    })

    it('includes every member of tied winning teams rather than the best individual', () => {
      const players = entries([0, 0, 0, 0, 0]).map((entry, i) => ({
        ...entry, teamName: ['Red', 'Red', 'Blue', null, null][i] ?? null, score: [4, 6, 9, 5, 5][i]!,
      }))
      expect(finalWinners(players)).toEqual([players[0], players[1], players[3], players[4]])
    })
  })
  it('distinguishes no positive gain from unavailable results', () => {
    expect(mostGained(entries([-100, 0]))).toEqual([])
    expect(mostGained(entries([undefined, undefined]))).toBeUndefined()
    expect(mostGained([])).toBeUndefined()
  })
})
