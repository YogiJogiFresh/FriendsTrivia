import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { usePlayerRoom } from '../data/hooks'
import { useCountdown } from '../data/hooks/useCountdown'
import type { GameState } from '../data/types'
import { PlayPage } from './PlayPage'

vi.mock('../data/hooks', () => ({ usePlayerRoom: vi.fn() }))
vi.mock('../data/hooks/useCountdown', () => ({ useCountdown: vi.fn() }))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ roomCode: 'TEST' }),
  useLocation: () => ({ state: null }),
}))

let game: GameState
let room: ReturnType<typeof usePlayerRoom>

beforeEach(() => {
  const questionGif = { provider: 'url' as const, url: 'https://example.com/question.gif',
    previewUrl: 'https://example.com/question.gif', sourceUrl: 'https://example.com/question.gif', alt: 'Question' }
  game = {
    room: { code: 'TEST', phase: 'ACCEPTING_ANSWERS', joinUrl: '', locked: false, stateVersion: 1,
      deadline: '2026-01-01T12:00:30.000Z', finalRound: false, hasFinalQuestion: true, teams: [], specialVotedPlayerIds: [] },
    categories: [], players: [], leaderboard: [], currentClueId: 'clue', wageredPlayerIds: [], connection: 'connected',
    clues: [{ id: 'clue', categoryId: 'category', value: 200, used: false, type: 'music-free-text',
      prompt: 'Question text', timerSeconds: 30, questionGif,
      revealGif: { ...questionGif, url: 'https://example.com/reveal.gif', alt: 'Reveal' } }],
  }
  room = {
    game, loading: false, needsNickname: false, fatalError: null, nickname: 'Alex', playerId: 'alex',
    join: vi.fn(async () => {}), updateProfile: vi.fn(async () => {}),
    joining: false, joinError: null, reconnecting: false, reconnectError: null,
    retryReconnect: vi.fn(), recovery: null, requestRecovery: vi.fn(async () => {}),
    answerSubmitted: false, answerScopeKey: 'attempt', submitAnswer: vi.fn(async () => {}), sendReaction: vi.fn(async () => {}),
    submitWager: vi.fn(async () => {}), submitSpecialVote: vi.fn(async () => {}), submitting: false, submitError: null,
  }
  vi.mocked(usePlayerRoom).mockReturnValue(room)
  vi.mocked(useCountdown).mockReturnValue(15)
})

const render = () => renderToStaticMarkup(<PlayPage />)

it('offers the seated dog only after acceptance and through reveal', () => {
  game.players = [{ id: 'alex', nickname: 'Alex', avatarId: 'D5', score: 0, connected: true, teamName: null }]
  expect(render()).not.toContain('aria-label="React"')
  room.answerSubmitted = true
  for (const phase of ['ACCEPTING_ANSWERS', 'FINAL_QUESTION', 'ANSWERS_CLOSED', 'REVEAL'] as const) {
    game.room.phase = phase
    const html = render()
    expect(html.match(/src="\/avatars\/reactions\/D5.webp"/g)).toHaveLength(4)
    expect(html).toMatch(/Smiling.*Sad.*Mad.*Confused/)
  }
  game.connection = 'reconnecting'
  expect(render()).toMatch(/aria-label="React".*<button[^>]+disabled/)
  for (const phase of ['PAUSED', 'LEADERBOARD', 'FINAL_WAGER'] as const) {
    game.room.phase = phase
    expect(render()).not.toContain('aria-label="React"')
  }
})

it('shows the special stakes before answering or voting and retains ordinary ready copy', () => {
  game.room.phase = 'CLUE_READY'
  expect(render()).toContain('Get ready!')
  const clue = game.clues[0]!
  clue.special = 'double_points'
  expect(render()).toContain('400 points')
  clue.special = 'double_or_nothing'
  expect(render()).toContain('lose 200 points')
  clue.special = 'forced_player'
  const html = render()
  expect(html).toContain('Waiting for the host to start voting')
  expect(html).not.toMatch(/Question text|votes received|Submit answer|role="timer"/)
})

it('opts out of browser suggestions on the join form and nickname field', () => {
  room.needsNickname = true
  const html = render()
  expect(html).toMatch(/<form\b[^>]*autocomplete="off"/i)
  const nickname = html.match(/<input\b[^>]*placeholder="e\.g\. Jamie"[^>]*>/)?.[0]
  expect(nickname).toMatch(/autocomplete="off"/i)
  expect(nickname).toMatch(/maxlength="10"/i)
  expect(nickname).toMatch(/autocorrect="off"/i)
  expect(nickname).toMatch(/spellcheck="false"/i)
})

describe('joined lobby', () => {
  it('loops only the local dog until the game starts', () => {
    game.room.phase = 'LOBBY'
    game.room.locked = true
    game.players = ['other', 'alex'].map((id, i) => ({
      id, nickname: id, teamName: null, score: 0, connected: true, avatarId: i ? 'F1' : 'A1',
    }))
    const html = render()
    expect(html).toContain('/avatars/victory/F1.webp')
    expect(html).toContain('Edit profile')
    expect(html).not.toContain('/avatars/victory/A1.webp')
    expect(html).toContain('data-motion="wiggle"')
    expect(html).toContain('animation-iteration-count:infinite')
    expect(html).not.toMatch(/(Pause|Resume) wiggle/)
    game.connection = 'reconnecting'
    expect(render()).toMatch(/data-motion="wiggle"[^>]*animation-play-state:paused/)
    game.room.phase = 'BOARD'
    game.connection = 'connected'
    expect(render()).not.toContain('Edit profile')
    expect(render()).not.toContain('/avatars/victory/')
  })

  it('omits the dog for a legacy seat', () => {
    game.room.phase = 'LOBBY'
    game.players = [{ id: 'alex', nickname: 'Alex', teamName: null, score: 0, connected: true }]
    expect(render()).not.toContain('/avatars/victory/')
  })
})

describe('player clue presentation', () => {
  it('shows the saved avatar beside the player name without mounting the picker after joining', () => {
    game.players = [{ id: 'alex', nickname: 'Alex', teamName: null, score: 0, connected: true, avatarId: 'F1' }]
    const html = render()
    expect(html).toContain('/avatars/F1.webp')
    expect(html).not.toContain('Change avatar')
  })

  it.each(['ACCEPTING_ANSWERS', 'FINAL_QUESTION', 'ANSWERS_CLOSED'] as const)(
    'omits question images but preserves question text during %s', (phase) => {
      game.room.phase = phase
      const html = render()
      expect(html).toContain('Question text')
      expect(html).not.toContain('https://example.com/question.gif')
      expect(html).not.toContain('<img')
    },
  )

  it('keeps the submitted Link hint and countdown above the form', () => {
    game.clues[0]!.link = { mediaUrls: [], hintVisible: true }
    room.answerSubmitted = true
    const html = render()
    expect(html).toContain('Question text')
    expect(html).toContain('Submitted')
    expect(html).not.toContain('Submit answer')
    expect(html).not.toContain('question.gif')
    expect(html.indexOf('role="timer"')).toBeGreaterThan(-1)
    expect(html.indexOf('role="timer"')).toBeLessThan(html.indexOf('<main'))
  })

  it('retains the reveal image without the question countdown or tint', () => {
    game.room.phase = 'REVEAL'
    const html = render()
    expect(html).toContain('<img')
    expect(html).toContain('https://example.com/reveal.gif')
    expect(html).not.toContain('question.gif')
    expect(html).not.toContain('role="timer"')
    expect(html).not.toContain('--countdown-tint:')
  })

  it('shows the timer but no answer action or question GIF to Forced Player observers', () => {
    game.clues[0]!.special = 'forced_player'
    game.room.forcedPlayerId = 'someone-else'
    const html = render()
    expect(html).toContain('role="timer"')
    expect(html).toContain('Question text')
    expect(html).not.toContain('Submit answer')
    expect(html).not.toContain('question.gif')
  })

  it('scales tint with elapsed time and clamps it at the deadline bounds', () => {
    function tintAt(seconds: number) {
      vi.mocked(useCountdown).mockReturnValue(seconds)
      return Number(render().match(/--countdown-tint:([\d.]+)%/)?.[1])
    }
    const expired = tintAt(0)
    expect(expired).toBeGreaterThan(0)
    expect(tintAt(15)).toBeCloseTo(expired / 2)
    expect(tintAt(-5)).toBe(expired)
    expect(tintAt(30)).toBe(0)
    expect(tintAt(40)).toBe(0)
  })

  it('neutralizes timing on reconnect and removes it on pause or closure', () => {
    game.connection = 'reconnecting'
    let html = render()
    expect(html).toContain('Syncing timer...')
    expect(html).not.toContain('role="timer"')
    expect(html).not.toContain('--countdown-tint:')
    game.connection = 'connected'
    game.room.phase = 'PAUSED'
    game.room.deadline = undefined
    game.room.pausedSeconds = 12
    html = render()
    expect(html).not.toContain('role="timer"')
    expect(html).not.toContain('--countdown-tint:')
    expect(useCountdown).toHaveBeenLastCalledWith(undefined, 12)
    game.room.phase = 'ANSWERS_CLOSED'
    html = render()
    expect(html).not.toContain('role="timer"')
    expect(html).not.toContain('--countdown-tint:')
    expect(useCountdown).toHaveBeenLastCalledWith(undefined, 0)
  })
})
