import { describe, expect, it } from 'vitest'
import { applyAnswerProgress, cluesFromSnapshot, expectedRoomContext, leaderboardFromPlayers, playersFromSnapshot, priceResultsFromSnapshot, roomFromSnapshot, type RawSnapshot } from './snapshot'

const snapshot: RawSnapshot = {
  code: 'ABC123',
  joinUrl: 'https://example.com/play/ABC123',
  phase: 'LOBBY',
  stateVersion: 7,
  roomGeneration: 'room-generation',
  attempt: 3,
  window: 4,
  wagerGeneration: 2,
  joiningLocked: false,
  usedClueIds: [],
  board: [],
  players: [],
}

it('keeps avatars attached to players when ranked and drops unknown or missing IDs', () => {
  const players = ['F1', undefined, 'F9'].map((avatarId, score) => ({
    playerId: String(score), nickname: `Dog ${score}`, avatarId, score, connected: true, teamName: null,
  }))
  expect(playersFromSnapshot({ players }).map(p => p.avatarId)).toEqual(['F1', undefined, undefined])
  expect(leaderboardFromPlayers(players).map(p => p.avatarId)).toEqual([undefined, undefined, 'F1'])
})

it('distinguishes settled nonrespondents with zero gain from unavailable clue results', () => {
  const players = [{ playerId: 'alex', nickname: 'Alex', teamName: null, score: 100, connected: true }]
  expect(leaderboardFromPlayers(players, new Map())[0]?.delta).toBe(0)
  expect(leaderboardFromPlayers(players)[0]?.delta).toBeUndefined()
})
describe('expectedRoomContext', () => {
  it('carries the authoritative room and attempt context into mutations', () => {
    expect(expectedRoomContext(snapshot)).toEqual({
      expectedStateVersion: 7,
      expectedRoomGeneration: 'room-generation',
      expectedAttempt: 3,
      expectedWindow: 4,
      expectedWagerGeneration: 2,
    })

  })

  it('uses the latest generations after a reset or replacement', () => {
    const next = {
      ...snapshot,
      stateVersion: 8,
      roomGeneration: 'replacement-generation',
      attempt: 4,
      window: 5,
      wagerGeneration: 3,
    }
    expect(expectedRoomContext(next)).toEqual({
      expectedStateVersion: 8,
      expectedRoomGeneration: 'replacement-generation',
      expectedAttempt: 4,
      expectedWindow: 5,
      expectedWagerGeneration: 3,
    })
    expect(expectedRoomContext(snapshot).expectedAttempt).toBe(3)
  })

  it('does not invent an authoritative context before a snapshot arrives', () => {
    expect(Object.values(expectedRoomContext(null))).toEqual([
      undefined, undefined, undefined, undefined, undefined,
    ])
  })
})

describe('answer progress', () => {
  const active = { ...snapshot, phase: 'ACCEPTING_ANSWERS' as const, snapshotSequence: 10,
    players: [{ playerId: 'alex', nickname: 'Alex', score: 0, connected: false, teamName: null }],
    answeredPlayerIds: [] }
  const update = { ...active, snapshotSequence: 11, answerProgress: { answered: 1, total: 1 },
    answeredPlayerIds: ['alex'] }

  it('merges aggregate progress without replacing board data or leaking private submissions', () => {
    const next = applyAnswerProgress(active, update)!
    expect(next.board).toBe(active.board)
    expect(roomFromSnapshot(next).answerProgress).toEqual({ answered: 1, total: 1 })
    expect(playersFromSnapshot(next)[0]).toMatchObject({ connected: false, hasAnsweredCurrentClue: true })
    expect(next).not.toHaveProperty('submissions')
  })

  describe('price reveal mapping', () => {
    const price = { ...snapshot, phase: 'FINAL_QUESTION' as const,
      activeClue: { id: 'price', categoryId: 'prices', type: 'price_slider' as const,
        prompt: 'Price?', boardValue: 100, timerSeconds: 30,
        price: { min: 0, max: 200, step: 1, prefix: '$' } } }
    it('defaults legacy rules on and carries only a numeric revealed target', () => {
      expect(cluesFromSnapshot(price)[0]).toMatchObject({ allowOverbid: true, revealedPrice: undefined })
      expect(cluesFromSnapshot({ ...price, activeClue: { ...price.activeClue, answer: 0 } })[0])
        .toMatchObject({ revealedPrice: 0 })
      expect(cluesFromSnapshot({ ...price, activeClue: { ...price.activeClue, answer: '$100',
        price: { ...price.activeClue.price, allowOverbid: false } } })[0])
        .toMatchObject({ allowOverbid: false, revealedPrice: undefined })
    })
    it('recovers unusable legacy steps without changing the source config or target', () => {
      const activeClue = { ...price.activeClue, price: { min: 0, max: 0.5, step: 1, prefix: '$' } }
      expect(cluesFromSnapshot({ ...price, activeClue })[0]).toMatchObject({ min: 0, max: 0.5, step: 0.5 })
      expect(activeClue.price.step).toBe(1)
    })
    it('uses the revealed price, not a missing Final rank, to identify actual above-target guesses', () => {
      const revealed = { ...price, phase: 'REVEAL' as const, activeClue: { ...price.activeClue, answer: 100 },
        results: [
          { playerId: 'under', answer: '90', correct: 1, rank: null, pointsAwarded: 20, evaluation: null },
          { playerId: 'over', answer: '110', correct: 1, rank: 1, pointsAwarded: 20, evaluation: null },
          { playerId: 'missing', answer: 'null', correct: 0, rank: null, pointsAwarded: -20, evaluation: null },
        ] }
      expect(priceResultsFromSnapshot(revealed)).toEqual(expect.arrayContaining([
        expect.objectContaining({ playerId: 'under', overbid: false }),
        expect.objectContaining({ playerId: 'over', overbid: true }),
      ]))
      expect(priceResultsFromSnapshot(revealed)).toHaveLength(2)
      expect(priceResultsFromSnapshot(price)).toBeUndefined()
    })
    it('retains every real guess for the distribution, not only the three closest', () => {
      const results = Array.from({ length: 50 }, (_, index) => ({ playerId: `p${index}`, answer: String(index),
        correct: 0, rank: index + 1, pointsAwarded: 0, evaluation: null }))
      expect(priceResultsFromSnapshot({ ...price, phase: 'REVEAL', results })).toHaveLength(50)
    })
  })

  it('renumbers earlier taps in place without reordering player slots', () => {
    const players = [active.players[0]!, { ...active.players[0]!, playerId: 'bee' }]
    const first = playersFromSnapshot({ players, answeredPlayerIds: ['alex'] })
    const both = playersFromSnapshot({ players, answeredPlayerIds: ['bee', 'alex'] })
    expect(first.map(player => player.answerOrder)).toEqual([1, undefined])
    expect(both.map(player => [player.id, player.answerOrder])).toEqual([['alex', 2], ['bee', 1]])
  })
  it('prefers public eligible IDs over private submissions and clears names for a fresh attempt', () => {
    expect(playersFromSnapshot({ ...active, submissions: [{ playerId: 'alex', elapsedMs: 1, receivedAt: '' }] })[0]
      ?.hasAnsweredCurrentClue).toBe(false)
    const answered = applyAnswerProgress(active, update)!
    const reset = { ...active, attempt: 4, window: 5, snapshotSequence: 12 }
    expect(applyAnswerProgress(reset, update)).toBe(reset)
    expect(playersFromSnapshot(reset)[0]?.hasAnsweredCurrentClue).toBe(false)
    expect(playersFromSnapshot(answered)[0]?.hasAnsweredCurrentClue).toBe(true)
  })

  it('rejects stale progress, other rooms, and previous clue/window generations', () => {
    for (const change of [
      { snapshotSequence: 9 }, { snapshotSequence: 10 }, { code: 'OTHER' },
      { roomGeneration: 'old' }, { attempt: 2 }, { window: 3 },
      { stateVersion: 6 }, { clueId: 'old-clue' }, { phase: 'ANSWERS_CLOSED' as const },
    ]) expect(applyAnswerProgress(active, { ...update, ...change })).toBe(active)
    expect(applyAnswerProgress(null, update)).toBeNull()
  })
})
