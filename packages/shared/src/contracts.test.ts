import { describe, expect, it } from 'vitest'
import { ClientEventSchemas } from './socket.js'
import {
  ActivePublicClueSchema,
  ClueSchema,
  AnswerAcknowledgementSchema,
  DEFAULT_GAME_SETTINGS,
  GameSettingsSchema,
  ManifestClueSchema,
  PackManifestSchema,
  RelativeContentPathSchema,
  PriceSliderSchema,
} from './contracts.js'

it('accepts optional roster IDs, not image URLs or unknown picks', () => {
  const join = ClientEventSchemas['player:join']
  const player = { requestId: 'request-1', roomCode: 'ABCD', nickname: 'Alex' }
  expect(join.parse(player)).toEqual(player)
  expect(join.parse({ ...player, nickname: ' 1234567890 ' }).nickname).toBe('1234567890')
  expect(join.safeParse({ ...player, nickname: '12345678901' }).success).toBe(false)
  expect(join.parse({ ...player, avatarId: 'F1' }).avatarId).toBe('F1')
  for (const avatarId of ['I6', 'https://example.com/image', 'constructor', null, 1]) {
    expect(join.safeParse({ ...player, avatarId }).success).toBe(false)
  }
})

it('accepts only the editable lobby fields and a valid command context', () => {
  const edit = ClientEventSchemas['player:update-profile']
  const player = { requestId: 'request-1', expectedRoomGeneration: 'game', nickname: ' Alex ' }
  expect(edit.parse(player).nickname).toBe('Alex')
  expect(edit.parse({ ...player, avatarId: 'A1' }).avatarId).toBe('A1')
  for (const patch of [{ nickname: ' ' }, { nickname: 'x'.repeat(11) }, { playerId: 'other' },
    { teamName: 'Blue' }, { avatarId: 'unknown' }, { expectedRoomGeneration: '' }]) {
    expect(edit.safeParse({ ...player, ...patch }).success).toBe(false)
  }
})

const validManifest = {
  schemaVersion: 1,
  pack: {
    key: 'party-night',
    title: 'Party Night',
    categories: [
      {
        key: 'songs',
        title: 'Songs',
        position: 0,
        clues: [
          {
            key: 'song-100',
            type: 'MUSIC_MULTIPLE_CHOICE',
            boardValue: 100,
            position: 0,
            prompt: 'Name this song',
            media: { path: 'songs/example.mp3' },
            choices: [
              { id: 'a', label: 'First' },
              { id: 'b', label: 'Second' },
            ],
            correctChoiceId: 'a',
          },
        ],
      },
    ],
  },
} as const

describe('shared contract schemas', () => {
  it('preserves optional boolean price rules in authored and public slider contracts', () => {
    const slider = { min: 0, max: 100, step: 1 }
    const clue = { key: 'price', type: 'PRICE_SLIDER', boardValue: 100, position: 0,
      prompt: 'Price?', targetPrice: 10, slider }
    for (const allowOverbid of [undefined, true, false]) {
      expect(ManifestClueSchema.parse({ ...clue, config: { allowOverbid } }))
        .toMatchObject({ config: { allowOverbid } })
      expect(PriceSliderSchema.parse({ ...slider, allowOverbid })).toMatchObject({ ...slider, allowOverbid })
    }
    for (const allowOverbid of [null, 'false', 0, {}]) {
      expect(ManifestClueSchema.safeParse({ ...clue, config: { allowOverbid } }).success).toBe(false)
      expect(PriceSliderSchema.safeParse({ ...slider, allowOverbid }).success).toBe(false)
    }
  })
  it('preserves optional price reveal details without replacing the numeric target', () => {
    const clue = {
      key: 'price-100', type: 'PRICE_SLIDER', boardValue: 100, position: 0,
      prompt: 'What did it cost?', targetPrice: 0, slider: { min: 0, max: 100, step: 1 },
      config: { revealNotes: 'Free admission\nIncludes <strong>all</strong> exhibits' },
    }
    expect(ManifestClueSchema.parse(clue)).toMatchObject(clue)
    expect(ClueSchema.parse({ ...clue, id: 'clue', categoryId: 'category' })).toMatchObject(clue)
    for (const revealNotes of ['', ' \n ', 'a'.repeat(2000)]) {
      expect(ManifestClueSchema.parse({ ...clue, config: { revealNotes } }))
        .toMatchObject({ config: { revealNotes } })
    }
    for (const revealNotes of [null, 7, 'a'.repeat(2001)]) {
      expect(ManifestClueSchema.safeParse({ ...clue, config: { revealNotes } }).success).toBe(false)
    }
    expect(ManifestClueSchema.safeParse({ ...clue, targetPrice: undefined }).success).toBe(false)
  })
  it('supports Link on existing free-text clues and manifests without changing answer types', () => {
    const clue = {
      key: 'link-100', type: 'MUSIC_FREE_TEXT', boardValue: 100, position: 0,
      prompt: 'What connects these songs?', acceptedAnswers: ['Connection'],
      config: { link: { mediaAssetIds: ['one', 'two', 'three', 'four'], hintDelaySeconds: 10,
        revealNotes: 'First song - First artist\nSecond song - Second artist' } },
    }
    expect(ManifestClueSchema.parse(clue)).toMatchObject(clue)
    expect(ClueSchema.safeParse({ ...clue, id: 'clue', categoryId: 'category' }).success).toBe(true)
    for (const link of [
      { ...clue.config.link, mediaAssetIds: ['one', 'two', 'three', 'one'] },
      { ...clue.config.link, mediaAssetIds: ['one', 'two', 'three', null] },
      { ...clue.config.link, mediaAssetIds: ['one', 'two', 'three'] },
      { ...clue.config.link, hintDelaySeconds: 1.5 },
      { ...clue.config.link, hintDelaySeconds: Infinity },
      { ...clue.config.link, hintDelaySeconds: -1 },
      { ...clue.config.link, hintDelaySeconds: 301 },
      { ...clue.config.link, revealNotes: 7 },
      { ...clue.config.link, revealNotes: 'a'.repeat(2001) },
    ]) expect(ManifestClueSchema.safeParse({ ...clue, config: { link } }).success).toBe(false)
    expect(ManifestClueSchema.safeParse({ ...clue, type: 'PRICE_SLIDER' }).success).toBe(false)
    const publicClue = {
      id: 'clue', categoryId: 'category', type: 'MUSIC_FREE_TEXT', boardValue: 100,
      prompt: 'What connects these songs?', timerSeconds: 30, openedAtMs: null, deadlineMs: null,
      startOffsetSeconds: 0, playbackDurationSeconds: 30,
      link: { mediaUrls: ['https://example.com/one.mp3', null, 'https://example.com/three.mp3', null], hintVisible: false },
    }
    expect(ActivePublicClueSchema.parse(publicClue)).toEqual(publicClue)
    expect(ActivePublicClueSchema.parse({ ...publicClue, revealNotes: clue.config.link.revealNotes }))
      .toHaveProperty('revealNotes', clue.config.link.revealNotes)
    expect(ActivePublicClueSchema.safeParse({ ...publicClue, link: { ...publicClue.link, mediaUrls: [null] } }).success).toBe(false)
  })
  it('parses a manifest and supplies pragmatic defaults', () => {
    const manifest = PackManifestSchema.parse(validManifest)

    expect(manifest.pack.defaultSettings).toEqual(DEFAULT_GAME_SETTINGS)
    expect(manifest.pack.categories[0]?.clues[0]).toMatchObject({
      startOffsetSeconds: 0,
      playbackDurationSeconds: 30,
    })
  })

  it.each(['MUSIC_MULTIPLE_CHOICE', 'MUSIC_FREE_TEXT'] as const)('allows %s questions without media', (type) => {
    const answer = type === 'MUSIC_MULTIPLE_CHOICE'
      ? { choices: [{ id: 'a', label: 'Answer' }, { id: 'b', label: 'Other' }], correctChoiceId: 'a' }
      : { acceptedAnswers: ['Answer'] }
    expect(ManifestClueSchema.safeParse({
      key: 'text-only', type, boardValue: 100, position: 0, prompt: 'Which answer?', ...answer,
    }).success).toBe(true)
    const publicClue = {
      id: 'clue-1', categoryId: 'category-1', type, boardValue: 100, prompt: 'Which answer?',
      timerSeconds: 30, openedAtMs: null, deadlineMs: null,
      startOffsetSeconds: 0, playbackDurationSeconds: 30,
      ...(type === 'MUSIC_MULTIPLE_CHOICE' ? { choices: answer.choices } : {}),
    }
    expect(ActivePublicClueSchema.safeParse(publicClue).success).toBe(true)
    expect(ActivePublicClueSchema.safeParse({ ...publicClue, mediaUrl: 'invalid' }).success).toBe(false)
  })

  it('rejects a multiple-choice answer key that is not an option', () => {
    const invalid = {
      ...structuredClone(validManifest),
      pack: {
        ...structuredClone(validManifest.pack),
        categories: [
          {
            ...structuredClone(validManifest.pack.categories[0]),
            clues: [
              {
                ...structuredClone(validManifest.pack.categories[0].clues[0]),
                correctChoiceId: 'missing',
              },
            ],
          },
        ],
      },
    }

    expect(PackManifestSchema.safeParse(invalid).success).toBe(false)
  })

  it('rejects duplicate category positions and normalized free-text answers', () => {
    const invalid = {
      ...structuredClone(validManifest),
      pack: {
        ...structuredClone(validManifest.pack),
        categories: [
          structuredClone(validManifest.pack.categories[0]),
          {
            key: 'more-songs',
            title: 'More songs',
            position: 0,
            clues: [
              {
                key: 'free-100',
                type: 'MUSIC_FREE_TEXT',
                boardValue: 100,
                position: 0,
                prompt: 'Name it',
                media: { path: 'songs/example.mp3' },
                acceptedAnswers: ['Hello!', 'hello'],
              },
            ],
          },
        ],
      },
    }

    expect(PackManifestSchema.safeParse(invalid).success).toBe(false)
  })

  it('allows safe nested paths and rejects absolute or traversing paths', () => {
    expect(RelativeContentPathSchema.safeParse('songs/round-1/song.mp3').success).toBe(true)
    expect(RelativeContentPathSchema.safeParse('../secret.txt').success).toBe(false)
    expect(RelativeContentPathSchema.safeParse('songs\\..\\secret.txt').success).toBe(false)
    expect(RelativeContentPathSchema.safeParse('C:\\secret.txt').success).toBe(false)
  })

  it('does not allow the target price into a public price clue', () => {
    const result = ActivePublicClueSchema.safeParse({
      id: 'clue-1',
      categoryId: 'category-1',
      type: 'PRICE_SLIDER',
      boardValue: 500,
      prompt: 'How much?',
      timerSeconds: 30,
      openedAtMs: null,
      deadlineMs: null,
      slider: { min: 0, max: 100, step: 1 },
      targetPrice: 42,
    })

    expect(result.success).toBe(false)
  })

  it('enforces consistent answer acknowledgements', () => {
    expect(
      AnswerAcknowledgementSchema.safeParse({
        requestId: 'request-1',
        accepted: false,
        status: 'REJECTED',
      }).success,
    ).toBe(false)
    expect(
      AnswerAcknowledgementSchema.safeParse({
        requestId: 'request-1',
        accepted: true,
        status: 'ACCEPTED',
        receivedAtMs: 100,
      }).success,
    ).toBe(true)
  })

  it('requires either no teams or uniquely named teams', () => {
    expect(GameSettingsSchema.safeParse({ teams: [] }).success).toBe(true)
    expect(GameSettingsSchema.safeParse({ teams: ['Red', 'Blue'] }).success).toBe(true)
    expect(GameSettingsSchema.safeParse({ teams: ['Red'] }).success).toBe(false)
    expect(GameSettingsSchema.safeParse({ teams: ['Red', 'red'] }).success).toBe(false)
  })

  it('accepts only unique supported clue specials', () => {
    expect(
      GameSettingsSchema.safeParse({
        specials: ['double_points', 'double_or_nothing', 'speed_round', 'forced_player'],
      }).success,
    ).toBe(true)
    expect(
      GameSettingsSchema.safeParse({ specials: ['double_points', 'double_points'] }).success,
    ).toBe(false)
    expect(GameSettingsSchema.safeParse({ specials: ['mystery_special'] }).success).toBe(false)
  })
})
