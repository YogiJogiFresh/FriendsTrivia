import { afterEach, describe, expect, it, vi } from 'vitest'
import { openDatabase } from '../database.js'
import { PackRepository } from '../repositories/packs.js'
import { RoomRepository } from '../repositories/rooms.js'
import { GameEngine } from './engine.js'
import type { SpecialType } from './types.js'
const databases: ReturnType<typeof openDatabase>[] = []
afterEach(() => {
  databases.splice(0).forEach((database) => database.close())
})
async function createGame(specials: SpecialType[] = []) {
  const database = openDatabase(':memory:')
  databases.push(database)
  const packs = new PackRepository(database)
  const rooms = new RoomRepository(database)
  const engine = new GameEngine(database, rooms, 'http://192.168.1.10:3000')
  const pack = (await packs.create({ title: 'Party' })) as {
    id: string
  }
  database
    .prepare(`INSERT INTO media_assets
       (id, relative_path, original_name, mime_type, size_bytes)
       VALUES ('test-media', 'songs/test.mp3', 'test.mp3', 'audio/mpeg', 1)`)
    .run()
  const packInput = {
    title: 'Party',
    status: 'ready' as const,
    categories: [
      {
        title: 'Hits',
        clues: [
          {
            type: 'music_free_text',
            boardValue: 200,
            prompt: 'Name the song',
            timerSeconds: 30,
            mediaAssetId: 'test-media',
            revealMediaAssetId: 'test-media',
            config: {
              mediaPlayback: { delaySeconds: 2, playCount: 3 },
              revealMediaPlayback: { delaySeconds: 1, playCount: 1 },
              correctAnswer: 'Dancing Queen',
              questionGif: { provider: 'url', url: 'https://example.com/question.gif',
                previewUrl: 'https://example.com/question.gif', sourceUrl: 'https://example.com/question.gif', alt: 'Question picture' },
              acceptedAnswers: ['Dancing Queen'],
              revealGif: {
                provider: 'giphy',
                url: 'https://media.giphy.com/media/celebrate/giphy.gif',
                previewUrl: 'https://media.giphy.com/media/celebrate/100w.gif',
                alt: 'Celebration',
                sourceUrl: 'https://giphy.com/gifs/celebrate',
              },
            },
          },
          {
            type: 'price_slider',
            boardValue: 400,
            prompt: 'What did it cost?',
            timerSeconds: 30,
            config: { correctPrice: 100, min: 0, max: 200, step: 1 },
          },
        ],
      },
    ],
  }
  const savedPack = (await packs.replace(pack.id, packInput)) as {
    categories: Array<{
      clues: Array<{
        id: string
      }>
    }>
  }
  const created = (await rooms.create(pack.id, {
    timerSeconds: 30,
    speedBonusMax: 100,
    priceRankPercentages: [1, 0.5],
    uniqueNicknames: true,
    specials,
  }, 4))
  const playerOne = (await rooms.join(created.room, 'Alex'))
  const playerTwo = (await rooms.join(created.room, 'Sam'))
  return {
    database,
    packs,
    pack,
    packInput,
    rooms,
    engine,
    room: created.room,
    clueIds: savedPack.categories[0]?.clues.map((clue) => clue.id) ?? [],
    playerOne: playerOne.player,
    playerTwo: playerTwo.player,
  }
}
async function createLinkGame(delay = 10, specials: SpecialType[] = [], finalQuestion = false) {
  const game = await createGame(specials)
  for (const id of ['link-two', 'link-three', 'link-four']) {
    game.database.prepare(`INSERT INTO media_assets (id, relative_path, original_name, mime_type, size_bytes)
      VALUES (?, ?, ?, 'audio/mpeg', 1)`).run(id, `songs/${id}.mp3`, `${id}.mp3`)
  }
  const config = { ...game.packInput.categories[0]!.clues[0]!.config,
    link: { mediaAssetIds: ['test-media', 'link-two', 'link-three', 'link-four'], hintDelaySeconds: delay,
      revealNotes: 'First song - First artist\nSecond song - Second artist' } }
  game.database.prepare('UPDATE clues SET config_json = ?, is_final = ? WHERE id = ?')
    .run(JSON.stringify(config), finalQuestion ? 1 : 0, game.clueIds[0]!)
  return game
}

describe('price overbid rules', () => {
  it.each([
    { flag: undefined, target: 100, min: 0, guesses: [90, 101], points: [360, 396], ranks: [2, 1] },
    { flag: true, target: 100, min: 0, guesses: [99, 101], points: [396, 396], ranks: [1, 1] },
    { flag: false, target: 100, min: 0, guesses: [90, 101], points: [360, 0], ranks: [1, null] },
    { flag: undefined, target: 1.2, min: 0, guesses: [1.1, 1.3], points: [367, 367], ranks: [1, 1] },
    { flag: true, target: 100, min: 50, guesses: [75, 125], points: [200, 200], ranks: [1, 1] },
    { flag: true, target: 100, min: 100, guesses: [101, 100], points: [0, 400], ranks: [2, 1] },
    { flag: true, target: 100, min: 0, guesses: [0, 200], points: [0, 0], ranks: [1, 1] },
  ])('settles ordinary prices by the selected rule: $guesses (overbids: $flag)', async ({ flag, target, min, guesses, points, ranks }) => {
    const game = await createGame()
    try {
      game.database.prepare('UPDATE clues SET config_json = ? WHERE id = ?')
        .run(JSON.stringify({ correctPrice: target, min, max: 200, step: 0.01, allowOverbid: flag }), game.clueIds[1])
      let room = await game.engine.startGame(game.room)
      room = await game.engine.selectClue(room, game.clueIds[1]!)
      const active = (await game.engine.publicSnapshot(room)).activeClue
      expect(active).toMatchObject({ price: { allowOverbid: flag !== false } })
      expect(active?.answer).toBeUndefined()
      for (const [index, player] of [game.playerOne, game.playerTwo].entries()) {
        await game.engine.submitAnswer(room, player.id, guesses[index]!)
      }
      room = await game.engine.closeAnswers(room)
      room = await game.engine.reveal(room)
      const results = (await game.engine.publicSnapshot(room)).results
      for (const [index, player] of [game.playerOne, game.playerTwo].entries()) {
        expect(results).toContainEqual(expect.objectContaining({
          playerId: player.id, pointsAwarded: points[index], rank: ranks[index],
        }))
      }
    } finally { game.engine.dispose() }
  })
  it.each([
    { flag: undefined, target: 100, guesses: [90, 110], wins: [true, true] },
    { flag: false, target: 100, guesses: [90, 110], wins: [true, false] },
    { flag: true, target: 100, guesses: [101, 102], wins: [true, false] },
    { flag: false, target: 100, guesses: [101, 102], wins: [false, false] },
    { flag: true, target: 100, guesses: [100, 101], wins: [true, false] },
    { flag: undefined, target: 1.2, guesses: [1.1, 1.3], wins: [true, true] },
    { flag: true, target: 100, guesses: [], wins: [false, false] },
  ])('settles Final closest distances and missing answers: $guesses (overbids: $flag)', async ({ flag, target, guesses, wins }) => {
    const game = await createGame()
    try {
      game.database.prepare('UPDATE clues SET config_json = ?, is_final = 1 WHERE id = ?')
        .run(JSON.stringify({ correctPrice: target, min: 0, max: 200, step: 0.01, allowOverbid: flag }), game.clueIds[1])
      const missing = (await game.rooms.join(game.room, 'No response')).player
      let room = await game.engine.startGame(game.room)
      for (const player of [game.playerOne, game.playerTwo, missing]) {
        await game.engine.adjustScore(room, player.id, 100, 'Fixture wager seed')
      }
      room = await game.engine.startFinalRound(room)
      for (const [index, player] of [game.playerOne, game.playerTwo, missing].entries()) {
        await game.engine.submitFinalWager(room, player.id, [20, 30, 10][index]!)
      }
      room = await game.engine.startFinalQuestion(room)
      if (guesses[0] !== undefined) await game.engine.submitAnswer(room, game.playerOne.id, guesses[0])
      if (guesses[1] !== undefined) await game.engine.submitAnswer(room, game.playerTwo.id, guesses[1])
      room = await game.engine.closeAnswers(room)
      room = await game.engine.reveal(room)
      expect((await game.engine.publicSnapshot(room)).results).toEqual(expect.arrayContaining([
        expect.objectContaining({ playerId: game.playerOne.id, pointsAwarded: wins[0] ? 20 : -20 }),
        expect.objectContaining({ playerId: game.playerTwo.id, pointsAwarded: wins[1] ? 30 : -30 }),
        expect.objectContaining({ playerId: missing.id, pointsAwarded: -10, answer: 'null' }),
      ]))
    } finally { game.engine.dispose() }
  })
  it.each(['double_points', 'double_or_nothing'] as const)('applies %s to allowed above-target points', async special => {
    const game = await createGame()
    try {
      let room = await game.engine.startGame(game.room)
      room = await game.rooms.saveState(room.id, { ...room.state,
        specialAssignments: { [game.clueIds[1]!]: special } }, room.status, room.stateVersion)
      room = await game.engine.selectClue(room, game.clueIds[1]!)
      room = await game.engine.openAnswers(room)
      await game.engine.submitAnswer(room, game.playerOne.id, 101)
      room = await game.engine.closeAnswers(room)
      room = await game.engine.reveal(room)
      expect((await game.engine.publicSnapshot(room)).results).toContainEqual(expect.objectContaining({
        playerId: game.playerOne.id, pointsAwarded: 792,
      }))
    } finally { game.engine.dispose() }
  })
})

describe('Link clues', () => {
  afterEach(() => vi.useRealTimers())

  it('opens answers immediately but publishes the hint and question GIF only when due, including after closure', async () => {
    vi.useFakeTimers()
    const game = await createLinkGame()
    try {
      let room = await game.engine.startGame(game.room)
      room = await game.engine.selectClue(room, game.clueIds[0]!)
      const deadline = room.state.deadline
      const pair = await game.engine.snapshotPair(room)
      expect(pair.public.activeClue).toMatchObject({ prompt: 'Listen to the four songs. Both the song titles and artist names can help you find the connection. A hint will appear later.',
        link: { hintVisible: false, mediaUrls: ['/api/media/test-media/stream', '/api/media/link-two/stream',
          '/api/media/link-three/stream', '/api/media/link-four/stream'] } })
      expect(pair.public.activeClue?.mediaUrl).toBeUndefined()
      expect(pair.public.activeClue?.questionGif).toBeUndefined()
      expect(pair.public.activeClue?.revealNotes).toBeUndefined()
      expect(pair.host?.activeClue?.prompt).toBe('Name the song')
      await game.engine.submitAnswer(room, game.playerOne.id, 'Dancing Queen')
      room = (await game.rooms.getById(room.id))!
      room = await game.engine.closeAnswers(room)
      const version = room.stateVersion
      const updated = vi.fn()
      game.engine.on('roomUpdated', updated)
      await vi.advanceTimersByTimeAsync(10_000)
      expect(updated).toHaveBeenCalledWith(room.id)
      room = (await game.rooms.getById(room.id))!
      expect(room.stateVersion).toBe(version)
      expect(room.state.deadline).toBe(deadline)
      expect((await game.engine.publicSnapshot(room)).activeClue).toMatchObject({
        prompt: 'Name the song', link: { hintVisible: true }, questionGif: { alt: 'Question picture' },
        revealNotes: undefined,
      })
    } finally { game.engine.dispose() }
  })

  it('freezes the independent hint clock when paused after early answer closure', async () => {
    vi.useFakeTimers()
    const game = await createLinkGame()
    try {
      let room = await game.engine.startGame(game.room)
      room = await game.engine.selectClue(room, game.clueIds[0]!)
      await vi.advanceTimersByTimeAsync(3_000)
      room = await game.engine.closeAnswers(room)
      room = await game.engine.pause(room)
      expect(room.state.linkHintRemainingMs).toBe(7_000)
      await vi.advanceTimersByTimeAsync(20_000)
      expect((await game.engine.publicSnapshot(room)).activeClue?.link?.hintVisible).toBe(false)
      room = await game.engine.resume(room)
      expect(room.state.phase).toBe('ANSWERS_CLOSED')
      await vi.advanceTimersByTimeAsync(6_999)
      expect((await game.engine.publicSnapshot(room)).activeClue?.link?.hintVisible).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect((await game.engine.publicSnapshot(room)).activeClue?.link?.hintVisible).toBe(true)
    } finally { game.engine.dispose() }
  })

  it('starts fresh timing on reset and cancels obsolete attempts on exit', async () => {
    vi.useFakeTimers()
    const game = await createLinkGame()
    try {
      let room = await game.engine.startGame(game.room)
      room = await game.engine.selectClue(room, game.clueIds[0]!)
      const attempt = room.state.attempt
      await vi.advanceTimersByTimeAsync(7_000)
      room = await game.engine.resetClue(room)
      expect(room.state.attempt).toBe((attempt ?? 0) + 1)
      await vi.advanceTimersByTimeAsync(3_000)
      expect((await game.engine.publicSnapshot(room)).activeClue?.link?.hintVisible).toBe(false)
      room = await game.engine.goBack(room)
      const updated = vi.fn()
      game.engine.on('roomUpdated', updated)
      await vi.advanceTimersByTimeAsync(10_000)
      expect(updated).not.toHaveBeenCalled()
      expect(room.state.linkHintDeadline).toBeUndefined()
    } finally { game.engine.dispose() }
  })

  it('excludes Link and Final Question from specials and rejects excess selections', async () => {
    const game = await createLinkGame(10, ['double_points'])
    try {
      const room = await game.engine.startGame(game.room)
      expect(room.state.specialAssignments).toEqual({ [game.clueIds[1]!]: 'double_points' })
      const link = await game.engine.selectClue(room, game.clueIds[0]!)
      expect(link.state.phase).toBe('ACCEPTING_ANSWERS')
      expect((await game.engine.publicSnapshot(link)).activeClue?.special).toBeUndefined()
      const excess = await createLinkGame(10, ['double_points', 'speed_round'])
      try { await expect(excess.engine.startGame(excess.room)).rejects.toThrow('eligible ordinary, non-Link') }
      finally { excess.engine.dispose() }
    } finally { game.engine.dispose() }
  })

  it('preserves the pending hint through interrupted-game recovery and a later resume', async () => {
    vi.useFakeTimers()
    const game = await createLinkGame()
    let recovered: GameEngine | undefined
    try {
      let room = await game.engine.startGame(game.room)
      room = await game.engine.selectClue(room, game.clueIds[0]!)
      await vi.advanceTimersByTimeAsync(3_000)
      game.engine.dispose()
      recovered = new GameEngine(game.database, game.rooms, 'http://127.0.0.1:3000')
      expect(await recovered.recoverInterruptedGames()).toBe(1)
      room = (await game.rooms.getById(room.id))!
      expect(room.state.linkHintRemainingMs).toBe(7_000)
      await vi.advanceTimersByTimeAsync(20_000)
      expect((await recovered.publicSnapshot(room)).activeClue?.link?.hintVisible).toBe(false)
      room = await recovered.resume(room)
      await vi.advanceTimersByTimeAsync(7_000)
      expect((await recovered.publicSnapshot(room)).activeClue?.link?.hintVisible).toBe(true)
    } finally { game.engine.dispose(); recovered?.dispose() }
  })

  it('reveals normally before a long hint delay and cancels its pending notification', async () => {
    vi.useFakeTimers()
    const game = await createLinkGame(300)
    try {
      let room = await game.engine.startGame(game.room)
      room = await game.engine.selectClue(room, game.clueIds[0]!)
      room = await game.engine.closeAnswers(room)
      room = await game.engine.reveal(room)
      expect((await game.engine.publicSnapshot(room)).activeClue).toMatchObject({
        prompt: 'Name the song', answer: 'Dancing Queen', link: { hintVisible: true },
        revealNotes: 'First song - First artist\nSecond song - Second artist',
      })
      const updated = vi.fn()
      game.engine.on('roomUpdated', updated)
      await vi.advanceTimersByTimeAsync(300_000)
      expect(updated).not.toHaveBeenCalled()
    } finally { game.engine.dispose() }
  })

  it('keeps Final Link hidden during wagering and exposes a zero-delay hint only after opening', async () => {
    const game = await createLinkGame(0, [], true)
    try {
      let room = await game.engine.startGame(game.room)
      room = await game.engine.startFinalRound(room)
      expect((await game.engine.publicSnapshot(room)).activeClue).toBeUndefined()
      await game.engine.submitFinalWager(room, game.playerOne.id, 0)
      room = (await game.rooms.getById(room.id))!
      await game.engine.submitFinalWager(room, game.playerTwo.id, 0)
      room = (await game.rooms.getById(room.id))!
      room = await game.engine.startFinalQuestion(room)
      expect((await game.engine.publicSnapshot(room)).activeClue).toMatchObject({
        prompt: 'Name the song', link: { hintVisible: true }, special: undefined,
        revealNotes: undefined,
      })
      room = await game.engine.closeAnswers(room)
      room = await game.engine.reveal(room)
      expect((await game.engine.publicSnapshot(room)).activeClue).toMatchObject({
        answer: 'Dancing Queen', revealNotes: 'First song - First artist\nSecond song - Second artist',
      })
    } finally { game.engine.dispose() }
  })
})
describe('price reveal details', () => {
  it.each([false, true])('withholds notes until reveal and keeps numeric scoring (final: %s)', async (finalQuestion) => {
    const game = await createGame()
    const revealNotes = ' \n$100 including tax\n<strong>Receipt details</strong>\n '
    game.database.prepare('UPDATE clues SET config_json = ?, is_final = ? WHERE id = ?')
      .run(JSON.stringify({ correctPrice: 100, min: 0, max: 200, step: 1, revealNotes }),
        finalQuestion ? 1 : 0, game.clueIds[1]!)
    try {
      let room = await game.engine.startGame(game.room)
      if (finalQuestion) {
        room = await game.engine.startFinalRound(room)
        expect((await game.engine.publicSnapshot(room)).activeClue).toBeUndefined()
        await game.engine.submitFinalWager(room, game.playerOne.id, 0)
        await game.engine.submitFinalWager(room, game.playerTwo.id, 0)
        room = await game.engine.startFinalQuestion(room)
      } else {
        room = await game.engine.selectClue(room, game.clueIds[1]!)
      }
      const pair = await game.engine.snapshotPair(room)
      expect(pair.host?.activeClue?.config).toMatchObject({ revealNotes })
      expect(pair.public.activeClue?.revealNotes).toBeUndefined()
      expect(pair.public.activeClue?.answer).toBeUndefined()
      room = await game.engine.pause(room)
      expect((await game.engine.publicSnapshot(room)).activeClue?.revealNotes).toBeUndefined()
      room = await game.engine.resume(room)
      await game.engine.submitAnswer(room, game.playerOne.id, 100)
      await game.engine.submitAnswer(room, game.playerTwo.id, 200)
      room = await game.engine.closeAnswers(room)
      expect((await game.engine.publicSnapshot(room)).activeClue?.revealNotes).toBeUndefined()
      room = await game.engine.reveal(room)
      const snapshot = await game.engine.publicSnapshot(room)
      expect(snapshot.activeClue).toMatchObject({ answer: 100, revealNotes: revealNotes.trim() })
      expect(snapshot.results).toEqual(expect.arrayContaining([
        expect.objectContaining({ playerId: game.playerOne.id, correct: 1 }),
        expect.objectContaining({ playerId: game.playerTwo.id, correct: 0 }),
      ]))
    } finally { game.engine.dispose() }
  })
})
describe('game engine', () => {
  it('builds paired snapshots once without exposing host configuration or unrevealed answers', async () => {
    const game = await createGame()
    let room = await game.engine.startGame(game.room)
    room = await game.engine.selectClue(room, game.clueIds[0]!)
    const clues = vi.spyOn(game.rooms.store, 'clue')
    const pair = await game.engine.snapshotPair(room)
    // SQLite's receipt query also looks up its clue.
    expect(clues).toHaveBeenCalledTimes(2)
    expect(pair.public.activeClue).not.toHaveProperty('config')
    expect(pair.public.activeClue?.answer).toBeUndefined()
    expect(pair.public.activeClue?.mediaPlayback).toEqual({ delaySeconds: 2, playCount: 3 })
    expect(pair.public.activeClue?.revealMediaPlayback).toEqual({ delaySeconds: 1, playCount: 1 })
    expect(pair.host?.activeClue?.config).toMatchObject({ correctAnswer: 'Dancing Queen' })
    const publicSnapshot = await game.engine.publicSnapshot(room)
    const hostSnapshot = await game.engine.hostSnapshot(room)
    expect({ ...pair.public, snapshotSequence: 0 }).toEqual({ ...publicSnapshot, snapshotSequence: 0 })
    expect({ ...pair.host, snapshotSequence: 0 }).toEqual({ ...hostSnapshot, snapshotSequence: 0 })
    clues.mockRestore()
    game.engine.dispose()
  })
  it('breaks equal tap times by receipt then player ID, independently of roster order', async () => {
    const game = await createGame()
    let room = await game.engine.selectClue(await game.engine.startGame(game.room), game.clueIds[0]!)
    const ids = [game.playerOne.id, game.playerTwo.id].sort((a, b) => a.localeCompare(b))
    for (const tied of [false, true]) {
      const tap = Date.parse(room.state.startedAt!)
      await game.engine.submitAnswer(room, ids[1]!, 'A', tap + 20, tap)
      await game.engine.submitAnswer(room, ids[0]!, 'B', tap + (tied ? 20 : 30), tap)
      expect((await game.engine.publicSnapshot(room)).answeredPlayerIds).toEqual(tied ? ids : [...ids].reverse())
      if (!tied) room = await game.engine.resetClue(room)
    }
    game.engine.dispose()
  })
  it.each([-1001, 1, NaN, 0.5, 'invalid'])('falls back to receipt for an invalid tap offset %s', async offset => {
    const game = await createGame()
    const room = await game.engine.selectClue(await game.engine.startGame(game.room), game.clueIds[0]!)
    const received = Date.parse(room.state.startedAt!) + 2000
    await game.engine.submitAnswer(room, game.playerOne.id, 'A', received, typeof offset === 'number' ? received + offset : offset)
    await game.engine.submitAnswer(room, game.playerTwo.id, 'B', received + 1, received - 999)
    expect((await game.engine.publicSnapshot(room)).answeredPlayerIds).toEqual([game.playerTwo.id, game.playerOne.id])
    game.engine.dispose()
  })
  it('does not publish an unsaved tap or backdate a new answer into a pause', async () => {
    const game = await createGame()
    let room = await game.engine.selectClue(await game.engine.startGame(game.room), game.clueIds[0]!)
    room = await game.engine.resume(await game.engine.pause(room))
    const opened = room.state.answerWindowOpenedAtMs!
    await game.engine.publicSnapshot(room)
    const progress = vi.fn()
    game.engine.on('hostUpdated', progress)
    vi.spyOn(game.rooms.store, 'commit').mockRejectedValueOnce(new Error('not saved'))
    await expect(game.engine.submitAnswer(room, game.playerOne.id, 'A', opened + 10)).rejects.toThrow('not saved')
    expect(progress).not.toHaveBeenCalled()
    await game.engine.submitAnswer(room, game.playerOne.id, 'A', opened + 10, opened - 1)
    await game.engine.submitAnswer(room, game.playerTwo.id, 'B', opened + 20, opened + 5)
    const ids = [game.playerTwo.id, game.playerOne.id]
    expect(progress).toHaveBeenLastCalledWith(room.id, expect.objectContaining({ answeredPlayerIds: ids }))
    expect((await game.engine.publicSnapshot(room)).answeredPlayerIds).toEqual(ids)
    game.engine.dispose()
  })
  it('counts disconnected seats, ignores duplicates and kicked answers, and clears progress on reset', async () => {
    const game = await createGame()
    let room = await game.engine.startGame(game.room)
    room = await game.engine.selectClue(room, game.clueIds[0]!)
    await game.rooms.setConnected(game.playerTwo.id, false)
    await game.engine.submitAnswer(room, game.playerOne.id, 'Dancing Queen')
    await expect(game.engine.submitAnswer(room, game.playerOne.id, 'Dancing Queen')).rejects.toThrow()
    const reads = vi.spyOn(game.rooms.store, 'submissions')
    const pair = await game.engine.snapshotPair(room)
    expect(reads).toHaveBeenCalledTimes(1)
    expect(pair.public.answerProgress).toEqual({ answered: 1, total: 2 })
    expect(pair.public.answeredPlayerIds).toEqual([game.playerOne.id])
    expect(pair.public).not.toHaveProperty('submissions')
    expect(pair.host?.submissions).toHaveLength(1)
    await game.engine.submitAnswer(room, game.playerTwo.id, 'Dancing Queen')
    expect((await game.engine.publicSnapshot(room)).answerProgress).toEqual({ answered: 2, total: 2 })
    room = await game.engine.pause(room)
    const paused = await game.engine.publicSnapshot(room)
    expect(paused.answerProgress).toBeUndefined()
    expect(paused.answeredPlayerIds).toEqual(expect.arrayContaining([game.playerOne.id, game.playerTwo.id]))
    room = await game.engine.resume(room)
    expect((await game.engine.publicSnapshot(room)).answerProgress).toEqual({ answered: 2, total: 2 })
    await game.rooms.kickPlayer(room.id, game.playerOne.id)
    expect(await game.engine.publicSnapshot(room)).toMatchObject({
      answerProgress: { answered: 1, total: 1 }, answeredPlayerIds: [game.playerTwo.id],
    })
    room = await game.engine.resetClue(room)
    expect((await game.engine.publicSnapshot(room)).answerProgress).toEqual({ answered: 0, total: 1 })
    expect((await game.engine.publicSnapshot(room)).answeredPlayerIds).toEqual([])
    await game.rooms.kickPlayer(room.id, game.playerTwo.id)
    expect((await game.engine.publicSnapshot(room)).answerProgress).toEqual({ answered: 0, total: 0 })
    game.engine.dispose()
  })
  it('retains status IDs after closing, but clears them on reveal and the next clue', async () => {
    const game = await createGame()
    try {
      let room = await game.engine.startGame(game.room)
      room = await game.engine.selectClue(room, game.clueIds[0]!)
      await game.engine.submitAnswer(room, game.playerOne.id, '<b>Exact answer</b>')
      room = await game.engine.closeAnswers(room)
      expect((await game.engine.publicSnapshot(room)).answeredPlayerIds).toEqual([game.playerOne.id])
      room = await game.engine.reveal(room)
      expect((await game.engine.publicSnapshot(room)).answeredPlayerIds).toBeUndefined()
      room = await game.engine.showLeaderboard(room)
      room = await game.engine.returnToBoard(room)
      room = await game.engine.selectClue(room, game.clueIds[1]!)
      expect((await game.engine.publicSnapshot(room)).answeredPlayerIds).toEqual([])
    } finally { game.engine.dispose() }
  })
  it('does not label synthetic missing-answer penalties as real submissions after closure', async () => {
    const game = await createGame()
    try {
      let room = await game.engine.startGame(game.room)
      room = await game.rooms.saveState(room.id, { ...room.state,
        specialAssignments: { [game.clueIds[0]!]: 'double_or_nothing' },
      }, room.status, room.stateVersion)
      room = await game.engine.selectClue(room, game.clueIds[0]!)
      room = await game.engine.openAnswers(room)
      await game.engine.submitAnswer(room, game.playerOne.id, 'Wrong')
      room = await game.engine.closeAnswers(room)
      expect((await game.engine.publicSnapshot(room)).answeredPlayerIds).toEqual([game.playerOne.id])
    } finally { game.engine.dispose() }
  })
  it('settles all 50 active price answers and reverses only game awards on reset', async () => {
    const game = await createGame()
    for (let index = 0; index < 48; index++) await game.rooms.join(game.room, `Player ${index}`)
    let room = await game.engine.startGame(game.room)
    room = await game.engine.selectClue(room, game.clueIds[1]!)
    await game.engine.adjustScore(room, game.playerOne.id, 25, 'Manual correction')
    for (const player of await game.rooms.listPlayers(room.id)) await game.engine.submitAnswer(room, player.id, 100)
    room = await game.engine.closeAnswers(room)
    expect((await game.rooms.scores(room.id)).find(({ playerId }) => playerId === game.playerOne.id)?.score).toBe(425)
    expect(game.database.prepare('SELECT COUNT(*) AS count FROM result_chunks').get()).toEqual({ count: 0 })
    room = await game.engine.resetClue(room)
    expect((await game.rooms.scores(room.id)).find(({ playerId }) => playerId === game.playerOne.id)?.score).toBe(25)
    expect((await game.rooms.scores(room.id)).filter(({ score }) => score === 0)).toHaveLength(49)
    game.engine.dispose()
  })
  it('allows more than 50 lifetime players/answers, stages scoring, and reverses kicked awards', async () => {
    const game = await createGame()
    let room = await game.engine.startGame(game.room)
    room = await game.engine.selectClue(room, game.clueIds[1]!)
    for (let index = 0; index < 105; index++) {
      const joined = await game.rooms.join(room, `Replacement ${index}`)
      await game.engine.submitAnswer(room, joined.player.id, index % 2 ? 90 : 110)
      await game.rooms.kickPlayer(room.id, joined.player.id)
    }
    await game.engine.submitAnswer(room, game.playerOne.id, 100)
    room = await game.engine.closeAnswers(room)
    expect((await game.rooms.scores(room.id)).find(({ playerId }) => playerId === game.playerOne.id)?.score).toBe(400)
    expect(game.database.prepare('SELECT COUNT(*) AS count FROM result_chunks').get()).toEqual({ count: 3 })
    expect(game.database.prepare('SELECT COUNT(*) AS count FROM submissions').get()).toEqual({ count: 106 })
    expect(game.database.prepare('SELECT DISTINCT rank, points_awarded FROM submissions WHERE player_id != ?')
      .all(game.playerOne.id)).toEqual([{ rank: 2, points_awarded: 360 }])
    room = await game.engine.resetClue(room)
    expect(game.database.prepare('SELECT SUM(delta) AS score FROM score_events').get()).toEqual({ score: 0 })
    expect(await game.rooms.listPlayers(room.id)).toHaveLength(2)
    game.engine.dispose()
  })
  it('assigns each enabled special once to a distinct ordinary clue', async () => {
    const game = (await createGame(['double_points', 'speed_round']))
    const room = (await game.engine.startGame(game.room))
    expect(Object.keys(room.state.specialAssignments ?? {})).toHaveLength(2)
    expect(new Set(Object.values(room.state.specialAssignments ?? {}))).toEqual(new Set(['double_points', 'speed_round']))
    expect(Object.keys(room.state.specialAssignments ?? {})).toEqual(expect.arrayContaining(game.clueIds))
    expect((await game.engine.publicSnapshot(room)).activeClue).toBeUndefined()
  })
  it('rejects more specials than eligible ordinary clues', async () => {
    await expect(createGame(['double_points', 'double_or_nothing', 'speed_round'])).rejects.toThrow('at least 3 ordinary clues')
  })
  it('never assigns a special to the Final Question', async () => {
    const game = (await createGame(['double_points']))
    game.database
      .prepare('UPDATE clues SET is_final = 1 WHERE id = ?')
      .run(game.clueIds[0])
    const room = (await game.engine.startGame(game.room))
    expect(room.state.specialAssignments).toEqual({
      [game.clueIds[1] ?? '']: 'double_points',
    })
  })
  it('requires at least two players when Forced Player is enabled', async () => {
    const game = (await createGame(['forced_player']))
    await game.rooms.kickPlayer(game.room.id, game.playerTwo.id)
    await expect(game.engine.startGame(game.room)).rejects.toThrow('Forced Player requires at least two players')
  })
  it('doubles positive music points without penalizing incorrect answers', async () => {
    const game = (await createGame())
    let room = (await game.engine.startGame(game.room))
    room = (await game.rooms.saveState(room.id, {
      ...room.state,
      specialAssignments: { [game.clueIds[0] ?? '']: 'double_points' },
    }, room.status, room.stateVersion))
    room = (await game.engine.selectClue(room, game.clueIds[0] ?? ''))
    expect(room.state.phase).toBe('CLUE_READY')
    await expect(game.engine.submitAnswer(room, game.playerOne.id, 'Wrong')).rejects.toThrow('not open')
    room = await game.engine.pause(room)
    const paused = await game.engine.publicSnapshot(room)
    room = await game.engine.resume(room)
    for (const snapshot of [paused, await game.engine.publicSnapshot(room)]) {
      expect(JSON.parse(JSON.stringify(snapshot.activeClue))).toEqual({
        id: game.clueIds[0], categoryId: expect.any(String), type: 'music_free_text',
        special: 'double_points', prompt: 'Get ready for a special clue.', boardValue: 200, timerSeconds: 30,
      })
      expect(snapshot.answeredPlayerIds).toBeUndefined()
      expect(snapshot.answerProgress).toBeUndefined()
      expect(snapshot.deadline).toBeUndefined()
    }
    room = await game.engine.openAnswers(room)
    await expect(game.engine.openAnswers(room)).rejects.toThrow('not ready')
    expect((await game.engine.publicSnapshot(room)).activeClue?.questionGif).toBeDefined()
    await game.engine.submitAnswer(room, game.playerOne.id, 'Dancing Queen')
    await game.engine.submitAnswer(room, game.playerTwo.id, 'Wrong')
    room = (await game.engine.closeAnswers(room))
    const scores = (await game.rooms.scores(room.id))
    expect(scores.find(({ playerId }) => playerId === game.playerOne.id)?.score).toBeGreaterThan(200)
    expect(scores.find(({ playerId }) => playerId === game.playerOne.id)?.score).toBeLessThanOrEqual(400)
    expect(scores.find(({ playerId }) => playerId === game.playerTwo.id)?.score).toBe(0)
  })
  it('applies Double or Nothing wins and missing-answer penalties', async () => {
    const game = (await createGame())
    let room = (await game.engine.startGame(game.room))
    room = (await game.rooms.saveState(room.id, {
      ...room.state,
      specialAssignments: { [game.clueIds[1] ?? '']: 'double_or_nothing' },
    }, room.status, room.stateVersion))
    room = (await game.engine.selectClue(room, game.clueIds[1] ?? ''))
    expect((await game.engine.publicSnapshot(room)).activeClue?.price).toBeUndefined()
    room = await game.engine.openAnswers(room)
    await game.engine.submitAnswer(room, game.playerOne.id, 90)
    room = (await game.engine.closeAnswers(room))
    expect((await game.rooms.scores(room.id))).toEqual(expect.arrayContaining([
      expect.objectContaining({ playerId: game.playerOne.id, score: 720 }),
      expect.objectContaining({ playerId: game.playerTwo.id, score: -400 }),
    ]))
    room = (await game.engine.reveal(room))
    expect((await game.engine.publicSnapshot(room)).results).toEqual(expect.arrayContaining([
      expect.objectContaining({ playerId: game.playerOne.id, correct: 1 }),
      expect.objectContaining({ playerId: game.playerTwo.id, pointsAwarded: -400 }),
    ]))
  })
  it('halves a Speed Round timer and preserves it through reset and Go Back', async () => {
    const game = (await createGame())
    let room = (await game.engine.startGame(game.room))
    room = (await game.rooms.saveState(room.id, {
      ...room.state,
      specialAssignments: { [game.clueIds[0] ?? '']: 'speed_round' },
    }, room.status, room.stateVersion))
    room = (await game.engine.selectClue(room, game.clueIds[0] ?? ''))
    expect((await game.engine.publicSnapshot(room)).activeClue?.timerSeconds).toBe(15)
    expect(room.state.startedAt).toBeUndefined()
    room = await game.engine.openAnswers(room)
    expect(Date.parse(room.state.deadline ?? '') - Date.parse(room.state.startedAt ?? '')).toBe(15000)
    room = (await game.engine.resetClue(room))
    expect(room.state.phase).toBe('CLUE_READY')
    expect(room.state.deadline).toBeUndefined()
    room = await game.engine.openAnswers(room)
    expect(Date.parse(room.state.deadline ?? '') - Date.parse(room.state.startedAt ?? '')).toBe(15000)
    room = (await game.engine.goBack(room))
    expect(room.state.specialAssignments?.[game.clueIds[0] ?? '']).toBe('speed_round')
    room = await game.engine.selectClue(room, game.clueIds[0]!)
    expect(room.state.phase).toBe('CLUE_READY')
    expect((await game.engine.skipClue(room)).state.usedClueIds).toContain(game.clueIds[0])
  })
  it('keeps assigned specials attached while reversing special scores on Go Back', async () => {
    const game = (await createGame())
    let room = (await game.engine.startGame(game.room))
    room = (await game.rooms.saveState(room.id, {
      ...room.state,
      specialAssignments: { [game.clueIds[0] ?? '']: 'double_or_nothing' },
    }, room.status, room.stateVersion))
    room = (await game.engine.selectClue(room, game.clueIds[0] ?? ''))
    room = await game.engine.openAnswers(room)
    await game.engine.submitAnswer(room, game.playerOne.id, 'Wrong')
    room = (await game.engine.closeAnswers(room))
    expect((await game.rooms.scores(room.id)).every(({ score }) => score === -200)).toBe(true)
    room = (await game.engine.goBack(room))
    expect((await game.rooms.scores(room.id)).every(({ score }) => score === 0)).toBe(true)
    expect(room.state.specialAssignments?.[game.clueIds[0] ?? '']).toBe('double_or_nothing')
  })
  it('recovers a reset vote without starting the question or restoring old votes', async () => {
    const game = await createGame()
    let room = await game.engine.startGame(game.room)
    room = await game.rooms.saveState(room.id, { ...room.state,
      specialAssignments: { [game.clueIds[0]!]: 'forced_player' } }, room.status, room.stateVersion)
    room = await game.engine.selectClue(room, game.clueIds[0]!)
    room = await game.engine.openAnswers(room)
    room = await game.engine.submitSpecialVote(room, game.playerOne.id, game.playerTwo.id)
    room = await game.engine.resetClue(room)
    game.engine.dispose()
    const recovered = new GameEngine(game.database, game.rooms, 'http://127.0.0.1:3000')
    try {
      expect(await recovered.recoverInterruptedGames()).toBe(1)
      room = (await game.rooms.getById(room.id))!
      expect((await recovered.publicSnapshot(room)).activeClue?.mediaUrl).toBeUndefined()
      room = await recovered.resume(room)
      expect(room.state).toMatchObject({ phase: 'CLUE_READY', specialVotes: {} })
      expect(room.state.deadline).toBeUndefined()
      expect((await recovered.openAnswers(room)).state.phase).toBe('SPECIAL_VOTE')
    } finally { recovered.dispose() }
  })
  it('collects Forced Player votes and restricts answering to the selected player', async () => {
    const game = (await createGame())
    let room = (await game.engine.startGame(game.room))
    room = (await game.rooms.saveState(room.id, {
      ...room.state,
      specialAssignments: { [game.clueIds[0] ?? '']: 'forced_player' },
    }, room.status, room.stateVersion))
    room = (await game.engine.selectClue(room, game.clueIds[0] ?? ''))
    expect(room.state.phase).toBe('CLUE_READY')
    await expect(game.engine.submitSpecialVote(room, game.playerOne.id, game.playerTwo.id)).rejects.toThrow()
    room = await game.engine.openAnswers(room)
    expect(room.state.phase).toBe('SPECIAL_VOTE')
    await expect(game.engine.openAnswers(room)).rejects.toThrow('Complete Forced Player voting')
    expect((await game.engine.publicSnapshot(room)).activeClue?.prompt).toBe('Vote for the player who must answer this clue.')
    expect((await game.engine.publicSnapshot(room)).activeClue?.questionGif).toBeUndefined()
    await expect(game.engine.submitSpecialVote(room, game.playerOne.id, game.playerOne.id)).rejects.toThrow('cannot vote for yourself')
    room = (await game.engine.submitSpecialVote(room, game.playerOne.id, game.playerTwo.id))
    await expect(game.engine.submitSpecialVote(room, game.playerOne.id, game.playerTwo.id)).rejects.toThrow('already locked')
    room = (await game.engine.resolveSpecialVote(room))
    expect(room.state.phase).toBe('ACCEPTING_ANSWERS')
    expect(room.state.forcedPlayerId).toBe(game.playerTwo.id)
    expect((await game.engine.publicSnapshot(room)).activeClue?.questionGif?.alt).toBe('Question picture')
    expect((await game.engine.publicSnapshot(room)).answerProgress).toEqual({ answered: 0, total: 1 })
    await expect(game.engine.submitAnswer(room, game.playerOne.id, 'Dancing Queen')).rejects.toThrow('Only the selected player')
    await game.engine.submitAnswer(room, game.playerTwo.id, 'Dancing Queen')
    expect((await game.engine.publicSnapshot(room)).answerProgress).toEqual({ answered: 1, total: 1 })
  })
  it('opens the clue automatically after every player votes', async () => {
    const game = (await createGame())
    let room = (await game.engine.startGame(game.room))
    room = (await game.rooms.saveState(room.id, {
      ...room.state,
      specialAssignments: { [game.clueIds[0] ?? '']: 'forced_player' },
    }, room.status, room.stateVersion))
    room = (await game.engine.selectClue(room, game.clueIds[0] ?? ''))
    room = await game.engine.openAnswers(room)
    room = (await game.engine.submitSpecialVote(room, game.playerOne.id, game.playerTwo.id))
    room = (await game.engine.submitSpecialVote(room, game.playerTwo.id, game.playerOne.id))
    expect(room.state.phase).toBe('ACCEPTING_ANSWERS')
    expect([game.playerOne.id, game.playerTwo.id]).toContain(room.state.forcedPlayerId)
  })
  it('hides clue content during Forced Player voting and ignores kicked-player votes', async () => {
    const game = (await createGame())
    let room = (await game.engine.startGame(game.room))
    room = (await game.rooms.saveState(room.id, {
      ...room.state,
      specialAssignments: { [game.clueIds[0] ?? '']: 'forced_player' },
    }, room.status, room.stateVersion))
    room = (await game.engine.selectClue(room, game.clueIds[0] ?? ''))
    room = await game.engine.openAnswers(room)
    expect((await game.engine.publicSnapshot(room)).activeClue).toMatchObject({
      prompt: 'Vote for the player who must answer this clue.',
      mediaUrl: undefined,
    })
    room = (await game.engine.pause(room))
    expect((await game.engine.publicSnapshot(room)).activeClue).toMatchObject({
      prompt: 'Vote for the player who must answer this clue.',
      mediaUrl: undefined,
    })
    room = (await game.engine.resume(room))
    room = (await game.engine.submitSpecialVote(room, game.playerOne.id, game.playerTwo.id))
    await game.rooms.kickPlayer(room.id, game.playerTwo.id)
    expect((await game.engine.publicSnapshot(room)).specialVotedPlayerIds).toEqual([])
    room = (await game.engine.resolveSpecialVote(room))
    expect(room.state.forcedPlayerId).toBe(game.playerOne.id)
  })
  it('selects the sole remaining player if the voting roster shrinks to one', async () => {
    const game = (await createGame())
    let room = (await game.engine.startGame(game.room))
    room = (await game.rooms.saveState(room.id, {
      ...room.state,
      specialAssignments: { [game.clueIds[0] ?? '']: 'forced_player' },
    }, room.status, room.stateVersion))
    room = (await game.engine.selectClue(room, game.clueIds[0] ?? ''))
    room = await game.engine.openAnswers(room)
    await game.rooms.kickPlayer(room.id, game.playerTwo.id)
    room = (await game.engine.resolveSpecialVote(room))
    expect(room.state).toMatchObject({
      phase: 'ACCEPTING_ANSWERS',
      forcedPlayerId: game.playerOne.id,
    })
    room = await game.engine.resetClue(room)
    expect((await game.engine.openAnswers(room)).state).toMatchObject({
      phase: 'ACCEPTING_ANSWERS', forcedPlayerId: game.playerOne.id,
    })
  })
  it('lets players replace votes whose target was kicked', async () => {
    const game = (await createGame())
    const playerThree = (await game.rooms.join(game.room, 'Jordan')).player
    let room = (await game.engine.startGame(game.room))
    room = (await game.rooms.saveState(room.id, {
      ...room.state,
      specialAssignments: { [game.clueIds[0] ?? '']: 'forced_player' },
    }, room.status, room.stateVersion))
    room = (await game.engine.selectClue(room, game.clueIds[0] ?? ''))
    room = await game.engine.openAnswers(room)
    room = (await game.engine.submitSpecialVote(room, game.playerOne.id, playerThree.id))
    room = (await game.engine.submitSpecialVote(room, game.playerTwo.id, playerThree.id))
    await game.rooms.kickPlayer(room.id, playerThree.id)
    room = (await game.engine.submitSpecialVote(room, game.playerOne.id, game.playerTwo.id))
    room = (await game.engine.submitSpecialVote(room, game.playerTwo.id, game.playerOne.id))
    expect(room.state.phase).toBe('ACCEPTING_ANSWERS')
    expect([game.playerOne.id, game.playerTwo.id]).toContain(room.state.forcedPlayerId)
  })
  it('awards the full clue value when the forced player answers correctly', async () => {
    const game = (await createGame())
    let room = (await game.engine.startGame(game.room))
    room = (await game.rooms.saveState(room.id, {
      ...room.state,
      specialAssignments: { [game.clueIds[0] ?? '']: 'forced_player' },
    }, room.status, room.stateVersion))
    room = (await game.engine.selectClue(room, game.clueIds[0] ?? ''))
    room = await game.engine.openAnswers(room)
    room = (await game.engine.submitSpecialVote(room, game.playerOne.id, game.playerTwo.id))
    room = (await game.engine.resolveSpecialVote(room))
    await game.engine.submitAnswer(room, game.playerTwo.id, 'Dancing Queen')
    room = (await game.engine.closeAnswers(room))
    expect((await game.rooms.scores(room.id))).toEqual(expect.arrayContaining([
      expect.objectContaining({ playerId: game.playerOne.id, score: 0 }),
      expect.objectContaining({ playerId: game.playerTwo.id, score: 200 }),
    ]))
  })
  it('awards everyone else when the forced player answers incorrectly or not at all', async () => {
    const game = (await createGame())
    let room = (await game.engine.startGame(game.room))
    room = (await game.rooms.saveState(room.id, {
      ...room.state,
      specialAssignments: { [game.clueIds[0] ?? '']: 'forced_player' },
    }, room.status, room.stateVersion))
    room = (await game.engine.selectClue(room, game.clueIds[0] ?? ''))
    room = await game.engine.openAnswers(room)
    room = (await game.engine.submitSpecialVote(room, game.playerOne.id, game.playerTwo.id))
    room = (await game.engine.resolveSpecialVote(room))
    await game.engine.submitAnswer(room, game.playerTwo.id, 'Wrong')
    room = (await game.engine.closeAnswers(room))
    expect((await game.rooms.scores(room.id))).toEqual(expect.arrayContaining([
      expect.objectContaining({ playerId: game.playerOne.id, score: 200 }),
      expect.objectContaining({ playerId: game.playerTwo.id, score: 0 }),
    ]))
    room = (await game.engine.resetClue(room))
    expect(room.state).toMatchObject({
      phase: 'CLUE_READY',
      specialVotes: {},
    })
    expect(room.state.forcedPlayerId).toBeUndefined()
    expect((await game.rooms.scores(room.id)).every(({ score }) => score === 0)).toBe(true)
  })
  it('requires an exact price guess from the forced player', async () => {
    const game = (await createGame())
    let room = (await game.engine.startGame(game.room))
    room = (await game.rooms.saveState(room.id, {
      ...room.state,
      specialAssignments: { [game.clueIds[1] ?? '']: 'forced_player' },
    }, room.status, room.stateVersion))
    room = (await game.engine.selectClue(room, game.clueIds[1] ?? ''))
    room = await game.engine.openAnswers(room)
    room = (await game.engine.submitSpecialVote(room, game.playerOne.id, game.playerTwo.id))
    room = (await game.engine.resolveSpecialVote(room))
    await game.engine.submitAnswer(room, game.playerTwo.id, 90)
    room = (await game.engine.closeAnswers(room))
    expect((await game.rooms.scores(room.id))).toEqual(expect.arrayContaining([
      expect.objectContaining({ playerId: game.playerOne.id, score: 400 }),
      expect.objectContaining({ playerId: game.playerTwo.id, score: 0 }),
    ]))
  })
  it('publishes a LAN-safe player join URL', async () => {
    const game = (await createGame())
    expect((await game.engine.publicSnapshot(game.room)).joinUrl).toBe(`http://192.168.1.10:3000/play/${game.room.code}`)
  })
  it('publishes the configured answer reveal audio', async () => {
    const game = (await createGame())
    let room = (await game.engine.startGame(game.room))
    room = (await game.engine.selectClue(room, game.clueIds[0] ?? ''))
    expect((await game.engine.publicSnapshot(room)).activeClue).toMatchObject({
      mediaUrl: '/api/media/test-media/stream',
      revealMediaUrl: '/api/media/test-media/stream',
    })
  })
  it('publishes independent question and reveal GIFs only in their authorized stages', async () => {
    const game = (await createGame())
    let room = (await game.engine.startGame(game.room))
    room = (await game.engine.selectClue(room, game.clueIds[0] ?? ''))
    expect((await game.engine.publicSnapshot(room)).activeClue?.revealGif).toBeUndefined()
    expect((await game.engine.publicSnapshot(room)).activeClue?.questionGif?.alt).toBe('Question picture')
    room = await game.engine.pause(room)
    expect((await game.engine.publicSnapshot(room)).activeClue?.questionGif?.alt).toBe('Question picture')
    room = await game.engine.resume(room)
    room = (await game.engine.closeAnswers(room))
    expect((await game.engine.publicSnapshot(room)).activeClue?.questionGif?.alt).toBe('Question picture')
    room = (await game.engine.reveal(room))
    expect((await game.engine.publicSnapshot(room)).activeClue?.questionGif).toBeUndefined()
    expect((await game.engine.publicSnapshot(room)).activeClue?.revealGif).toMatchObject({
      provider: 'giphy',
      alt: 'Celebration',
    })
  })
  it('runs a music clue and records score events once', async () => {
    const game = (await createGame())
    let room = (await game.engine.startGame(game.room))
    room = (await game.engine.selectClue(room, game.clueIds[0] ?? ''))
    expect(room.state.phase).toBe('ACCEPTING_ANSWERS')
    expect(room.state.deadline).toBeDefined()
    await game.engine.submitAnswer(room, game.playerOne.id, 'Dancing Queen!')
    await game.engine.submitAnswer(room, game.playerTwo.id, 'Wrong song')
    room = (await game.engine.closeAnswers(room))
    const scores = (await game.rooms.scores(room.id))
    expect(scores.find((score) => score.playerId === game.playerOne.id)?.score).toBeLessThanOrEqual(200)
    expect(scores.find((score) => score.playerId === game.playerOne.id)?.score).toBeGreaterThan(0)
    expect(scores.find((score) => score.playerId === game.playerTwo.id)?.score).toBe(0)
    await expect(game.engine.closeAnswers(room)).rejects.toThrow('Answers are not open')
    const edited = structuredClone(game.packInput)
    const originalPrompt = edited.categories[0]?.clues[0]?.prompt
    if (edited.categories[0]?.clues[0])
      edited.categories[0].clues[0].prompt = 'Edited prompt'
    await expect(game.packs.replace(game.pack.id, edited)).resolves.toBeDefined()
    const historical = game.database
      .prepare('SELECT clue_prompt AS prompt FROM submissions WHERE room_id = ?')
      .get(room.id) as {
        prompt: string
      }
    expect(historical.prompt).toBe(originalPrompt)
  })
  it('ranks price guesses without rewarding overbids', async () => {
    const game = (await createGame())
    game.database.prepare('UPDATE clues SET config_json = ? WHERE id = ?')
      .run(JSON.stringify({ correctPrice: 100, min: 0, max: 200, step: 1, allowOverbid: false }), game.clueIds[1])
    let room = (await game.engine.startGame(game.room))
    room = (await game.engine.selectClue(room, game.clueIds[1] ?? ''))
    await game.engine.submitAnswer(room, game.playerOne.id, 90)
    await game.engine.submitAnswer(room, game.playerTwo.id, 101)
    room = (await game.engine.closeAnswers(room))
    room = (await game.engine.reveal(room))
    const scores = (await game.rooms.scores(room.id))
    expect(scores.find((score) => score.playerId === game.playerOne.id)?.score).toBe(360)
    expect(scores.find((score) => score.playerId === game.playerTwo.id)?.score).toBe(0)
    expect((await game.engine.publicSnapshot(room)).results).toEqual(expect.arrayContaining([
      expect.objectContaining({ playerId: game.playerOne.id, pointsAwarded: 360 }),
      expect.objectContaining({ playerId: game.playerTwo.id, pointsAwarded: 0 }),
    ]))
  })
  it('limits answer submission updates to the authenticated host channel', async () => {
    const game = (await createGame())
    let room = (await game.engine.startGame(game.room))
    room = (await game.engine.selectClue(room, game.clueIds[0] ?? ''))
    let roomUpdates = 0
    let hostUpdates = 0
    game.engine.on('roomUpdated', () => {
      roomUpdates += 1
    })
    game.engine.on('hostUpdated', () => {
      hostUpdates += 1
    })
    await game.engine.submitAnswer(room, game.playerOne.id, 'Dancing Queen')
    expect(hostUpdates).toBe(1)
    expect(roomUpdates).toBe(0)
  })
  it('preserves active answer time across a pause', async () => {
    const game = (await createGame())
    let room = (await game.engine.startGame(game.room))
    room = (await game.engine.selectClue(room, game.clueIds[0] ?? ''))
    room = (await game.engine.pause(room))
    room = (await game.engine.resume(room))
    const resumedAt = Date.parse(room.state.startedAt ?? '')
    expect(Date.now() - resumedAt).toBeLessThan(1000)
    await game.engine.submitAnswer(room, game.playerOne.id, 'Dancing Queen')
    room = (await game.engine.closeAnswers(room))
    expect((await game.rooms.scores(room.id))[0]?.score).toBeLessThanOrEqual(200)
    expect((await game.rooms.scores(room.id))[0]?.score).toBeGreaterThan(0)
  })
  it('keeps the last ordinary clue playable when no Final Question is configured', async () => {
    const game = (await createGame())
    game.database
      .prepare('UPDATE clues SET archived = 1 WHERE id = ?')
      .run(game.clueIds[1])
    let room = (await game.engine.startGame(game.room))
    room = (await game.engine.selectClue(room, game.clueIds[0] ?? ''))
    expect(room.state.phase).toBe('ACCEPTING_ANSWERS')
    expect((await game.engine.publicSnapshot(room)).hasFinalQuestion).toBe(false)
  })
  it('returns a clue to the board as unplayed and removes its answers and score', async () => {
    const game = (await createGame())
    let room = (await game.engine.startGame(game.room))
    room = (await game.engine.selectClue(room, game.clueIds[0] ?? ''))
    await game.engine.submitAnswer(room, game.playerOne.id, 'Dancing Queen')
    room = (await game.engine.closeAnswers(room))
    expect((await game.rooms.scores(room.id))[0]?.score).toBeGreaterThan(0)
    room = (await game.engine.goBack(room))
    expect(room.state.phase).toBe('BOARD')
    expect(room.state.activeClueId).toBeUndefined()
    expect(room.state.usedClueIds).not.toContain(game.clueIds[0])
    expect((await game.rooms.scores(room.id))[0]?.score).toBe(0)
    expect(game.database.prepare('SELECT COUNT(*) AS count FROM submissions WHERE room_id = ?').get(room.id)).toEqual({ count: 0 })
    await expect(game.engine.selectClue(room, game.clueIds[0] ?? '')).resolves.toBeDefined()
  })
  it('resets the current clue with a fresh timer and empty answers', async () => {
    const game = (await createGame())
    let room = (await game.engine.startGame(game.room))
    room = (await game.engine.selectClue(room, game.clueIds[0] ?? ''))
    await game.engine.submitAnswer(room, game.playerOne.id, 'Dancing Queen')
    room = (await game.engine.closeAnswers(room))
    room = (await game.engine.resetClue(room))
    expect(room.state.phase).toBe('ACCEPTING_ANSWERS')
    expect(room.state.deadline).toBeDefined()
    expect((await game.rooms.scores(room.id))[0]?.score).toBe(0)
    expect(game.database.prepare('SELECT COUNT(*) AS count FROM submissions WHERE room_id = ?').get(room.id)).toEqual({ count: 0 })
    await expect(game.engine.submitAnswer(room, game.playerOne.id, 'Dancing Queen')).resolves.toBeDefined()
  })
  it('finishes when the final question is skipped', async () => {
    const game = (await createGame())
    game.database
      .prepare('UPDATE clues SET archived = 1 WHERE id = ?')
      .run(game.clueIds[1])
    game.database
      .prepare('UPDATE clues SET is_final = 1 WHERE id = ?')
      .run(game.clueIds[0])
    let room = (await game.engine.startGame(game.room))
    expect((await game.engine.publicSnapshot(room))).toMatchObject({
      board: [],
      hasFinalQuestion: true,
    })
    room = (await game.engine.startFinalRound(room))
    await game.engine.submitFinalWager(room, game.playerOne.id, 0)
    await game.engine.submitFinalWager(room, game.playerTwo.id, 0)
    room = (await game.engine.startFinalQuestion(room))
    expect((await game.engine.publicSnapshot(room)).answerProgress).toEqual({ answered: 0, total: 2 })
    await game.engine.submitAnswer(room, game.playerOne.id, 'Dancing Queen')
    await game.engine.submitAnswer(room, game.playerTwo.id, 'Dancing Queen')
    expect((await game.engine.publicSnapshot(room)).answerProgress).toEqual({ answered: 2, total: 2 })
    room = (await game.engine.skipClue(room))
    expect(room.state.phase).toBe('FINISHED')
    expect(room.status).toBe('finished')
  })
  it('requires wagers and awards the fixed wager for the final question', async () => {
    const game = (await createGame())
    game.database.prepare('UPDATE clues SET config_json = ? WHERE id = ?')
      .run(JSON.stringify({ correctPrice: 100, min: 0, max: 200, step: 1, allowOverbid: false }), game.clueIds[1])
    game.database
      .prepare('UPDATE clues SET is_final = 1 WHERE id = ?')
      .run(game.clueIds[0])
    let room = (await game.engine.startGame(game.room))
    room = (await game.engine.selectClue(room, game.clueIds[1] ?? ''))
    await game.engine.submitAnswer(room, game.playerOne.id, 90)
    await game.engine.submitAnswer(room, game.playerTwo.id, 101)
    room = (await game.engine.closeAnswers(room))
    room = (await game.engine.reveal(room))
    room = (await game.engine.showLeaderboard(room))
    await game.engine.adjustScore(room, game.playerTwo.id, 50, 'Final wager seed')
    await expect(game.engine.selectClue(room, game.clueIds[0] ?? '')).rejects.toThrow('Final Question control')
    room = (await game.engine.startFinalRound(room))
    await game.engine.submitFinalWager(room, game.playerOne.id, 100)
    await expect(game.engine.startFinalQuestion(room)).rejects.toThrow('Every player')
    await expect(game.engine.submitFinalWager(room, game.playerTwo.id, 51)).rejects.toThrow('0 to 50')
    await game.engine.submitFinalWager(room, game.playerTwo.id, 50)
    room = (await game.engine.startFinalQuestion(room))
    await game.engine.submitAnswer(room, game.playerOne.id, 'Dancing Queen')
    await game.engine.submitAnswer(room, game.playerTwo.id, 'Wrong')
    game.database
      .prepare('UPDATE submissions SET elapsed_ms = 29999 WHERE room_id = ? AND player_id = ?')
      .run(room.id, game.playerOne.id)
    room = (await game.engine.closeAnswers(room))
    room = (await game.engine.reveal(room))
    expect((await game.engine.publicSnapshot(room)).results).toEqual(expect.arrayContaining([
      expect.objectContaining({ playerId: game.playerOne.id, pointsAwarded: 100 }),
      expect.objectContaining({ playerId: game.playerTwo.id, pointsAwarded: -50 }),
    ]))
    expect((await game.rooms.scores(room.id))).toEqual(expect.arrayContaining([
      expect.objectContaining({ playerId: game.playerOne.id, score: 460 }),
      expect.objectContaining({ playerId: game.playerTwo.id, score: 0 }),
    ]))
  })
  it('allows the host to start a configured Final Question before board clues are complete', async () => {
    const game = (await createGame())
    game.database
      .prepare('UPDATE clues SET is_final = 1 WHERE id = ?')
      .run(game.clueIds[0])
    let room = (await game.engine.startGame(game.room))
    room = (await game.engine.startFinalRound(room))
    expect(room.state.phase).toBe('FINAL_WAGER')
    expect(room.state.activeClueId).toBe(game.clueIds[0])
    expect((await game.engine.publicSnapshot(room)).board).toHaveLength(1)
    expect((await game.engine.publicSnapshot(room)).activeClue).toBeUndefined()
    await game.engine.submitFinalWager(room, game.playerOne.id, 0)
    await game.engine.submitFinalWager(room, game.playerTwo.id, 0)
    room = await game.engine.startFinalQuestion(room)
    expect((await game.engine.publicSnapshot(room)).activeClue?.questionGif?.alt).toBe('Question picture')
  })
  it('closes an answer round whose recovered timer already expired', async () => {
    const game = (await createGame())
    let room = (await game.engine.startGame(game.room))
    room = (await game.engine.selectClue(room, game.clueIds[0] ?? ''))
    room = (await game.engine.pause(room))
    room = (await game.rooms.saveState(room.id, { ...room.state, remainingMs: 0 }, 'paused', room.stateVersion))
    room = (await game.engine.resume(room))
    expect(room.state.phase).toBe('ANSWERS_CLOSED')
  })
  it('ends and abandons a live session from any game phase', async () => {
    const game = (await createGame())
    let room = (await game.engine.startGame(game.room))
    room = (await game.engine.selectClue(room, game.clueIds[0] ?? ''))
    expect(room.state.phase).toBe('ACCEPTING_ANSWERS')
    room = (await game.engine.endSession(room))
    expect(room.state.phase).toBe('FINISHED')
    expect(room.state.activeClueId).toBeUndefined()
    expect(room.status).toBe('abandoned')
    expect(room.completedAt).not.toBeNull()
  })
})
