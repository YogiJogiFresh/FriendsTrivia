import { useEffect, useState } from 'react'
import type { ServerEventPayload } from '@friends-trivia/shared'
import { reactionLifetimeMs } from '@friends-trivia/shared/avatars'
import type { GameState } from '../types'
import { emitWithAck, getSocket } from '../../lib/socketClient'
import {
  categoriesFromBoard,
  applyAnswerProgress,
  cluesFromSnapshot,
  leaderboardFromPlayers,
  priceResultsFromSnapshot,
  playersFromSnapshot,
  roomFromSnapshot,
  scoreDeltasFromSnapshot,
} from '../../lib/snapshot'
import type { RawSnapshot, RawAnswerProgress } from '../../lib/snapshot'
import { answerBreakdownFromSnapshot } from '../../lib/answerBreakdown'
import { useConnectionStatus } from './useConnectionStatus'
import { diagnosticsEnabled, traceEvent } from '../../lib/diagnostics'

export interface RoomWatchResult {
  game: GameState | null
  loading: boolean
  error: string | null
}

type RoomReaction = ServerEventPayload<'room:reaction'>

// The display mounts this listener only for the connected, current attempt.
export function useRoomReactions(code: string, generation: string, clueId: string, attempt: number) {
  const [active, setActive] = useState<Array<RoomReaction & { lane: number }>>([])
  useEffect(() => {
    const socket = getSocket()
    const timers = new Map<string, ReturnType<typeof setTimeout>>()
    let nextLane = 0
    function receive(event: RoomReaction) {
      if (!socket.connected || event.code !== code || event.roomGeneration !== generation ||
        event.clueId !== clueId || event.attempt !== attempt || timers.has(event.id) || timers.size >= 8) return
      const lane = nextLane++ % 8
      timers.set(event.id, setTimeout(() => {
        timers.delete(event.id)
        setActive(previous => previous.filter(item => item.id !== event.id))
      }, reactionLifetimeMs))
      setActive(previous => [...previous, { ...event, lane }])
    }
    socket.on('room:reaction', receive)
    return () => {
      socket.off('room:reaction', receive)
      for (const timer of timers.values()) clearTimeout(timer)
    }
  }, [code, generation, clueId, attempt])
  return active
}

/**
 * Read-only public view of a room, used by the shared display. Joins the
 * `room:watch` broadcast group and applies every `room:snapshot` push; the
 * socket connection is shared app-wide, so this re-subscribes automatically
 * after a reconnect (Socket.IO drops room membership on disconnect).
 */
export function useRoomWatch(roomCode: string): RoomWatchResult {
  const [snapshot, setSnapshot] = useState<RawSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const connection = useConnectionStatus()

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    setSnapshot(null)

    const socket = getSocket()
    let latestProgress: RawAnswerProgress | null = null
    let watchGeneration = 0

    function watch() {
      const request = ++watchGeneration
      latestProgress = null
      setLoading(true)
      setSnapshot(null)
      emitWithAck<RawSnapshot>('room:watch', { code: roomCode })
        .then((next) => {
          if (!cancelled && request === watchGeneration) {
            handleSnapshot(next)
            setLoading(false)
          }
        })
        .catch((err: Error) => {
          if (!cancelled && request === watchGeneration) {
            setError(err.message)
            setLoading(false)
          }
        })
    }

    function handleSnapshot(next: RawSnapshot) {
      traceEvent('snapshot:received', { phase: next.phase, roomGeneration: next.roomGeneration,
        stateVersion: next.stateVersion, snapshotSequence: next.snapshotSequence, clueId: next.activeClue?.id })
      if (!cancelled && next.code === roomCode) setSnapshot(current =>
        current?.roomGeneration === next.roomGeneration &&
        (current?.snapshotSequence ?? 0) > (next.snapshotSequence ?? 0) ? current :
          latestProgress ? applyAnswerProgress(next, latestProgress) : next)
    }

    function handleProgress(next: RawAnswerProgress) {
      if (!cancelled && next.code === roomCode) {
        if ((next.snapshotSequence ?? 0) > (latestProgress?.snapshotSequence ?? 0)) latestProgress = next
        setSnapshot(current => applyAnswerProgress(current, next))
      }
    }

    watch()
    socket.on('room:snapshot', handleSnapshot)
    socket.on('room:answer-progress', handleProgress)
    socket.on('connect', watch)

    return () => {
      cancelled = true
      socket.off('room:snapshot', handleSnapshot)
      socket.off('room:answer-progress', handleProgress)
      socket.off('connect', watch)
    }
  }, [roomCode])

  useEffect(() => {
    if (!snapshot || !diagnosticsEnabled()) return
    const frame = requestAnimationFrame(() => traceEvent('snapshot:rendered', {
      phase: snapshot.phase, stateVersion: snapshot.stateVersion, snapshotSequence: snapshot.snapshotSequence,
      roomGeneration: snapshot.roomGeneration, clueId: snapshot.activeClue?.id,
      remainingSeconds: snapshot.phase === 'ANSWERS_CLOSED' ? 0 : snapshot.pausedSeconds ??
        (snapshot.deadline ? Math.max(0, Math.ceil((Date.parse(snapshot.deadline) - Date.now()) / 1000)) : undefined),
    }))
    return () => cancelAnimationFrame(frame)
  }, [snapshot])

  if (!snapshot) return { game: null, loading, error }

  const game: GameState = {
    room: roomFromSnapshot(snapshot),
    categories: categoriesFromBoard(snapshot.board),
    clues: cluesFromSnapshot(snapshot),
    players: playersFromSnapshot(snapshot),
    leaderboard: leaderboardFromPlayers(snapshot.players, scoreDeltasFromSnapshot(snapshot)),
    currentClueId: snapshot.activeClue?.id ?? null,
    wageredPlayerIds: snapshot.wageredPlayerIds ?? [],
    priceResults: priceResultsFromSnapshot(snapshot),
    answerBreakdown: answerBreakdownFromSnapshot(snapshot),
    connection,
  }

  return { game, loading, error }
}
