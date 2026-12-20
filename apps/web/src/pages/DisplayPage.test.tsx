import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useRoomWatch } from '../data/hooks'
import type { GameState } from '../data/types'
import { DisplayPage } from './DisplayPage'
import { RoundResults } from '../components/leaderboard/RoundResults'

vi.mock('../data/hooks', () => ({ useRoomWatch: vi.fn() }))
vi.mock('react-router-dom', () => ({ useParams: () => ({ roomCode: 'TEST' }) }))

let game: GameState
const render = () => renderToStaticMarkup(<DisplayPage />)

beforeEach(() => {
  vi.stubGlobal('document', { fullscreenElement: null })
  game = {
    room: { code: 'TEST', generation: 'game', attempt: 1, phase: 'LEADERBOARD', joinUrl: '', locked: false,
      stateVersion: 1, finalRound: true, hasFinalQuestion: true, teams: [], specialVotedPlayerIds: [] },
    categories: [], players: [], clues: [], currentClueId: 'clue', wageredPlayerIds: [], connection: 'connected',
    leaderboard: Array.from({ length: 16 }, (_, i) => ({
      playerId: `p${i}`, nickname: `Player ${i}`, avatarId: 'A2', teamName: null, score: 100, rank: i + 1, delta: 10,
    })),
  }
  vi.mocked(useRoomWatch).mockReturnValue({ game, loading: false, error: null })
})

afterEach(() => vi.unstubAllGlobals())

it('removes redundant titles only on the shared results screens', () => {
  for (const phase of ['LEADERBOARD', 'FINISHED'] as const) {
    game.room.phase = phase
    const html = render()
    expect(html).not.toMatch(/>Final results<|<h2>Leaderboard<\/h2>/)
    expect(html).toContain('aria-label="Leaderboard"')
  }
  expect(renderToStaticMarkup(<RoundResults entries={game.leaderboard} />)).toContain('<h2>Leaderboard</h2>')
})

it('shows the answering player without a visible or spoken submission number', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  game.room.phase = 'ACCEPTING_ANSWERS'
  game.players = [{ id: 'alex', nickname: 'Alex', connected: true, teamName: null,
    score: 0, hasAnsweredCurrentClue: true, answerOrder: 1 }]
  game.clues = [{ id: 'clue', categoryId: 'cat', type: 'music-free-text', used: false,
    value: 400, prompt: 'Question', timerSeconds: 30 }]
  const html = render()
  expect(html).toContain('Alex')
  expect(html).not.toMatch(/#1\b|answer number 1/)
})

it('shows the effective Speed Round duration without mounting the question', () => {
  game.room.phase = 'CLUE_READY'
  game.room.finalRound = false
  game.clues = [{ id: 'clue', categoryId: 'cat', type: 'music-free-text', used: false,
    value: 400, prompt: 'Hidden question', special: 'speed_round', timerSeconds: 15 }]
  const html = render()
  expect(html).toContain('Speed Round')
  expect(html).toContain('15 seconds')
  expect(html).not.toMatch(/Hidden question|Display zoom|role="timer"/)
})

it('draws per player, not avatar or position, and keeps the pick on reconnect', () => {
  const picks = () => [...render().matchAll(/data-motion="(\w+)"/g)].map(match => match[1])
  const first = picks()
  expect(first).toHaveLength(16)
  expect(new Set(first)).toEqual(new Set(['hop', 'flip', 'wiggle']))
  game.leaderboard.reverse()
  game.room.stateVersion++
  game.connection = 'reconnecting'
  expect(picks()).toEqual([...first].reverse())
  expect(render()).toContain('animation-play-state:paused')
  game.room.attempt = 2
  expect(picks()).not.toEqual([...first].reverse())
})

it('celebrates only positive clue winners, not Final wagers', () => {
  for (const entry of game.leaderboard) entry.delta = 0
  expect(render()).not.toContain('/avatars/victory/')
  game.leaderboard[0]!.delta = 1
  expect(render().match(/data-motion=/g)).toHaveLength(1)
  game.room.phase = 'FINAL_WAGER'
  expect(render()).not.toContain('/avatars/victory/')
  expect(render()).toContain('Player 4')
  expect(render()).not.toContain('Player 5')
})

it('keeps full team totals and individual answers in paged results', () => {
  for (const entry of game.leaderboard) entry.teamName = 'Blue'
  game.answerBreakdown = { kind: 'free-text', total: 16, responses: game.leaderboard.map(entry => ({
    playerId: entry.playerId, nickname: entry.nickname, answer: entry.playerId === 'p15' ? null : 'Guess',
  })) }
  const html = render()
  expect(html.match(/Team score 1600/g)).toHaveLength(16)
  expect(html.match(/>Guess</g)).toHaveLength(15)
  expect(html).toContain('No answer')
})

it('labels continuations of multiline answers with the same player', () => {
  game.answerBreakdown = { kind: 'free-text', total: 1, responses: [
    { playerId: 'p0', nickname: 'Jamie', answer: 'one\ntwo\nthree\nfour\nfive\nsix\nseven' },
  ] }
  const html = render()
  expect(html).toContain('Jamie (continued)')
  expect(html).toContain('seven')
})

it('puts every tied champion above the podium, including name-only seats', () => {
  game.room.phase = 'FINISHED'
  game.leaderboard[0]!.avatarId = undefined
  const html = render()
  const strip = html.slice(html.indexOf('Game winners'), html.indexOf('</section>', html.indexOf('Game winners')))
  expect(strip).toContain('Player 0')
  expect(strip).toContain('Player 15')
  expect(strip.match(/data-motion=/g)).toHaveLength(15)
  expect(html.indexOf('/avatars/A2.webp')).toBeGreaterThan(html.indexOf('Game winners'))
})
