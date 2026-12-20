import { avatars } from '@friends-trivia/shared/avatars'
import { resolvePriceStep, validPriceBounds } from '@friends-trivia/shared/price-slider'
import type { GamePhase, GameState, SpecialType } from '../data/types'
import type { ServerClueDetail, ServerPackDetail } from './apiClient'
import { answerBreakdownFromSnapshot } from './answerBreakdown'
import { validLinkConfig } from './linkClues'
import {
  categoriesFromBoard, cluesFromSnapshot, leaderboardFromPlayers, ownResultFromSnapshot,
  playersFromSnapshot, priceResultsFromSnapshot, roomFromSnapshot, scoreDeltasFromSnapshot,
  type RawActiveClue, type RawResult, type RawSnapshot,
} from './snapshot'

const names = [
  'Jamie', 'Alex', 'Morgan', 'Riley', 'Charlie', 'Sam', 'Jordan', 'Casey', 'Taylor', 'Dakota',
  'Avery', 'Drew', 'Robin', 'Jules', 'Blake', 'Quinn', 'Sky', 'Emerson', 'Frankie', 'Marley',
  'Jo', 'Parker', 'Rowan', 'Harper', 'Sidney', 'Kai', 'Reese', 'Cameron', 'Devon', 'Sasha',
]
const dogs = Object.keys(avatars)

export const stages = [
  ['Lobby', 'LOBBY', 'none'], ['Board', 'BOARD', 'board'],
  ['Special introduction', 'CLUE_READY', 'special'], ['Forced Player vote', 'SPECIAL_VOTE', 'special'],
  ['Question', 'ACCEPTING_ANSWERS', 'ordinary'], ['Answers closed', 'ANSWERS_CLOSED', 'ordinary'],
  ['Reveal', 'REVEAL', 'ordinary'], ['Leaderboard', 'LEADERBOARD', 'ordinary'],
  ['Final wagers', 'FINAL_WAGER', 'final'], ['Final question', 'FINAL_QUESTION', 'final'],
  ['Final answers closed', 'ANSWERS_CLOSED', 'final'], ['Final reveal', 'REVEAL', 'final'],
  ['Final leaderboard', 'LEADERBOARD', 'final'], ['Paused', 'PAUSED', 'none'], ['Podium', 'FINISHED', 'none'],
] as const satisfies readonly (readonly [string, GamePhase, string])[]

export function clueIssue({ config, type, prompt }: ServerClueDetail) {
  if (!prompt.trim()) return 'Missing prompt'
  if (type === 'price_slider') {
    const { min, max, correctPrice } = config
    if (min == null || max == null || !validPriceBounds(min, max)) return 'Invalid price range'
    if (correctPrice == null || !(correctPrice >= min && correctPrice <= max)) return 'Missing or invalid price'
  } else {
    if (!config.correctAnswer?.trim()) return 'Missing answer'
    if (type === 'music_multiple_choice') {
      const choices = config.choices ?? []
      if (choices.length < 2 || choices.some(choice => !choice.trim())) return 'Incomplete choices'
      if (!choices.some(choice => choice.trim().toLowerCase() === config.correctAnswer?.trim().toLowerCase()))
        return 'Answer not in choices'
    }
  }
  if (!validLinkConfig(config.link)) return 'Incomplete Link settings'
}

function previewBoard(pack: ServerPackDetail) {
  return pack.categories.flatMap(category => category.clues.filter(clue => !clue.finalQuestion).map(clue => ({
    categoryId: category.id, categoryTitle: category.title || 'Untitled category', categoryPosition: category.position,
    clueId: clue.id, boardValue: clue.boardValue, cluePosition: clue.position, clueType: clue.type,
  })))
}

function sampleResults(snapshot: RawSnapshot, clue: RawActiveClue): RawResult[] {
  const eligible = snapshot.forcedPlayerId ? snapshot.players.slice(0, 1) : snapshot.players
  return eligible.map(({ playerId }, index) => {
    const missing = index % 5 === 4
    const alternative = clue.choices?.filter(label => label.trim().toLowerCase() !== String(clue.answer).trim().toLowerCase())
    const guess = clue.price ? clue.price.min + Math.floor((clue.price.max - clue.price.min) /
      clue.price.step * ((index * 7) % 17) / 17) * clue.price.step
      : alternative?.length ? alternative[index % alternative.length] : 'Not sure'
    const answer = missing ? null : index % 3 === 0 ? clue.answer : guess
    const correct = answer === clue.answer
    const doubled = clue.special === 'double_points' || clue.special === 'double_or_nothing'
    const pointsAwarded = snapshot.finalRound ? (correct ? 100 : -100)
      : correct ? clue.boardValue * (doubled ? 2 : 1)
        : clue.special === 'double_or_nothing' ? -clue.boardValue : 0
    return { playerId, answer: JSON.stringify(answer), correct: Number(correct), rank: correct ? 1 : null,
      pointsAwarded, evaluation: null }
  })
}

export function previewGame(pack: ServerPackDetail, phase: GamePhase, count: number, seat: number,
  clue?: ServerClueDetail, special?: SpecialType, showHint = false): GameState {
  const players = names.slice(0, count).map((nickname, i) => ({
    playerId: String(i), nickname, avatarId: dogs[i], connected: true, teamName: null,
    score: phase === 'LOBBY' ? 0 : 300 + ((i * 7 + 3) % 19) * 100,
  }))
  const partial = players.filter((_, i) => i % 2 === 1).map(player => player.playerId)
  const snapshot: RawSnapshot = {
    code: 'DEMO', joinUrl: 'Preview only', phase, stateVersion: 1, joiningLocked: false, players,
    board: previewBoard(pack), usedClueIds: [], finalRound: clue?.finalQuestion,
    hasFinalQuestion: pack.categories.some(category => category.clues.some(entry => entry.finalQuestion)),
    specialVotedPlayerIds: phase === 'SPECIAL_VOTE' ? partial : [],
  }
  if (clue && phase !== 'FINAL_WAGER') {
    const { config, id, type, boardValue } = clue
    const hidden = phase === 'CLUE_READY' || phase === 'SPECIAL_VOTE'
    const revealed = phase === 'REVEAL' || phase === 'LEADERBOARD'
    const hint = !config.link?.hintDelaySeconds || showHint || revealed
    const timerSeconds = special === 'speed_round' ? Math.max(5, Math.ceil(clue.timerSeconds / 2)) : clue.timerSeconds
    const active: RawActiveClue = {
      id, type, boardValue, special, timerSeconds,
      categoryId: snapshot.board.find(row => row.clueId === id)?.categoryId ?? 'final',
      prompt: hidden ? '' : hint ? clue.prompt :
        'Listen to the four songs. Both the song titles and artist names can help you find the connection. A hint will appear later.',
      link: config.link ? { mediaUrls: [], hintVisible: hint } : undefined,
      choices: hidden ? undefined : config.choices,
      questionGif: !hidden && hint && !revealed ? config.questionGif : undefined,
      revealGif: phase === 'REVEAL' ? config.revealGif : undefined,
      revealNotes: revealed ? (config.link?.revealNotes ?? config.revealNotes)?.trim() : undefined,
      answer: revealed ? type === 'price_slider' ? config.correctPrice :
        config.choices?.find(choice => choice.trim().toLowerCase() === config.correctAnswer?.trim().toLowerCase())
          ?? config.correctAnswer : undefined,
    }
    if (!hidden && type === 'price_slider' && config.min != null && config.max != null) {
      active.price = { min: config.min, max: config.max, step: resolvePriceStep(config.min, config.max, config.step),
        prefix: config.prefix ?? '$', allowOverbid: config.allowOverbid !== false }
    }
    snapshot.activeClue = active
    if (!hidden) {
      const forced = special === 'forced_player'
      if (forced) snapshot.forcedPlayerId = players[0]?.playerId
      if (revealed) {
        snapshot.results = sampleResults(snapshot, active)
        for (const result of snapshot.results) {
          const player = players.find(entry => entry.playerId === result.playerId)
          if (player) player.score += result.pointsAwarded
        }
      } else {
        snapshot.pausedSeconds = Math.ceil(timerSeconds / 2)
        snapshot.answeredPlayerIds = forced ? [] : partial
        snapshot.answerProgress = { answered: snapshot.answeredPlayerIds.length, total: forced ? 1 : players.length }
      }
    }
  }
  return {
    room: roomFromSnapshot(snapshot), players: playersFromSnapshot(snapshot), connection: 'connected',
    categories: categoriesFromBoard(snapshot.board), clues: cluesFromSnapshot(snapshot),
    currentClueId: snapshot.activeClue?.id ?? null, wageredPlayerIds: phase === 'FINAL_WAGER' ? partial : [],
    leaderboard: leaderboardFromPlayers(players, scoreDeltasFromSnapshot(snapshot)),
    priceResults: priceResultsFromSnapshot(snapshot), answerBreakdown: answerBreakdownFromSnapshot(snapshot),
    ownResult: ownResultFromSnapshot(snapshot, String(seat)),
  }
}
