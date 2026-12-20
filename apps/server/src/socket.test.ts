import Fastify from 'fastify'
import { io, type Socket } from 'socket.io-client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { openDatabase } from './database.js'
import { GameEngine } from './game/engine.js'
import { PackRepository } from './repositories/packs.js'
import { RoomRepository } from './repositories/rooms.js'
import { registerSocketServer } from './socket.js'
import { createCosmosStore } from './cloud/cosmos.js'
import { FakeCosmos } from './cloud/cosmosFake.testSupport.js'
import { createId } from './ids.js'
import type { CosmosRooms } from './cloud/cosmosRooms.js'
import { adminCredentials, registerAdminAuth } from './adminAuth.js'

const clients: Socket[] = []
const cleanup: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const client of clients.splice(0)) client.disconnect()
  for (const close of cleanup.splice(0)) await close()
  vi.restoreAllMocks()
})

async function fixture(cloud = false, admin = false, link = false) {
  const database = openDatabase(':memory:')
  const source = cloud ? await createCosmosStore(new FakeCosmos(), new FakeCosmos()) : database
  const packs = new PackRepository(source)
  const rooms = new RoomRepository(source)
  const pack = await packs.create({ title: 'Socket test' }) as { id: string }
  const songs = ['link-one', 'link-two', 'link-three', 'link-four']
  if (link) {
    for (const id of songs) database.prepare(`INSERT INTO media_assets
      (id, relative_path, original_name, mime_type, size_bytes) VALUES (?, ?, ?, 'audio/mpeg', 1)`)
      .run(id, `songs/${id}.mp3`, `${id}.mp3`)
  }
  const saved = await packs.replace(pack.id, {
    title: 'Socket test', status: 'ready',
    categories: [{
      title: 'Prices', clues: [{
        type: link ? 'music_free_text' : 'price_slider', boardValue: 100, prompt: link ? 'Hidden link hint' : 'Price?',
        config: link ? { correctAnswer: 'Connection', link: { mediaAssetIds: songs, hintDelaySeconds: 10 } }
          : { correctPrice: 50, min: 0, max: 100 },
      }]
    }],
  }) as { categories: Array<{ clues: Array<{ id: string }> }> }
  const created = await rooms.create(pack.id, {
    timerSeconds: 30, speedBonusMax: 100,
    priceRankPercentages: [1], uniqueNicknames: true,
  }, 4)
  const engine = new GameEngine(source, rooms, 'https://trivia.example')
  const app = Fastify()
  const auth = admin ? await registerAdminAuth(app, adminCredentials('cloud', {
    FRIENDS_TRIVIA_ADMIN_PASSWORD: 'test-only admin passphrase', FRIENDS_TRIVIA_ADMIN_SESSION_KEY: '12'.repeat(32),
  }), 'https://trivia.example') : undefined
  const server = registerSocketServer(app, rooms, engine, 'https://trivia.example', auth)
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  cleanup.push(async () => {
    engine.dispose()
    await app.close()
    await rooms.drain()
    if (cloud) await (source as Awaited<ReturnType<typeof createCosmosStore>>).close()
    database.close()
  })
  async function client(origin: string | null = 'https://trivia.example', cookie?: string,
    transport: 'websocket' | 'polling' = 'websocket', fetchSite?: string) {
    const socket = io(address, {
      transports: [transport], forceNew: true,
      extraHeaders: { ...(origin ? { Origin: origin } : {}), ...(cookie ? { Cookie: cookie } : {}),
        ...(fetchSite ? { 'Sec-Fetch-Site': fetchSite } : {}) },
    })
    clients.push(socket)
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve)
      socket.once('connect_error', reject)
    })
    return socket
  }
  async function unlock() {
    const response = await app.inject({
      method: 'POST', url: '/api/admin/unlock', headers: { origin: 'https://trivia.example' },
      payload: { password: 'test-only admin passphrase' },
    })
    expect(response.statusCode).toBe(200)
    return String(response.headers['set-cookie']).split(';')[0]!
  }
  return { ...created, database, app, auth, unlock, engine, rooms, client, server, clueId: saved.categories[0]!.clues[0]!.id }
}

type Ack<T = { phase: string; stateVersion: number; receivedAt?: string }> = { ok: boolean; error?: string; code?: string; data?: T }
const emit = <T = { phase: string; stateVersion: number; receivedAt?: string }>(socket: Socket, event: string, payload: unknown): Promise<Ack<T>> =>
  socket.timeout(2000).emitWithAck(event, payload && typeof payload === 'object'
    ? { requestId: createId(), ...payload } : payload) as Promise<Ack<T>>
type PlayerSnapshot = Awaited<ReturnType<GameEngine['publicSnapshot']>> & {
  ownSubmission?: { clueId: string; attempt: number; window: number; roomGeneration: string }
}
type Joined = { playerId: string; reconnectToken: string; snapshot: PlayerSnapshot }
type Recovery = { id: string; nickname: string; status: string }
type Approved = Joined & { id: string; nickname: string }
async function disconnected(game: Awaited<ReturnType<typeof fixture>>, playerId: string) {
  await vi.waitFor(async () => expect((await game.rooms.scores(game.room.id)).find((player) => player.playerId === playerId)?.connected).toBe(false))
}

describe('socket persistence acknowledgements', () => {
  it('allows simultaneous Final reactions after answers but not wagers or pause', async () => {
    const game = await fixture()
    game.database.prepare('UPDATE clues SET is_final = 1 WHERE id = ?').run(game.clueId)
    const code = game.room.code
    const display = await game.client()
    await emit(display, 'room:watch', { code })
    const received = vi.fn()
    display.on('room:reaction', received)
    const players = await Promise.all(['One', 'Two'].map(async nickname => {
      const socket = await game.client()
      const seat = (await emit<Joined>(socket, 'player:join', { code, nickname })).data!
      return { socket, seat }
    }))
    let room = await game.engine.startFinalRound(await game.engine.startGame(game.room))
    const react = (socket: Socket) => emit(socket, 'player:reaction', { roomGeneration: room.ref.generation,
      clueId: game.clueId, attempt: room.state.attempt, reaction: 'Smiling' })
    for (const { seat } of players) await game.engine.submitFinalWager(room, seat.playerId, 0)
    expect((await react(players[0]!.socket)).ok).toBe(false)
    room = await game.engine.startFinalQuestion(room)
    for (const { seat } of players) await game.engine.submitAnswer(room, seat.playerId, 50)
    room = await game.engine.pause(room)
    expect((await react(players[0]!.socket)).ok).toBe(false)
    room = await game.engine.resume(room)
    room = await game.engine.reveal(await game.engine.closeAnswers(room))
    const replies = await Promise.all(players.map(({ socket }) => react(socket)))
    expect(replies.map(reply => reply.ok)).toEqual([true, true])
    await vi.waitFor(() => expect(received).toHaveBeenCalledTimes(2))
    expect(received).toHaveBeenCalledWith(expect.objectContaining({ avatarId: 'A2' }))
  })

  it.each([false, true])('limits reactions to answered seats through reveal (cloud: %s)', async cloud => {
    const game = await fixture(cloud)
    const first = await game.client(), second = await game.client(), display = await game.client()
    const code = game.room.code
    const seat = (await emit<Joined>(first, 'player:join', { code, nickname: 'One', avatarId: 'I5' })).data!
    const other = (await emit<Joined>(second, 'player:join', { code, nickname: 'Two' })).data!
    await emit(display, 'room:watch', { code })
    const received = vi.fn()
    display.on('room:reaction', received)
    let room = await game.engine.selectClue(await game.engine.startGame(game.room), game.clueId)
    const request = { roomGeneration: room.ref.generation, clueId: game.clueId, attempt: room.state.attempt, reaction: 'Mad' }
    const react = (client: Socket, extra = {}) => emit(client, 'player:reaction', { ...request, ...extra })
    expect((await react(first)).ok).toBe(false)
    expect((await emit(first, 'player:answer', { answer: 0, expectedRoomGeneration: room.ref.generation,
      expectedAttempt: room.state.attempt, expectedWindow: room.state.window })).ok).toBe(true)
    for (const extra of [{ reaction: 'Other' }, { attempt: -1 }, { playerId: other.playerId }, { roomGeneration: 'old' }])
      expect((await react(first, extra)).ok).toBe(false)
    expect((await react(first)).ok).toBe(true)
    await vi.waitFor(() => expect(received).toHaveBeenCalledWith({ ...request, code, avatarId: 'I5', id: expect.any(String) }))
    expect((await react(first, { reaction: 'Sad' })).ok).toBe(false)
    first.disconnect()
    await disconnected(game, seat.playerId)
    const back = await game.client()
    const reconnect = { code, playerId: seat.playerId, reconnectToken: seat.reconnectToken }
    expect((await emit(back, 'player:reconnect', reconnect)).ok).toBe(true)
    expect((await react(back)).ok).toBe(false)
    room = await game.engine.reveal(await game.engine.closeAnswers(room))
    expect((await react(second)).ok).toBe(false)
    await vi.waitFor(async () => expect((await react(back, { reaction: 'Confused' })).ok).toBe(true),
      { timeout: 3000, interval: 200 })
    await vi.waitFor(() => expect(received).toHaveBeenCalledTimes(2))
    await game.engine.showLeaderboard(room)
    expect((await react(back)).error).toBe('Reactions are closed')
  })

  it('limits joins and profile changes to ten trimmed characters without truncating names', async () => {
    const game = await fixture()
    const code = game.room.code
    const player = await game.client()
    expect((await emit(await game.client(), 'player:join', { code, nickname: '12345678901' })).ok).toBe(false)
    expect((await emit(player, 'player:join', { code, nickname: ' 1234567890 ' })).ok).toBe(true)
    expect((await emit(player, 'player:update-profile', {
      expectedRoomGeneration: game.room.ref.generation, nickname: 'abcdefghijk',
    })).ok).toBe(false)
    expect((await game.rooms.scores(game.room.id)).map(entry => entry.nickname)).toEqual(['1234567890'])
  })

  it.each([false, true])('updates the same seat in a locked lobby and broadcasts it (cloud: %s)', async cloud => {
    const game = await fixture(cloud)
    const { code, ref } = game.room
    const player = await game.client(), display = await game.client(), host = await game.client()
    const joined = (await emit<Joined>(player, 'player:join', { code, nickname: 'Alex', avatarId: 'A1' })).data!
    await game.rooms.join(game.room, 'Jo', undefined, 'A2')
    await game.rooms.setJoiningLocked(game.room.id, true)
    await emit(display, 'room:watch', { code })
    await emit(host, 'host:connect', { code, hostToken: game.hostToken })
    const updates = vi.fn(), hostUpdates = vi.fn()
    display.on('room:snapshot', updates)
    host.on('host:snapshot', hostUpdates)
    const edit = { expectedRoomGeneration: ref.generation, nickname: ' Jamie ', avatarId: 'A2' }
    expect((await emit(display, 'player:update-profile', edit)).ok).toBe(false)
    expect((await emit(host, 'player:update-profile', edit)).ok).toBe(false)
    const saved = await emit<PlayerSnapshot>(player, 'player:update-profile', edit)
    const changed = expect.objectContaining({ playerId: joined.playerId, nickname: 'Jamie', avatarId: 'A2' })
    expect(saved.data?.players).toContainEqual(changed)
    const snapshot = expect.objectContaining({ players: expect.arrayContaining([changed]) })
    await vi.waitFor(() => {
      expect(updates).toHaveBeenCalledWith(snapshot)
      expect(hostUpdates).toHaveBeenCalledWith(snapshot)
    })
    player.disconnect()
    await disconnected(game, joined.playerId)
    const restored = await emit<PlayerSnapshot>(await game.client(), 'player:reconnect', {
      code, playerId: joined.playerId, reconnectToken: joined.reconnectToken,
    })
    expect(restored.data?.players).toContainEqual(changed)
    await game.rooms.setJoiningLocked(game.room.id, false)
    await game.rooms.join(game.room, 'alex')
    await expect(game.rooms.join(game.room, 'JAMIE')).rejects.toMatchObject({ code: 'nickname_taken' })
  })

  it('rejects stale rooms and caller-specified target seats without changing either profile', async () => {
    const game = await fixture()
    const first = await game.client(), second = await game.client()
    const code = game.room.code
    const joined = (await emit<Joined>(first, 'player:join', { code, nickname: 'Alex' })).data!
    await emit(second, 'player:join', { code, nickname: 'Bob' })
    const edit = { expectedRoomGeneration: game.room.ref.generation, nickname: 'New' }
    expect((await emit(first, 'player:update-profile', { ...edit, expectedRoomGeneration: 'old' })).ok).toBe(false)
    expect((await emit(second, 'player:update-profile', { ...edit, playerId: joined.playerId })).ok).toBe(false)
    expect((await game.rooms.scores(game.room.id)).map(player => player.nickname).sort()).toEqual(['Alex', 'Bob'])
  })

  it.each([false, true])('keeps conflicting edits atomic and fences game start (cloud: %s)', async cloud => {
    const { rooms, room, engine } = await fixture(cloud)
    const a = (await rooms.join(room, 'Alex')).player
    const b = (await rooms.join(room, 'Bob', undefined, 'B1')).player
    await rooms.updateProfile(room, a.id, 'ALEX')
    expect(await rooms.getPlayer(a.id)).toMatchObject({ nickname: 'ALEX' })
    expect((await rooms.getPlayer(a.id))?.avatarId).toBeUndefined()
    await rooms.updateProfile(room, a.id, 'ALEX', 'A1')
    expect(await rooms.getPlayer(a.id)).toMatchObject({ nickname: 'ALEX', avatarId: 'A1' })
    const claims = await Promise.allSettled([
      rooms.updateProfile(room, a.id, 'Same', 'F1'), rooms.updateProfile(room, b.id, 'same', 'A1'),
    ])
    expect(claims[0].status).toBe('fulfilled')
    expect(claims[1]).toMatchObject({ status: 'rejected', reason: { code: 'nickname_taken' } })
    expect(await rooms.getPlayer(b.id)).toMatchObject({ nickname: 'Bob', avatarId: 'B1' })
    const start = engine.startGame(room)
    const late = rooms.updateProfile(room, b.id, 'Late', 'I3')
    await expect(late).rejects.toThrow('before the game starts')
    await start
    expect(await rooms.scores(room.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({ nickname: 'Same', avatarId: 'F1' }),
      expect.objectContaining({ nickname: 'Bob', avatarId: 'B1' }),
    ]))
  })

  it('holds a special for late joins until the host opens the question', async () => {
    const game = await fixture()
    const code = game.room.code
    await game.rooms.join(game.room, 'Alex')
    let room = await game.engine.startGame(game.room)
    room = await game.rooms.saveState(room.id, { ...room.state,
      specialAssignments: { [game.clueId]: 'speed_round' } }, room.status, room.stateVersion)
    room = await game.engine.selectClue(room, game.clueId)
    const player = await game.client()
    const joined = await emit<Joined>(player, 'player:join', { code, nickname: 'Sam' })
    expect(joined.data?.snapshot).toMatchObject({ phase: 'CLUE_READY', activeClue: { timerSeconds: 15 } })
    expect(joined.data?.snapshot.activeClue?.price).toBeUndefined()
    const start = { command: 'openAnswers', expectedStateVersion: joined.data!.snapshot.stateVersion }
    expect((await emit(player, 'host:command', start)).ok).toBe(false)
    const host = await game.client()
    await emit(host, 'host:connect', { code, hostToken: game.hostToken })
    const updates = vi.fn()
    player.on('room:snapshot', updates)
    expect((await emit(host, 'host:command', start)).data?.phase).toBe('ACCEPTING_ANSWERS')
    await vi.waitFor(() => expect(updates).toHaveBeenCalledWith(expect.objectContaining({
      activeClue: expect.objectContaining({ prompt: 'Price?', price: expect.any(Object) }),
    })))
  })

  it('rejects invalid avatars before allocating a seat and allows shared picks', async () => {
    const game = await fixture()
    const code = game.room.code
    expect((await emit(await game.client(), 'player:join', {
      code, nickname: 'Alex', avatarId: 'https://example.com/dog',
    })).ok).toBe(false)
    expect(await game.rooms.listPlayers(game.room.id)).toHaveLength(0)
    for (const nickname of ['Alex', 'Sam']) {
      const joined = await emit<Joined>(await game.client(), 'player:join', { code, nickname, avatarId: 'I5' })
      expect(joined.data?.snapshot.players).toContainEqual(expect.objectContaining({ nickname, avatarId: 'I5' }))
    }
    expect((await game.engine.hostSnapshot(game.room)).players.map(player => player.avatarId)).toEqual(['I5', 'I5'])
  })

  it('replays a Link after answers close without changing its hint clock, attempt or answer deadline', async () => {
    const game = await fixture(false, false, true)
    await game.rooms.join(game.room, 'Link player')
    let room = await game.engine.startGame(game.room)
    room = await game.engine.selectClue(room, game.clueId)
    room = await game.engine.closeAnswers(room)
    const before = structuredClone(room.state)
    const display = await game.client()
    await emit(display, 'room:watch', { code: room.code })
    const replay = vi.fn()
    display.on('media:replay', replay)
    const host = await game.client()
    expect((await emit(host, 'host:connect', { code: room.code, hostToken: game.hostToken })).ok).toBe(true)
    expect((await emit(host, 'host:command', { command: 'replay', expectedStateVersion: room.stateVersion })).ok).toBe(true)
    await vi.waitFor(() => expect(replay).toHaveBeenCalledWith({ clueId: game.clueId }))
    expect((await game.rooms.getById(room.id))!.state).toEqual(before)
  })
  it('accepts unlocked same-origin polling without an Origin header', async () => {
    const game = await fixture(false, true)
    const cookie = await game.unlock()
    const status = await game.app.inject({ url: '/api/admin/session', headers: { cookie } })
    expect(status.json()).toMatchObject({ enabled: true, unlocked: true })
    const guest = await game.client(null, undefined, 'polling', 'same-origin')
    expect((await emit(guest, 'player:join', { code: game.room.code, nickname: 'Player' })).ok).toBe(true)
    const host = await game.client(null, cookie, 'polling', 'same-origin')
    expect((await emit(host, 'host:connect', { code: game.room.code, hostToken: 'invalid' })).ok).toBe(false)
    expect((await emit(host, 'host:connect', { code: game.room.code, hostToken: game.hostToken })).ok).toBe(true)
    expect((await emit(host, 'host:command', { command: 'start', expectedStateVersion: game.room.stateVersion })).ok).toBe(true)
  })

  it('rejects polling without same-origin proof or a valid admin cookie', async () => {
    const game = await fixture(false, true)
    const cookie = await game.unlock()
    for (const fetchSite of [undefined, 'same-site', 'cross-site']) {
      const host = await game.client(null, cookie, 'polling', fetchSite)
      expect(await emit(host, 'host:connect', { code: game.room.code, hostToken: game.hostToken }))
        .toMatchObject({ ok: false, code: 'admin_auth_required' })
    }
    const guest = await game.client(null, undefined, 'polling', 'same-origin')
    expect(await emit(guest, 'host:connect', { code: game.room.code, hostToken: game.hostToken }))
      .toMatchObject({ ok: false, code: 'admin_auth_required' })
    await expect(game.client('https://other.example', cookie, 'polling', 'same-origin')).rejects.toBeDefined()
  })

  it('requires both admin unlock and room token while public watching and joining remain available', async () => {
    const game = await fixture(false, true)
    const guest = await game.client()
    expect(await emit(guest, 'host:connect', { code: game.room.code, hostToken: game.hostToken }))
      .toMatchObject({ ok: false, code: 'admin_auth_required' })
    expect((await emit(guest, 'room:watch', { code: game.room.code })).ok).toBe(true)
    expect((await emit(guest, 'player:join', { code: game.room.code, nickname: 'Player' })).ok).toBe(true)
    const cookie = await game.unlock()
    const host = await game.client('https://trivia.example', cookie)
    expect((await emit(host, 'host:connect', { code: game.room.code, hostToken: 'invalid' })).ok).toBe(false)
    expect((await emit(host, 'host:connect', { code: game.room.code, hostToken: game.hostToken })).ok).toBe(true)
    const tampered = await game.client('https://trivia.example', '__Host-friends-trivia-admin=invalid')
    expect(await emit(tampered, 'host:connect', { code: game.room.code, hostToken: game.hostToken }))
      .toMatchObject({ ok: false, code: 'admin_auth_required' })
  })

  it('locks idle host sockets at expiry and stops private publication without disconnecting players', async () => {
    const game = await fixture(false, true)
    const cookie = await game.unlock()
    const read = game.auth!.read
    vi.spyOn(game.auth!, 'read').mockImplementation(headers => {
      const session = read(headers)
      return session ? { ...session, expiresAt: Date.now() + 150 } : null
    })
    const host = await game.client('https://trivia.example', cookie)
    const locked = new Promise<void>(resolve => host.once('admin:locked', resolve))
    expect((await emit(host, 'host:connect', { code: game.room.code, hostToken: game.hostToken })).ok).toBe(true)
    await locked
    const snapshot = vi.fn(), requests = vi.fn()
    host.on('host:snapshot', snapshot)
    host.on('host:recovery-requests', requests)
    game.engine.emit('hostUpdated', game.room.id)
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(snapshot).not.toHaveBeenCalled()
    expect(requests).not.toHaveBeenCalled()
    expect(await emit(host, 'host:connect', { code: game.room.code, hostToken: game.hostToken }))
      .toMatchObject({ ok: false, code: 'admin_auth_required' })
    expect((await emit(host, 'room:watch', { code: game.room.code })).ok).toBe(true)
  })

  it('fences queued commands after browser logout and cannot reuse the old host connection', async () => {
    const game = await fixture(false, true)
    const cookie = await game.unlock()
    const host = await game.client('https://trivia.example', cookie)
    await emit(host, 'host:connect', { code: game.room.code, hostToken: game.hostToken })
    await new Promise(resolve => setTimeout(resolve, 100))
    let release!: () => void
    let started!: () => void
    const ready = new Promise<void>(resolve => { started = resolve })
    const gate = new Promise<void>(resolve => { release = resolve })
    const blocker = game.engine.runRoom(game.room.id, async () => { started(); await gate })
    await ready
    const queued = vi.spyOn(game.engine, 'runRoom')
    const command = emit(host, 'host:command', { command: 'start' })
    try {
      await vi.waitFor(() => expect(queued).toHaveBeenCalled())
      const response = await game.app.inject({
        method: 'POST', url: '/api/admin/lock', headers: { origin: 'https://trivia.example', cookie },
      })
      expect(response.statusCode).toBe(204)
    } finally { release() }
    await blocker
    expect(await command).toMatchObject({ ok: false, code: 'admin_auth_required' })
    expect((await game.rooms.getById(game.room.id))?.state.phase).toBe('LOBBY')
    expect(await emit(host, 'host:recovery-decision', { recoveryId: 'old', approved: true }))
      .toMatchObject({ ok: false, code: 'admin_auth_required' })
    expect(await emit(host, 'host:connect', { code: game.room.code, hostToken: game.hostToken }))
      .toMatchObject({ ok: false, code: 'admin_auth_required' })
  })

  it('detects lost membership and rejects unauthenticated, replaced-generation, and unowned cursors', async () => {
    const game = await fixture()
    const client = await game.client()
    let snapshot: PlayerSnapshot | undefined
    client.on('room:snapshot', next => { snapshot = next })
    const joined = (await emit<Joined>(client, 'player:join', { code: game.room.code, nickname: 'Player' })).data!
    await vi.waitFor(() => expect(snapshot).toBeDefined())
    const cursor = () => ({ roomGeneration: snapshot!.roomGeneration,
      stateVersion: snapshot!.stateVersion, snapshotSequence: snapshot!.snapshotSequence })
    const server = game.server.sockets.sockets.get(client.id!)!
    await server.leave(`room:${game.room.id}`)
    expect((await emit(client, 'player:sync', cursor())).data).toEqual({ inSync: false })
    const restored = await emit<PlayerSnapshot>(client, 'player:reconnect', {
      code: game.room.code, playerId: joined.playerId, reconnectToken: joined.reconnectToken,
    })
    expect(restored.ok).toBe(true)
    expect(server.rooms.has(`room:${game.room.id}`)).toBe(true)
    await new Promise(resolve => setTimeout(resolve, 260))
    expect((await emit(client, 'player:sync', cursor())).data).toEqual({ inSync: true })
    await new Promise(resolve => setTimeout(resolve, 260))
    expect((await emit(client, 'player:sync', { ...cursor(), roomGeneration: 'replaced' })).data).toEqual({ inSync: false })
    await new Promise(resolve => setTimeout(resolve, 260))
    const playerId = server.data.playerId
    server.data.playerId = 'not-owner'
    expect((await emit(client, 'player:sync', cursor())).data).toEqual({ inSync: false })
    server.data.playerId = playerId
    const anonymous = await game.client()
    expect((await emit(anonymous, 'player:sync', cursor())).data).toEqual({ inSync: false })
  })

  it('checks 50 player cursors without SDK reads, snapshots, writes, or public private-receipt data', async () => {
    const game = await fixture(true)
    const players: Array<{ socket: Socket; snapshot: PlayerSnapshot }> = []
    for (let i = 0; i < 50; i++) {
      const socket = await game.client()
      const joined = await emit<Joined>(socket, 'player:join', { code: game.room.code, nickname: `Player ${i}` })
      const player = { socket, snapshot: joined.data!.snapshot }
      socket.on('room:snapshot', next => { player.snapshot = next })
      players.push(player)
    }
    await vi.waitFor(() => expect(players.every(player => player.snapshot.players.length === 50)).toBe(true))
    await new Promise(resolve => setTimeout(resolve, 100))
    const access = (game.rooms.store as CosmosRooms).access
    const read = vi.spyOn(access, 'read'), query = vi.spyOn(access, 'query'), batch = vi.spyOn(access, 'batch')
    const snapshots = vi.spyOn(game.engine, 'snapshotPair')
    const publicSnapshot = vi.spyOn(game.engine, 'publicSnapshot'), hostSnapshot = vi.spyOn(game.engine, 'hostSnapshot')
    const broadcast = vi.fn()
    for (const player of players) player.socket.on('room:snapshot', broadcast)
    const responses = await Promise.all(players.map(player => emit<{ inSync: boolean }>(player.socket, 'player:sync', {
      roomGeneration: player.snapshot.roomGeneration, stateVersion: player.snapshot.stateVersion,
      snapshotSequence: player.snapshot.snapshotSequence,
    })))
    expect(responses.every(response => response.ok && response.data?.inSync)).toBe(true)
    await new Promise(resolve => setTimeout(resolve, 260))
    const player = players[0]!
    const stale = await emit<{ inSync: boolean }>(player.socket, 'player:sync', {
      roomGeneration: player.snapshot.roomGeneration, stateVersion: player.snapshot.stateVersion, snapshotSequence: 0,
    })
    expect(stale.data).toEqual({ inSync: false })
    expect(read).not.toHaveBeenCalled()
    expect(query).not.toHaveBeenCalled()
    expect(batch).not.toHaveBeenCalled()
    expect(snapshots).not.toHaveBeenCalled()
    expect(publicSnapshot).not.toHaveBeenCalled()
    expect(hostSnapshot).not.toHaveBeenCalled()
    expect(broadcast).not.toHaveBeenCalled()
    expect(responses[0]!.data).toEqual({ inSync: true })
    expect(player.snapshot).not.toHaveProperty('ownSubmission')
  })

  it('builds no command snapshot and releases only a minimal committed receipt before the authoritative broadcast', async () => {
    const game = await fixture(true)
    const guest = await game.client()
    await emit(guest, 'player:join', { code: game.room.code, nickname: 'Alex' })
    const host = await game.client()
    await emit(host, 'host:connect', { code: game.room.code, hostToken: game.hostToken })
    await new Promise(resolve => setTimeout(resolve, 150))
    const snapshots: PlayerSnapshot[] = []
    host.on('host:snapshot', snapshot => snapshots.push(snapshot))
    const builds = vi.spyOn(game.engine, 'snapshotPair')
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const commit = game.rooms.store.commit.bind(game.rooms.store)
    const commits = vi.spyOn(game.rooms.store, 'commit').mockImplementationOnce(async command => {
      await gate
      return commit(command)
    })
    let acknowledged = false
    const pending = emit<ReturnType<GameEngine['commandReceipt']>>(host, 'host:command', {
      command: 'start', expectedRoomGeneration: game.room.ref.generation, expectedAttempt: 0, expectedWindow: 0,
    })
      .then(result => { acknowledged = true; return result })
    try {
      await vi.waitFor(() => expect(commits).toHaveBeenCalledTimes(1))
      await new Promise(resolve => setTimeout(resolve, 80))
      expect(acknowledged).toBe(false)
      expect(builds).not.toHaveBeenCalled()
      expect(snapshots).toHaveLength(0)
    } finally { release() }
    const result = await pending
    expect(result.ok).toBe(true)
    expect(Object.keys(result.data!).sort()).toEqual(['phase', 'roomGeneration', 'snapshotSequence', 'stateVersion'])
    expect(result.data!.stateVersion).toBe((await game.rooms.getById(game.room.id))!.stateVersion)
    await vi.waitFor(() => expect(snapshots).toHaveLength(1))
    expect(builds).toHaveBeenCalledTimes(1)
    expect(snapshots[0]!.snapshotSequence).toBeGreaterThan(result.data!.snapshotSequence)
  })

  it('does not acknowledge or publish a rejected host mutation as successful', async () => {
    const game = await fixture()
    const guest = await game.client()
    await emit(guest, 'player:join', { code: game.room.code, nickname: 'Alex' })
    const host = await game.client()
    await emit(host, 'host:connect', { code: game.room.code, hostToken: game.hostToken })
    await new Promise(resolve => setTimeout(resolve, 150))
    const receipt = vi.spyOn(game.engine, 'commandReceipt')
    const snapshots = vi.fn()
    host.on('host:snapshot', snapshots)
    vi.spyOn(game.rooms.store, 'commit').mockRejectedValueOnce(new Error('Storage unavailable'))
    expect((await emit(host, 'host:command', { command: 'start' })).ok).toBe(false)
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(receipt).not.toHaveBeenCalled()
    expect(snapshots).not.toHaveBeenCalled()
    expect((await game.rooms.getById(game.room.id))!.state.phase).toBe('LOBBY')
  })

  it.each([false, true])('orders committed answers by tap without changing receipt times (cloud: %s)', async cloud => {
    const game = await fixture(cloud)
    const first = await game.client(), second = await game.client()
    const code = game.room.code
    expect((await emit(first, 'player:clock', {})).ok).toBe(false)
    const a = (await emit<Joined>(first, 'player:join', { code, nickname: 'One' })).data!
    const b = (await emit<Joined>(second, 'player:join', { code, nickname: 'Two' })).data!
    const room = await game.engine.selectClue(await game.engine.startGame(game.room), game.clueId)
    const opened = Date.parse(room.state.startedAt!)
    const clock = await emit<number>(second, 'player:clock', {})
    expect(clock.data).toBeGreaterThanOrEqual(opened)
    const context = { expectedRoomGeneration: room.ref.generation, expectedAttempt: room.state.attempt,
      expectedWindow: room.state.window, answer: 50 }
    await vi.waitFor(() => expect(Date.now()).toBeGreaterThan(opened))
    const one = await emit(first, 'player:answer', { ...context, tappedAtMs: opened + 1 })
    expect(one.ok).toBe(true)
    expect((await game.engine.answerProgressSnapshot(room)).answeredPlayerIds).toEqual([a.playerId])
    const two = await emit(second, 'player:answer', { ...context, tappedAtMs: opened })
    expect(two.ok).toBe(true)
    expect((await game.engine.answerProgressSnapshot(room)).answeredPlayerIds).toEqual([b.playerId, a.playerId])
    const pair = await game.engine.snapshotPair(room)
    expect(pair.public.answeredPlayerIds).toEqual([b.playerId, a.playerId])
    expect(pair.host?.submissions).toContainEqual({ playerId: b.playerId, receivedAt: two.data!.receivedAt,
      elapsedMs: Date.parse(two.data!.receivedAt!) - opened })
    expect(JSON.stringify(pair)).not.toContain('tappedAtMs')
  })
  it('publishes saved names without waiting for the host board read', async () => {
    const game = await fixture()
    const guest = await game.client(), host = await game.client(), display = await game.client()
    const code = game.room.code
    const joined = (await emit<Joined>(guest, 'player:join', { code, nickname: 'Alex' })).data!
    await emit(host, 'host:connect', { code, hostToken: game.hostToken })
    await emit(display, 'room:watch', { code })
    const room = await game.engine.selectClue(await game.engine.startGame(game.room), game.clueId)
    await new Promise(resolve => setTimeout(resolve, 150))
    const board = game.rooms.store.board.bind(game.rooms.store)
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    vi.spyOn(game.rooms.store, 'board').mockImplementationOnce(async ref => { await gate; return board(ref) })
    const progress = vi.fn(), snapshots = vi.fn()
    display.on('room:answer-progress', progress)
    host.on('host:snapshot', snapshots)
    try {
      expect((await emit(guest, 'player:answer', { answer: 50, expectedStateVersion: room.stateVersion })).ok).toBe(true)
      await vi.waitFor(() => expect(progress).toHaveBeenCalledWith(expect.objectContaining({ answeredPlayerIds: [joined.playerId] })))
      expect(snapshots).not.toHaveBeenCalled()
    } finally { release() }
    await vi.waitFor(() => expect(snapshots).toHaveBeenCalledTimes(1))
  })
  it('publishes small coalesced progress for 50 players without a host or per-viewer board reads', async () => {
    const game = await fixture(true)
    const players = await Promise.all(Array.from({ length: 50 }, () => game.client()))
    for (const [index, player] of players.entries())
      expect((await emit(player, 'player:join', { code: game.room.code, nickname: `Player ${index}` })).ok).toBe(true)
    const watcher = await game.client()
    await emit(watcher, 'room:watch', { code: game.room.code })
    let room = await game.engine.startGame(game.room)
    room = await game.engine.selectClue(room, game.clueId)
    await new Promise((resolve) => setTimeout(resolve, 150))
    const progress: Array<{ answerProgress: { answered: number; total: number }; answeredPlayerIds: string[] }> = []
    const fullSnapshots: unknown[] = []
    watcher.on('room:answer-progress', (next) => progress.push(next))
    watcher.on('room:snapshot', (next) => fullSnapshots.push(next))
    const boardReads = vi.spyOn(game.rooms.store, 'board')
    const submissionReads = vi.spyOn(game.rooms.store, 'submissions')
    const answers = await Promise.all(players.map((player) =>
      emit(player, 'player:answer', { answer: 50,
        expectedRoomGeneration: room.ref.generation, expectedAttempt: room.state.attempt,
        expectedWindow: room.state.window })))
    expect(answers.filter(({ ok }) => !ok)).toEqual([])
    await vi.waitFor(() => expect(progress.at(-1)?.answerProgress).toEqual({ answered: 50, total: 50 }))
    expect(fullSnapshots).toHaveLength(0)
    expect(boardReads).not.toHaveBeenCalled()
    expect(submissionReads.mock.calls.length).toBeLessThan(10)
    expect(progress.length).toBeLessThan(10)
    for (const next of progress) {
      expect(Object.keys(next).sort()).toEqual([
        'answerProgress', 'answeredPlayerIds', 'attempt', 'clueId', 'code', 'phase',
        'roomGeneration', 'snapshotSequence', 'stateVersion', 'window',
      ])
      expect(new Set(next.answeredPlayerIds).size).toBe(next.answerProgress.answered)
    }
    expect(progress.at(-1)?.answeredPlayerIds).toHaveLength(50)
    expect((await game.engine.publicSnapshot(room)).phase).toBe('ACCEPTING_ANSWERS')
  }, 20000)
  it('shares reconnects still executing on the server instead of queuing another mutation', async () => {
    const game = await fixture()
    const original = await game.client()
    const joined = (await emit<Joined>(original, 'player:join', { code: game.room.code, nickname: 'Alex' })).data!
    original.disconnect(); await disconnected(game, joined.playerId)
    const returning = await game.client()
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const commit = game.rooms.store.commit.bind(game.rooms.store)
    const commits = vi.spyOn(game.rooms.store, 'commit').mockImplementationOnce(async (command) => {
      await gate; return commit(command)
    })
    const payload = { code: game.room.code, playerId: joined.playerId, reconnectToken: joined.reconnectToken }
    const first = emit<PlayerSnapshot>(returning, 'player:reconnect', payload)
    await vi.waitFor(() => expect(commits).toHaveBeenCalledTimes(1))
    const second = emit<PlayerSnapshot>(returning, 'player:reconnect', payload)
    await new Promise((resolve) => setTimeout(resolve, 50))
    release()
    const results = await Promise.all([first, second])
    expect(results.every((result) => result.ok)).toBe(true)
    expect(commits).toHaveBeenCalledTimes(1)
    expect(results[0]!.data).toEqual(results[1]!.data)
  })
  it('releases an old seat when the same socket switches identities', async () => {
    const game = await fixture()
    const guest = await game.client()
    const first = (await emit<Joined>(guest, 'player:join', { code: game.room.code, nickname: 'Alex' })).data!
    await new Promise((resolve) => setTimeout(resolve, 1000))
    const second = (await emit<Joined>(guest, 'player:join', { code: game.room.code, nickname: 'Sam' })).data!
    await disconnected(game, first.playerId)
    expect((await game.rooms.scores(game.room.id)).find(({ playerId }) => playerId === second.playerId)?.connected).toBe(true)
    const returning = await game.client()
    expect((await emit(returning, 'player:reconnect', {
      code: game.room.code, playerId: first.playerId, reconnectToken: first.reconnectToken,
    })).ok).toBe(true)
    guest.disconnect()
    await disconnected(game, second.playerId)
    expect((await game.rooms.scores(game.room.id)).find(({ playerId }) => playerId === first.playerId)?.connected).toBe(true)
  })

  it('allows only the requester to cancel and rejects approval of a canceled request', async () => {
    const game = await fixture()
    const original = await game.client()
    const joined = (await emit<Joined>(original, 'player:join', { code: game.room.code, nickname: 'Alex' })).data!
    original.disconnect(); await disconnected(game, joined.playerId)
    const requester = await game.client(), other = await game.client(), host = await game.client()
    await emit(host, 'host:connect', { code: game.room.code, hostToken: game.hostToken })
    const requested = (await emit<Recovery>(requester, 'player:recover-request', {
      code: game.room.code, nickname: 'Alex', expectedRoomGeneration: game.room.ref.generation,
    })).data!
    await emit(other, 'player:recovery-cancel', { recoveryId: requested.id })
    expect((await emit<Recovery>(requester, 'player:recovery-status', { recoveryId: requested.id })).data?.status).toBe('pending')
    await emit(requester, 'player:recovery-cancel', { recoveryId: requested.id })
    expect((await emit(host, 'host:recovery-decision', {
      recoveryId: requested.id, approved: true, expectedRoomGeneration: game.room.ref.generation,
    })).ok).toBe(false)
    expect((await game.rooms.reconnect(game.room, joined.playerId, joined.reconnectToken))?.id).toBe(joined.playerId)
  })

  it('releases snapshot pending state after failure so later updates still broadcast', async () => {
    const game = await fixture()
    const guest = await game.client()
    await emit(guest, 'room:watch', { code: game.room.code })
    const pair = vi.spyOn(game.engine, 'snapshotPair').mockRejectedValueOnce(new Error('Temporary read failure'))
    const snapshots: PlayerSnapshot[] = []
    guest.on('room:snapshot', (snapshot: PlayerSnapshot) => snapshots.push(snapshot))
    game.engine.emit('roomUpdated', game.room.id)
    await vi.waitFor(() => expect(pair).toHaveBeenCalledTimes(1))
    game.engine.emit('roomUpdated', game.room.id)
    await vi.waitFor(() => expect(snapshots.length).toBe(1))
    expect(pair).toHaveBeenCalledTimes(2)
  })
  it('keeps all original seats through a concurrent 50-client disconnect/reconnect burst', async () => {
    const game = await fixture()
    const sockets = await Promise.all(Array.from({ length: 50 }, () => game.client()))
    const joined = await Promise.all(sockets.map((socket, index) =>
      emit<Joined>(socket, 'player:join', { code: game.room.code, nickname: `Player ${index}` })))
    expect(joined.every((result) => result.ok)).toBe(true)
    for (const socket of sockets) socket.disconnect()
    await vi.waitFor(async () => expect((await game.rooms.scores(game.room.id)).every((player) => !player.connected)).toBe(true))
    const reconnected = await Promise.all(Array.from({ length: 50 }, () => game.client()))
    const results = await Promise.all(reconnected.map((socket, index) =>
      emit<PlayerSnapshot>(socket, 'player:reconnect', { code: game.room.code,
        playerId: joined[index]!.data!.playerId, reconnectToken: joined[index]!.data!.reconnectToken })))
    expect(results.every((result) => result.ok)).toBe(true)
    const roster = await game.rooms.scores(game.room.id)
    expect(roster.map(({ playerId }) => playerId).sort()).toEqual(joined.map((result) => result.data!.playerId).sort())
    expect(roster.every((player) => player.connected)).toBe(true)
  }, 15_000)
  it('reconnects the original seat with a private current-answer receipt and blocks connected-seat takeover', async () => {
    const game = await fixture()
    const original = await game.client()
    const joined = (await emit<Joined>(original, 'player:join', { code: game.room.code, nickname: 'Alex', avatarId: 'F1' })).data!
    const other = await game.client()
    expect(await emit(other, 'player:reconnect', { code: game.room.code, playerId: joined.playerId, reconnectToken: joined.reconnectToken }))
      .toMatchObject({ ok: false, code: 'seat_connected' })
    let room = await game.engine.startGame(game.room)
    room = await game.engine.selectClue(room, game.clueId)
    await game.engine.submitAnswer(room, joined.playerId, 50)
    original.disconnect(); await disconnected(game, joined.playerId)
    const watcher = await game.client()
    await emit(watcher, 'room:watch', { code: game.room.code })
    const publicSnapshots: PlayerSnapshot[] = []
    watcher.on('room:snapshot', (snapshot: PlayerSnapshot) => publicSnapshots.push(snapshot))
    const restored = await emit<PlayerSnapshot>(other, 'player:reconnect', {
      code: game.room.code, playerId: joined.playerId, reconnectToken: joined.reconnectToken,
    })
    expect(restored.data?.players[0]?.avatarId).toBe('F1')
    expect(restored).toMatchObject({ ok: true, data: { ownSubmission: {
      clueId: game.clueId, attempt: room.state.attempt, window: room.state.window, roomGeneration: room.ref.generation,
    } } })
    await vi.waitFor(() => expect(publicSnapshots.length).toBeGreaterThan(0))
    expect(publicSnapshots.every((snapshot) => !snapshot.ownSubmission)).toBe(true)
    expect((await game.rooms.scores(game.room.id))[0]?.connected).toBe(true)
  })

  it('approves a same-name Cosmos seat at capacity with joining locked and keeps credentials private', async () => {
    const game = await fixture(true)
    const original = await game.client()
    const joined = (await emit<Joined>(original, 'player:join', { code: game.room.code, nickname: 'Alex', avatarId: 'A1' })).data!
    for (let index = 1; index < 50; index++) await game.rooms.join(game.room, `Player ${index}`)
    await game.engine.adjustScore(game.room, joined.playerId, 123, 'Existing score')
    await game.rooms.setJoiningLocked(game.room.id, true)
    original.disconnect(); await disconnected(game, joined.playerId)
    const host = await game.client()
    await emit(host, 'host:connect', { code: game.room.code, hostToken: game.hostToken })
    const requester = await game.client(), viewer = await game.client()
    await emit(requester, 'room:watch', { code: game.room.code })
    await emit(viewer, 'room:watch', { code: game.room.code })
    const leaked = vi.fn()
    viewer.on('host:recovery-requests', leaked)
    host.on('player:recovery-approved', leaked)
    viewer.on('player:recovery-approved', leaked)
    const pending: Recovery[][] = []
    host.on('host:recovery-requests', (requests: Recovery[]) => pending.push(requests))
    const requested = await emit<Recovery>(requester, 'player:recover-request', {
      code: game.room.code, nickname: '  ALEX ', expectedRoomGeneration: game.room.ref.generation,
    })
    expect(requested).toMatchObject({ ok: true, data: { nickname: 'Alex', status: 'pending' } })
    await vi.waitFor(() => expect(pending.at(-1)).toMatchObject([{ id: requested.data!.id }]))
    expect((await emit(viewer, 'player:recovery-status', { recoveryId: requested.data!.id })).ok).toBe(false)
    expect((await emit(viewer, 'host:recovery-decision', {
      recoveryId: requested.data!.id, approved: true, expectedRoomGeneration: game.room.ref.generation,
    })).ok).toBe(false)
    const approved: Approved[] = []
    requester.on('player:recovery-approved', (result: Approved) => approved.push(result))
    const commits = vi.spyOn(game.rooms.store, 'commit')
    const decision = { recoveryId: requested.data!.id, approved: true, expectedRoomGeneration: game.room.ref.generation }
    expect((await emit(host, 'host:recovery-decision', decision)).ok).toBe(true)
    expect((await emit(host, 'host:recovery-decision', decision)).ok).toBe(true)
    await vi.waitFor(() => expect(approved.length).toBe(2))
    expect(approved[0]).toMatchObject({ playerId: joined.playerId, nickname: 'Alex' })
    expect(approved[0]!.snapshot.players.find(p => p.playerId === joined.playerId)?.avatarId).toBe('A1')
    expect(approved[0]!.reconnectToken).not.toBe(joined.reconnectToken)
    expect(approved[1]!.reconnectToken).toBe(approved[0]!.reconnectToken)
    expect(commits.mock.calls.filter(([command]) => command.change.kind === 'recover')).toHaveLength(1)
    expect(leaked).not.toHaveBeenCalled()
    expect(await game.rooms.scores(game.room.id)).toHaveLength(50)
    expect((await game.rooms.scores(game.room.id))[0]).toMatchObject({ playerId: joined.playerId, score: 123, connected: true })
    expect(await game.rooms.reconnect(game.room, joined.playerId, joined.reconnectToken)).toBeUndefined()
    expect(pending.at(-1)).toEqual([])
    await game.engine.endSession((await game.rooms.getById(game.room.id))!)
    expect(await emit(host, 'host:recovery-decision', decision)).toMatchObject({ ok: false, code: 'room_ended' })
  })

  it('declines recovery and rechecks kicked and ended seats before approval', async () => {
    const game = await fixture()
    const original = await game.client()
    const joined = (await emit<Joined>(original, 'player:join', { code: game.room.code, nickname: 'Alex' })).data!
    const requester = await game.client(), host = await game.client()
    await emit(host, 'host:connect', { code: game.room.code, hostToken: game.hostToken })
    const payload = { code: game.room.code, nickname: 'Alex', expectedRoomGeneration: game.room.ref.generation }
    expect(await emit(requester, 'player:recover-request', payload)).toMatchObject({ ok: false, code: 'seat_connected' })
    original.disconnect(); await disconnected(game, joined.playerId)
    await new Promise((resolve) => setTimeout(resolve, 1000))
    const request = (await emit<Recovery>(requester, 'player:recover-request', payload)).data!
    const states: Recovery[] = []
    requester.on('player:recovery-state', (state: Recovery) => states.push(state))
    expect((await emit(host, 'host:recovery-decision', {
      recoveryId: request.id, approved: false, expectedRoomGeneration: game.room.ref.generation,
    })).ok).toBe(true)
    await vi.waitFor(() => expect(states.at(-1)?.status).toBe('declined'))
    await new Promise((resolve) => setTimeout(resolve, 1000))
    const second = (await emit<Recovery>(requester, 'player:recover-request', payload)).data!
    await game.rooms.kickPlayer(game.room.id, joined.playerId)
    expect((await emit(host, 'host:recovery-decision', {
      recoveryId: second.id, approved: true, expectedRoomGeneration: game.room.ref.generation,
    })).ok).toBe(false)
    const ended = await game.engine.endSession(game.room)
    expect(ended.status).toBe('abandoned')
    const fresh = await game.client()
    expect(await emit(fresh, 'player:recover-request', payload)).toMatchObject({ ok: false, code: 'room_ended' })
  })

  it('expires requests without changing the original seat or token', async () => {
    const game = await fixture()
    const original = await game.client()
    const joined = (await emit<Joined>(original, 'player:join', { code: game.room.code, nickname: 'Alex' })).data!
    original.disconnect(); await disconnected(game, joined.playerId)
    const requester = await game.client()
    const timeout = globalThis.setTimeout
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) =>
      timeout(() => callback(...args), delay === 120_000 ? 30 : delay)) as typeof setTimeout)
    const states: Recovery[] = []
    requester.on('player:recovery-state', (state: Recovery) => states.push(state))
    const requested = (await emit<Recovery>(requester, 'player:recover-request', {
      code: game.room.code, nickname: 'Alex', expectedRoomGeneration: game.room.ref.generation,
    })).data!
    await vi.waitFor(() => expect(states.at(-1)?.status).toBe('expired'))
    expect((await emit(requester, 'player:recovery-status', { recoveryId: requested.id })).ok).toBe(false)
    expect((await game.rooms.reconnect(game.room, joined.playerId, joined.reconnectToken))?.id).toBe(joined.playerId)
  })

  it('does not hand off or orphan a seat when the requester disconnects during commit', async () => {
    const game = await fixture()
    const original = await game.client()
    const joined = (await emit<Joined>(original, 'player:join', { code: game.room.code, nickname: 'Alex' })).data!
    original.disconnect(); await disconnected(game, joined.playerId)
    const requester = await game.client(), host = await game.client()
    await emit(host, 'host:connect', { code: game.room.code, hostToken: game.hostToken })
    const requested = (await emit<Recovery>(requester, 'player:recover-request', {
      code: game.room.code, nickname: 'Alex', expectedRoomGeneration: game.room.ref.generation,
    })).data!
    let release!: () => void, started = false
    const gate = new Promise<void>((resolve) => { release = resolve })
    const commit = game.rooms.store.commit.bind(game.rooms.store)
    vi.spyOn(game.rooms.store, 'commit').mockImplementationOnce(async (command) => {
      started = true; await gate; return commit(command)
    })
    const approved = vi.fn()
    requester.on('player:recovery-approved', approved)
    const decision = emit(host, 'host:recovery-decision', {
      recoveryId: requested.id, approved: true, expectedRoomGeneration: game.room.ref.generation,
    })
    await vi.waitFor(() => expect(started).toBe(true))
    const requests: Recovery[][] = []
    host.on('host:recovery-requests', (pending: Recovery[]) => requests.push(pending))
    requester.disconnect()
    await vi.waitFor(() => expect(requests.at(-1)).toEqual([]))
    release(); await decision
    await disconnected(game, joined.playerId)
    expect(approved).not.toHaveBeenCalled()
    expect(await game.rooms.scores(game.room.id)).toHaveLength(1)
    const fresh = await game.client()
    expect((await emit(fresh, 'player:recover-request', {
      code: game.room.code, nickname: 'Alex', expectedRoomGeneration: game.room.ref.generation,
    })).ok).toBe(true)
  })

  it('never delivers rotated credentials after a failed persistence operation', async () => {
    const game = await fixture()
    const original = await game.client()
    const joined = (await emit<Joined>(original, 'player:join', { code: game.room.code, nickname: 'Alex' })).data!
    original.disconnect(); await disconnected(game, joined.playerId)
    const requester = await game.client(), host = await game.client()
    await emit(host, 'host:connect', { code: game.room.code, hostToken: game.hostToken })
    const requested = (await emit<Recovery>(requester, 'player:recover-request', {
      code: game.room.code, nickname: 'Alex', expectedRoomGeneration: game.room.ref.generation,
    })).data!
    const approved = vi.fn()
    requester.on('player:recovery-approved', approved)
    vi.spyOn(game.rooms.store, 'commit').mockRejectedValueOnce(new Error('Storage unavailable'))
    expect((await emit(host, 'host:recovery-decision', {
      recoveryId: requested.id, approved: true, expectedRoomGeneration: game.room.ref.generation,
    })).ok).toBe(false)
    expect(approved).not.toHaveBeenCalled()
    expect((await game.rooms.reconnect(game.room, joined.playerId, joined.reconnectToken))?.id).toBe(joined.playerId)
  })

  it('coalesces queued and in-flight snapshots and still publishes the latest presence', async () => {
    const game = await fixture()
    const guest = await game.client(), host = await game.client()
    const joined = (await emit<Joined>(guest, 'player:join', { code: game.room.code, nickname: 'Alex' })).data!
    await emit(host, 'host:connect', { code: game.room.code, hostToken: game.hostToken })
    await new Promise((resolve) => setTimeout(resolve, 100))
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const pair = game.engine.snapshotPair.bind(game.engine)
    const builds = vi.spyOn(game.engine, 'snapshotPair').mockImplementationOnce(async (...args) => {
      await gate; return pair(...args)
    })
    const publicBuilds = vi.spyOn(game.engine, 'publicSnapshot')
    const snapshots: PlayerSnapshot[] = []
    guest.on('room:snapshot', (snapshot: PlayerSnapshot) => snapshots.push(snapshot))
    for (let index = 0; index < 50; index++) game.engine.emit('hostUpdated', game.room.id)
    await vi.waitFor(() => expect(builds).toHaveBeenCalledTimes(1))
    const change = game.engine.runRoom(game.room.id, async () => {
      await game.rooms.setConnected(joined.playerId, false)
      game.engine.afterCommit(() => game.engine.emit('roomUpdated', game.room.id))
    })
    for (let index = 0; index < 50; index++) {
      game.engine.emit('roomUpdated', game.room.id)
      game.engine.emit('hostUpdated', game.room.id)
    }
    release(); await change
    await vi.waitFor(() => expect(snapshots.at(-1)?.players[0]?.connected).toBe(false))
    expect(builds).toHaveBeenCalledTimes(2)
    expect(publicBuilds).not.toHaveBeenCalled()
    expect(snapshots.at(-1)?.ownSubmission).toBeUndefined()
  })
  it('rejects cross-origin WebSocket connections before they join a room', async () => {
    const game = await fixture()
    await expect(game.client('https://unrelated.example')).rejects.toThrow()
    const guest = await game.client()
    expect((await emit(guest, 'room:watch', { code: game.room.code })).ok).toBe(true)
  })

  it('acknowledges malformed mutation payloads without crashing the connection', async () => {
    const game = await fixture()
    const guest = await game.client()
    await emit(guest, 'player:join', { code: game.room.code, nickname: 'Alex' })
    for (const event of ['player:answer', 'player:wager', 'player:special-vote', 'host:command']) {
      expect(await emit(guest, event, null)).toMatchObject({
        ok: false, error: expect.any(String),
      })
    }
    expect((await emit(guest, 'room:watch', { code: game.room.code })).ok).toBe(true)
  })

  it('allows public watching/joining, requires creator token and awaits committed host state', async () => {
    const game = await fixture()
    const guest = await game.client()
    expect((await emit(guest, 'room:watch', { code: game.room.code })).data?.phase).toBe('LOBBY')
    expect(await emit(guest, 'host:connect', { code: game.room.code })).toEqual({
      ok: false, error: 'Host authorization failed',
    })
    expect((await emit(guest, 'player:join', { code: game.room.code, nickname: 'Alex' })).ok).toBe(true)
    const host = await game.client()
    expect((await emit(host, 'host:connect', { code: game.room.code, hostToken: game.hostToken })).ok).toBe(true)
    const started = await emit(host, 'host:command', { command: 'start', expectedStateVersion: game.room.stateVersion })
    expect(started.data?.phase).toBe('BOARD')
    expect((await game.rooms.getById(game.room.id))!.stateVersion).toBe(started.data!.stateVersion)
  })

  it('turns asynchronous failures into acknowledgements and persists answer receipts', async () => {
    const game = await fixture()
    const guest = await game.client()
    await emit(guest, 'player:join', { code: game.room.code, nickname: 'Alex' })
    let room = await game.engine.startGame(game.room)
    room = await game.engine.selectClue(room, game.clueId)
    const accepted = await emit(guest, 'player:answer', { answer: 50, expectedStateVersion: room.stateVersion })
    expect(accepted.ok).toBe(true)
    expect(accepted.data?.receivedAt).toEqual(expect.any(String))
    const receipts = (await game.engine.hostSnapshot(room)).submissions
    expect(receipts).toHaveLength(1)
    await game.engine.closeAnswers(room)
    await new Promise((resolve) => setTimeout(resolve, 260))
    expect(await emit(guest, 'player:answer', { answer: 50, expectedStateVersion: room.stateVersion })).toEqual({
      ok: false, error: 'Room state changed; refresh and try again',
    })
    expect((await game.engine.hostSnapshot((await game.rooms.getById(room.id))!)).submissions).toHaveLength(1)
  })
  it('rejects old answer generations after reset and accepts the current window', async () => {
    const game = await fixture()
    const guest = await game.client()
    await emit(guest, 'player:join', { code: game.room.code, nickname: 'Alex' })
    let room = await game.engine.startGame(game.room)
    room = await game.engine.selectClue(room, game.clueId)
    const old = {
      expectedRoomGeneration: room.ref.generation, expectedAttempt: room.state.attempt,
      expectedWindow: room.state.window,
    }
    room = await game.engine.resetClue(room)
    expect(await emit(guest, 'player:answer', { answer: 50, ...old })).toEqual({
      ok: false, error: 'This question has changed; refresh and try again',
    })
    await new Promise((resolve) => setTimeout(resolve, 260))
    expect((await emit(guest, 'player:answer', {
      answer: 50, expectedRoomGeneration: room.ref.generation,
      expectedAttempt: room.state.attempt, expectedWindow: room.state.window,
    })).ok).toBe(true)
    expect((await game.engine.hostSnapshot(room)).submissions).toHaveLength(1)
  })
})
