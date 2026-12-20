import { expect, it } from 'vitest'
import type { ServerClueDetail, ServerPackDetail } from './apiClient'
import { clueIssue, previewGame } from './hostPreview'

const clue: ServerClueDetail = {
  id: 'song', type: 'music_multiple_choice', position: 0, prompt: 'Which city?', timerSeconds: 31,
  boardValue: 400, finalQuestion: false, mediaAssetId: 'audio', revealMediaAssetId: 'answer',
  config: { choices: ['Paris', 'Lyon'], correctAnswer: 'paris' },
}
const pack: ServerPackDetail = {
  id: 'pack', title: 'Quiz', description: '', status: 'draft', defaultSettings: {}, createdAt: '', updatedAt: '',
  categories: [{ id: 'cities', position: 0, title: 'Cities', clues: [clue] }],
}

it('keeps special introductions, votes and wagers free of question and answer content', () => {
  const intro = previewGame(pack, 'CLUE_READY', 8, 0, clue, 'speed_round')
  expect(intro.clues[0]).toMatchObject({ prompt: '', timerSeconds: 16, options: [] })
  const vote = previewGame(pack, 'SPECIAL_VOTE', 8, 0, clue, 'forced_player')
  expect(vote.room.specialVotedPlayerIds).toHaveLength(4)
  const wager = previewGame(pack, 'FINAL_WAGER', 8, 0, { ...clue, finalQuestion: true })
  for (const game of [intro, vote, wager]) expect(JSON.stringify(game)).not.toMatch(/Which city|Paris|Lyon|stream/)
})

it('keeps eligibility, sample seats and submitted responses consistent', () => {
  const question = previewGame(pack, 'ACCEPTING_ANSWERS', 30, 0, clue, 'speed_round')
  expect(question.room).toMatchObject({ pausedSeconds: 8, answerProgress: { answered: 15, total: 30 } })
  expect(question.players.filter(player => player.hasAnsweredCurrentClue)).toHaveLength(15)
  expect(question.clues[0]?.mediaUrl).toBeUndefined()
  const results = previewGame(pack, 'LEADERBOARD', 30, 0, clue)
  expect(results.answerBreakdown).toMatchObject({ total: 30, choices: [
    { label: 'Paris', count: 8 }, { label: 'Lyon', count: 16 }, { count: 6 },
  ] })
  const forced = previewGame(pack, 'LEADERBOARD', 30, 2, clue, 'forced_player')
  expect(forced.answerBreakdown?.total).toBe(1)
  expect(forced.ownResult).toBeUndefined()
})

it('distinguishes an incomplete draft from a valid zero price and keeps Final off the board', () => {
  const price: ServerClueDetail = { ...clue, id: 'price', type: 'price_slider', finalQuestion: true,
    config: { min: 0, max: 100, correctPrice: 0 } }
  expect(clueIssue(price)).toBeUndefined()
  expect(clueIssue({ ...price, config: { min: 5, max: 5 } })).toBeTruthy()
  expect(clueIssue({ ...clue, config: {} })).toBeTruthy()
  const game = previewGame(pack, 'REVEAL', 1, 0, price)
  expect(game.categories[0]?.clueIds).toEqual(['song'])
  expect(game.priceResults?.[0]?.guess).toBe(0)
  expect(game.ownResult).toMatchObject({ correct: true, pointsAwarded: 100 })
})
