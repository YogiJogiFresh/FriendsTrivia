export type GamePhase =
  | 'LOBBY'
  | 'BOARD'
  | 'CLUE_READY'
  | 'SPECIAL_VOTE'
  | 'ACCEPTING_ANSWERS'
  | 'ANSWERS_CLOSED'
  | 'REVEAL'
  | 'LEADERBOARD'
  | 'FINAL_WAGER'
  | 'FINAL_QUESTION'
  | 'FINISHED'
  | 'PAUSED'

export type SpecialType =
  | 'double_points'
  | 'double_or_nothing'
  | 'speed_round'
  | 'forced_player'

export interface GameSettings {
  timerSeconds: number
  speedBonusMax: number
  priceRankPercentages: number[]
  uniqueNicknames: boolean
  teams?: string[]
  specials?: SpecialType[]
}

export interface RoomState {
  attempt?: number | undefined
  window?: number | undefined
  wagerGeneration?: number | undefined
  phase: GamePhase
  previousPhase?: GamePhase | undefined
  activeClueId?: string | undefined
  usedClueIds: string[]
  deadline?: string | undefined
  startedAt?: string | undefined
  answerWindowOpenedAtMs?: number | undefined
  remainingMs?: number | undefined
  linkHintDeadline?: string | undefined
  linkHintRemainingMs?: number | undefined
  revealedAt?: string | undefined
  finalRound?: boolean | undefined
  specialAssignments?: Record<string, SpecialType> | undefined
  specialVotes?: Record<string, string> | undefined
  forcedPlayerId?: string | undefined
}

export interface RoomRecord {
  ref: import('../domain.js').RoomRef
  revision: string
  id: string
  code: string
  packId: string
  hostTokenHash: string
  status: 'lobby' | 'active' | 'paused' | 'finished' | 'abandoned'
  settings: GameSettings
  state: RoomState
  stateVersion: number
  joiningLocked: boolean
  createdAt: string
  updatedAt: string
  completedAt: string | null
}

export interface PlayerRecord {
  id: string
  roomId: string
  nickname: string
  avatarId?: string | undefined
  teamName: string | null
  reconnectTokenHash: string
  connected: boolean
  kicked: boolean
  joinedAt: string
  lastSeenAt: string
}

export interface PlayerScore {
  playerId: string
  nickname: string
  avatarId?: string | undefined
  teamName: string | null
  score: number
  connected: boolean
}
