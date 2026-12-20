import { useState } from 'react'
import { reactionPhase } from '@friends-trivia/shared/avatars'
import { ReactionTray } from '../components/avatars/Reactions'
import { Avatar } from '../components/avatars/Avatar'
import { VictoryDog } from '../components/avatars/VictoryDog'
import { AvatarPicker } from '../components/avatars/AvatarPicker'
import type { CSSProperties, FormEvent } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { usePlayerRoom } from '../data/hooks'
import { useCountdown } from '../data/hooks/useCountdown'
import { SPECIAL_DETAILS, type Player } from '../data/types'
import { SpecialIntro } from '../components/answers/SpecialIntro'
import {
  AnswerPanel,
  Badge,
  Button,
  ConnectionStatusPill,
  GameTimer,
  Leaderboard,
  Podium,
  ReconnectBanner,
  RosterList,
  TextField,
} from '../components'
import type { AnswerSubmission } from '../components'
import styles from './PlayPage.module.css'
import { RoundResults } from '../components/leaderboard/RoundResults'

function NicknameField({ value, onChange, disabled, error }: {
  value: string
  onChange: (name: string) => void
  disabled: boolean
  error?: string
}) {
  return (
    <TextField label="Nickname" value={value} onChange={event => onChange(event.target.value)}
      placeholder="e.g. Jamie" maxLength={10} hint="Up to 10 characters" disabled={disabled} autoFocus
      autoComplete="off" autoCorrect="off" spellCheck={false} error={error} />
  )
}

function LobbyProfile({ seat, connected, updateProfile }: {
  seat: Player
  connected: boolean
  updateProfile: ReturnType<typeof usePlayerRoom>['updateProfile']
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()

  if (draft === null) return (
    <Button variant="secondary" disabled={!connected} onClick={() => {
      setError(undefined)
      setDraft(seat.nickname)
    }}>Edit profile</Button>
  )

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving || !connected || !draft?.trim()) return
    const avatarId = new FormData(event.currentTarget).get('avatarId')
    setSaving(true)
    setError(undefined)
    try {
      await updateProfile(draft.trim(), typeof avatarId === 'string' ? avatarId : undefined)
      setDraft(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your profile.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className={styles.joinForm} aria-label="Edit profile" autoComplete="off" onSubmit={save}>
      <NicknameField value={draft} onChange={setDraft} disabled={saving} />
      <AvatarPicker disabled={saving} initialAvatarId={seat.avatarId ?? null} />
      {error && <p role="alert" className={styles.teamError}>{error}</p>}
      <div className={styles.profileActions}>
        <Button variant="secondary" disabled={saving} onClick={() => setDraft(null)}>Cancel</Button>
        <Button type="submit" disabled={saving || !connected || !draft.trim()}>{saving ? 'Saving…' : 'Save'}</Button>
      </div>
    </form>
  )
}

/**
 * Player phone controller shell. Designed for one-thumb use: the primary
 * action is always reachable near the bottom of the screen, touch targets
 * meet the 44px minimum, and there is no horizontal scrolling at any width.
 * State comes from the real server via `usePlayerRoom`, which transparently
 * reconnects into a stored seat (see `lib/roomStorage.ts`) or collects a
 * fresh nickname with `player:join`.
 */
export function PlayPage() {
  const { roomCode = '----' } = useParams<{ roomCode: string }>()
  const location = useLocation()
  const initialNickname = (location.state as { nickname?: string } | null)?.nickname ?? ''

  const live = usePlayerRoom(roomCode)
  const {
    game,
    loading,
    needsNickname,
    fatalError,
    join,
    joining,
    joinError,
    reconnecting,
    reconnectError,
    retryReconnect,
    recovery,
    requestRecovery,
  } = live

  const [nicknameDraft, setNicknameDraft] = useState(initialNickname)
  const [teamDraft, setTeamDraft] = useState('')
  const [teamError, setTeamError] = useState<string | null>(null)

  if (fatalError) {
    return (
      <div className={styles.shell}>
        <div className={styles.centeredState}>
          <h1>Removed from room</h1>
          <p role="alert">{fatalError}</p>
        </div>
      </div>
    )
  }

  if (loading || (reconnecting && !game)) {
    return (
      <div className={styles.shell}>
        <div className={styles.centeredState}>
          <p>{reconnecting ? 'Reconnecting to your seat...' : `Loading room ${roomCode}…`}</p>
          {reconnectError ? <p role="status">{reconnectError}</p> : null}
          {reconnectError ? <Button onClick={retryReconnect}>Retry reconnect</Button> : null}
        </div>
      </div>
    )
  }

  if (needsNickname || !game) {
    const matchingSeat = game?.players.find((player) =>
      player.nickname.trim().toLocaleLowerCase() === nicknameDraft.trim().toLocaleLowerCase())
    const waiting = recovery?.status === 'pending' || recovery?.status === 'requesting'
    function handleJoin(event: FormEvent<HTMLFormElement>) {
      event.preventDefault()
      if (matchingSeat || waiting || joining || nicknameDraft.trim().length === 0) return
      if (game?.room.teams.length && !teamDraft) {
        setTeamError('Choose your team before joining.')
        return
      }
      const avatarId = new FormData(event.currentTarget).get('avatarId')
      if (typeof avatarId === 'string') void join(nicknameDraft.trim(), teamDraft || undefined, avatarId)
    }

    return (
      <div className={styles.shell}>
        <div className={styles.main}>
          <form className={styles.joinForm} onSubmit={handleJoin} autoComplete="off" noValidate>
            <h1>Join room {roomCode}</h1>
            <NicknameField value={nicknameDraft} onChange={setNicknameDraft}
              disabled={waiting || joining} error={joinError ?? undefined} />
            <div hidden={Boolean(matchingSeat) || waiting}>
              <AvatarPicker key={`${roomCode}:${game?.room.generation}`} disabled={joining || waiting || Boolean(matchingSeat)} />
            </div>
            {game?.room.teams.length && !matchingSeat ? (
              <label className={styles.teamSelectField}>
                <select
                  className={styles.teamSelect}
                  aria-label="Choose your team"
                  disabled={joining}
                  value={teamDraft}
                  onChange={(event) => {
                    setTeamDraft(event.target.value)
                    setTeamError(null)
                  }}
                  required
                >
                  <option value="">Choose your team</option>
                  {game.room.teams.map((team) => (
                    <option key={team} value={team}>
                      {team}
                    </option>
                  ))}
                </select>
                {teamError ? (
                  <span className={styles.teamError} role="alert">
                    {teamError}
                  </span>
                ) : null}
              </label>
            ) : null}
            {matchingSeat ? (
              <>
                <p role="status">
                  {matchingSeat.connected ? 'That player is already connected. Use a different nickname to join.' :
                    'This nickname has a disconnected seat. Host approval restores its avatar, team, score, and answers.'}
                </p>
                {recovery ? <p role="status">{
                  recovery.status === 'pending' ? 'Waiting for the host to approve your return. This request expires in two minutes.' :
                  recovery.status === 'requesting' ? 'Requesting host approval...' :
                  recovery.status === 'declined' ? 'The host declined your request.' :
                  recovery.status === 'expired' ? 'Your request expired. You can request approval again.' :
                  recovery.status === 'disconnected' ? 'Connection lost. Request approval again after reconnecting.' :
                  recovery.status === 'unavailable' ? 'This seat is no longer available for recovery.' : 'Your request could not be completed.'
                }</p> : null}
                <Button type="button" variant="primary" size="lg" fullWidth
                  disabled={waiting || matchingSeat.connected || reconnecting}
                  onClick={() => void requestRecovery(nicknameDraft)}>
                  {waiting ? 'Waiting for host...' : 'Request my seat back'}
                </Button>
              </>
            ) : <Button
              type="submit"
              variant="primary"
              size="lg"
              fullWidth
              disabled={joining}
            >
              {joining ? 'Joining…' : 'Join'}
            </Button>}
          </form>
        </div>
      </div>
    )
  }

  return <PlayerView game={game} playerId={live.playerId} live={live} />
}

export function PlayerView({ game, playerId, live }: {
  game: NonNullable<ReturnType<typeof usePlayerRoom>['game']>
  playerId: string | null
  live?: ReturnType<typeof usePlayerRoom>
}) {
  const [wagerDraft, setWagerDraft] = useState('0')
  const [wagerError, setWagerError] = useState<string | null>(null)
  const currentClue = game.clues.find(clue => clue.id === game.currentClueId)
  const secondsRemaining = useCountdown(
    game.room.phase === 'ANSWERS_CLOSED' ? undefined : game.room.deadline,
    game.room.phase === 'ANSWERS_CLOSED' ? 0 : game.room.pausedSeconds ?? currentClue?.timerSeconds ?? 0,
  )
  const seat = game.players.find(player => player.id === playerId)
  const nickname = live ? live.nickname : seat?.nickname
  const answerSubmitted = live ? live.answerSubmitted : Boolean(seat?.hasAnsweredCurrentClue)
  const { answerScopeKey, reconnectError, retryReconnect, submitError, submitting } = live ?? {}
  const ownScore = seat?.score ?? 0
  const maxWager = Math.max(0, ownScore)
  const wagerLocked = Boolean(playerId && game.wageredPlayerIds.includes(playerId))
  const specialVoteLocked = Boolean(playerId && game.room.specialVotedPlayerIds.includes(playerId))
  const answering = game.room.phase === 'ACCEPTING_ANSWERS' || game.room.phase === 'FINAL_QUESTION'
  const canAnswerClue = currentClue?.special !== 'forced_player' || game.room.forcedPlayerId === playerId
  const actionView = answering || game.room.phase === 'FINAL_WAGER'
  const forcedPlayer = game.players.find(({ id }) => id === game.room.forcedPlayerId)
  const connection = game.connection
  const isPaused = game.room.phase === 'PAUSED'
  const showCountdown = answering && currentClue
  const countdownActive = showCountdown && connection === 'connected'
  const timeRatio = Math.min(Math.max(secondsRemaining, 0) / Math.max(currentClue?.timerSeconds ?? 0, 1), 1)
  const countdownStyle = countdownActive ? {
    '--countdown-tint': `${(1 - timeRatio) * 12}%`,
    '--countdown-color': timeRatio <= 0.2 ? 'var(--color-danger)' : 'var(--color-warning)',
  } as CSSProperties : undefined

  async function handleAnswerSubmit(submission: AnswerSubmission) {
    return live?.submitAnswer(submission.answer, submission.eventTimeMs)
  }

  async function handleWagerSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!live) return
    const amount = Number(wagerDraft)
    if (!Number.isSafeInteger(amount) || amount < 0 || amount > maxWager) {
      setWagerError(`Enter a whole number from 0 to ${maxWager}.`)
      return
    }
    setWagerError(null)
    try {
      await live.submitWager(amount)
    } catch (error) {
      setWagerError(error instanceof Error ? error.message : 'Could not submit your wager.')
    }
  }

  const answerPreamble = currentClue ? <>
    {currentClue.special ? (
      <div className={styles.specialBanner}>
        <Badge tone="warning">{SPECIAL_DETAILS[currentClue.special].name}</Badge>
        <span>{SPECIAL_DETAILS[currentClue.special].description}</span>
      </div>
    ) : null}
    <p className={styles.clueValue}>
      {game.room.finalRound ? 'Final Question' : `$${currentClue.value}`}
    </p>
  </> : null

  return (
    <div className={[styles.shell, actionView ? styles.actionShell : '', countdownActive ? styles.timedShell : ''].join(' ')}
      style={countdownStyle}>
      <header className={styles.topBar}>
        <span className={styles.topBarLeft}>
          <span className={styles.roomCode}>{game.room.code}</span>
          <span className={styles.nickname}>
            <Avatar id={seat?.avatarId} paused={isPaused || connection !== 'connected'} /> Playing as {nickname}
            {seat?.teamName ? ` · ${seat.teamName}` : ''}
          </span>
        </span>
        <ConnectionStatusPill status={connection} />
      </header>

      {showCountdown ? (
        <div className={styles.countdown}>
          {connection === 'connected' ? (
            <GameTimer variant="line" secondsRemaining={secondsRemaining} totalSeconds={currentClue.timerSeconds} />
          ) : <p role="status">Syncing timer...</p>}
        </div>
      ) : null}

      {connection !== 'connected' ? <ReconnectBanner status={connection} /> : null}
      {reconnectError ? <div className={styles.centeredState}>
        <p role="status">{reconnectError}</p>
        <Button onClick={retryReconnect}>Retry reconnect</Button>
      </div> : null}

      {isPaused ? (
        <div className={styles.pausedOverlay} role="alert">
          <p>The host has paused the game. Hang tight!</p>
        </div>
      ) : null}

      <main className={styles.main}>
        {game.room.phase === 'LOBBY' ? (
          <div className={styles.centeredState}>
            <VictoryDog id={seat?.avatarId} motion="wiggle" size="min(160px, 24svh)" loop
              paused={connection !== 'connected'} />
            <h1>You&apos;re in!</h1>
            <p>Waiting for the host to start the game…</p>
            {seat && (live ? <LobbyProfile key={`${game.room.code}:${game.room.generation}:${seat.id}`}
              seat={seat} connected={connection === 'connected' && seat.connected} updateProfile={live.updateProfile} />
              : <Button variant="secondary" disabled>Edit profile</Button>)}
            <RosterList players={game.players} />
          </div>
        ) : null}

        {game.room.phase === 'BOARD' ? (
          <div className={styles.centeredState}>
            <h1>Board is open</h1>
            <p>Watch the shared screen — the host is picking the next clue.</p>
          </div>
        ) : null}

        {game.room.phase === 'CLUE_READY' ? (
          <div className={styles.centeredState}>
            {currentClue?.special ? <SpecialIntro clue={currentClue} /> : <>
              <h1>Get ready!</h1>
              <p>The next clue is about to start on the shared screen.</p>
            </>}
          </div>
        ) : null}

        {game.room.phase === 'FINAL_WAGER' ? (
          <div className={styles.centeredState}>
            <h1>Final Question</h1>
            {wagerLocked ? (
              <>
                <p className={styles.correct}>Wager locked!</p>
                <p>Waiting for the other players and host.</p>
              </>
            ) : (
              <form className={styles.wagerForm} onSubmit={handleWagerSubmit}>
                <div className={styles.wagerFields}>
                <p>You have {ownScore.toLocaleString()} points. How much will you wager?</p>
                <TextField
                  label={`Wager (0–${maxWager.toLocaleString()})`}
                  type="number"
                  min={0}
                  max={maxWager}
                  step={1}
                  value={wagerDraft}
                  disabled={!live}
                  onChange={(event) => setWagerDraft(event.target.value)}
                  error={wagerError ?? undefined}
                />
                </div>
                <div className={styles.wagerActions}>
                <Button type="submit" variant="primary" size="lg" fullWidth disabled={!live || submitting || connection !== 'connected'}>
                  Lock wager
                </Button>
                </div>
              </form>
            )}
          </div>
        ) : null}

        {game.room.phase === 'SPECIAL_VOTE' ? (
          <div className={styles.centeredState}>
            <div className={styles.specialBanner}>
              <Badge tone="warning">Forced Player</Badge>
              <span>Choose one other player to answer this clue.</span>
            </div>
            {specialVoteLocked ? (
              <p className={styles.correct}>Vote locked. Waiting for the other players.</p>
            ) : game.players.length === 1 ? (
              <p>You are the only remaining player. The host will start the question for you.</p>
            ) : (
              <div className={styles.voteGrid}>
                {game.players
                  .filter(({ id }) => id !== playerId)
                  .map((player) => (
                    <Button
                      key={player.id}
                      variant="secondary"
                      size="lg"
                      disabled={!live || submitting || connection !== 'connected'}
                      onClick={() => void live?.submitSpecialVote(player.id).catch(() => undefined)}
                    >
                      {player.nickname}
                    </Button>
                  ))}
              </div>
            )}
            {submitError ? <p role="alert">{submitError}</p> : null}
            <p>
              {game.room.specialVotedPlayerIds.length}/{game.players.length} votes received
            </p>
          </div>
        ) : null}

        {(game.room.phase === 'ACCEPTING_ANSWERS' || game.room.phase === 'FINAL_QUESTION') && currentClue ? (
          canAnswerClue ? (
            <AnswerPanel
              key={answerScopeKey}
              clue={currentClue}
              disabled={!live || connection !== 'connected' || isPaused || answerSubmitted || submitting}
              submitted={answerSubmitted}
              onSubmit={handleAnswerSubmit}
            >
              {answerPreamble}
            </AnswerPanel>
            ) : (
              <div className={[styles.centeredState, styles.observerContent].join(' ')}>
                {answerPreamble}
                <h1>{forcedPlayer?.nickname ?? 'The selected player'} is answering</h1>
                {currentClue.questionGif ? <p>{currentClue.prompt}</p> : null}
                <p>If they miss, everyone else receives ${currentClue.value}.</p>
              </div>
            )
        ) : null}

        {game.room.phase === 'ANSWERS_CLOSED' ? (
          <div className={styles.centeredState}>
            <h1>Answers locked</h1>
            {currentClue?.questionGif || currentClue?.link ? <>
              <p>{currentClue.prompt}</p>
            </> : null}
            {currentClue?.special ? (
              <div className={styles.specialBanner}>
                <Badge tone="warning">{SPECIAL_DETAILS[currentClue.special].name}</Badge>
                <span>{SPECIAL_DETAILS[currentClue.special].description}</span>
              </div>
            ) : null}
            <p>Look at the shared screen for the reveal.</p>
          </div>
        ) : null}

        {game.room.phase === 'REVEAL' ? (
          <div className={styles.centeredState}>
            <h1>Answer revealed</h1>
            {currentClue?.special ? (
              <div className={styles.specialBanner}>
                <Badge tone="warning">{SPECIAL_DETAILS[currentClue.special].name}</Badge>
                <span>{SPECIAL_DETAILS[currentClue.special].description}</span>
              </div>
            ) : null}
            {currentClue?.revealedAnswer ? <p className={styles.revealedAnswer}>{currentClue.revealedAnswer}</p> : null}
            {currentClue?.revealNotes ? <p className={styles.revealNotes}>{currentClue.revealNotes}</p> : null}
            {currentClue?.revealGif ? (
              <img className={styles.revealGif} src={currentClue.revealGif.url} alt={currentClue.revealGif.alt} />
            ) : null}
            {game.ownResult ? (
              <p className={game.ownResult.correct ? styles.correct : styles.incorrect}>
                {game.ownResult.awardedBecauseForcedPlayerMissed
                  ? 'The forced player missed!'
                  : game.ownResult.correct
                    ? 'Correct!'
                    : 'Not quite.'}{' '}
                {game.ownResult.pointsAwarded !== 0
                  ? `${game.ownResult.pointsAwarded > 0 ? '+' : ''}${game.ownResult.pointsAwarded} points`
                  : null}
              </p>
            ) : (
              <p>Check the shared screen, then get ready for the next clue.</p>
            )}
          </div>
        ) : null}

        {game.room.phase === 'LEADERBOARD' ? (
          <>
            <h1>Round results</h1>
            <RoundResults entries={game.leaderboard} breakdown={game.answerBreakdown} />
          </>
        ) : null}

        {game.room.phase === 'FINISHED' ? (
          <>
            <h1>Final results</h1>
            <Podium entries={game.leaderboard} />
            <Leaderboard entries={game.leaderboard} />
          </>
        ) : null}
      </main>
      {seat && answerSubmitted && currentClue && canAnswerClue && reactionPhase(game.room.phase) ?
        <ReactionTray key={answerScopeKey} avatarId={seat.avatarId}
          send={connection === 'connected' && !live?.reconnecting ? live?.sendReaction : undefined} /> : null}
    </div>
  )
}
