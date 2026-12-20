# FriendsTrivia codebase

## Purpose and current capabilities

FriendsTrivia runs hosted party games with a host, player devices, and shared
displays. Clues include music multiple choice/free text, Link four-song clues and price sliders.
The project includes a React web app, Fastify/Socket.IO server, shared game
contracts/scoring, local and Azure storage modes, and an Electron desktop host.

The library has no per-user ownership. Cloud hosting and pack APIs use an admin
passphrase gate; media, GIF configuration, and history APIs remain public.
Local/desktop hosting remains password-free. Room host tokens and player reconnect
credentials remain separate capabilities from the cloud admin unlock.

`/host/preview` (`HostPreviewPage.tsx`) reads saved packs behind HostLayout.
`lib/hostPreview.ts` projects simulated stages through the snapshot mappers.
The same-origin `/preview-screen` frame receives only that view model, renders
DisplayView or PlayerView without live room hooks, and reads no pack itself.
This is separate from the editor's unsaved Board Preview.

## Repository layout

```text
apps\
  server\src\
    index.ts, app.ts       Server startup and composition
    config.ts             Local/cloud and path configuration
    adminAuth.ts          Cloud admin credentials, encrypted cookie, HTTP policy
    domain.ts             Storage-independent domain contracts
    domainStore.ts        Select local SQLite or cloud Cosmos store
    game\                 Authoritative game engine
    repositories\         Domain operations and room orchestration
    routes\               HTTP APIs for rooms/library/history/media/bundles
    socket.ts             Socket roles, commands, and publications
    database.ts           Local database initialization
    sqliteStore.ts        Local domain adapter
    statements.ts         Local SQL statements
    cloud\                Cosmos/Blob integration and supporting tests
    storage\              Media, bundle workers, and recovery operations
  web\src\
    main.tsx, App.tsx      React entry and routing
    pages\, components\   Host, player, display, and library UI
    data\hooks\           Room/session state hooks
    lib\                  REST/socket clients, snapshots, audio, diagnostics
  desktop\
    src\main.ts           Electron host and packaged local-server startup
    package.json          Separate desktop build/install configuration
packages\shared\src\      Clue contracts, socket types, game state, scoring
content\                  Local media content
data\                     Local database location
infra\                    Azure infrastructure source
scripts\                  Azure tooling and desktop release automation
.github\workflows\        Cloud deployment automation
```

The root npm workspaces include server, web, and shared packages. Desktop has a
separate dependency/lockfile installation and is not a root workspace.
Runtime databases, media, dependency trees, and built artifacts are not application
source to rewrite.

## Entry points and architecture

`apps\server\src\index.ts` starts the app composed by `app.ts`: configuration,
domain store, repositories, media storage/recovery, game engine, HTTP routes,
and Socket.IO. `apps\web\src\main.tsx` starts the React application.

HTTP and sockets have different jobs. `lib\apiClient.ts` handles library/room
REST requests; `lib\socketClient.ts` and room hooks handle live game commands,
acknowledgements, reconnects, and snapshots.

Representative host command:

1. `data\hooks\useHostRoom.ts` joins using the locally stored host capability.
2. The hook sends a command through the socket helper, with the expected room
   context and pending-command tracking.
3. `apps\server\src\socket.ts` checks the socket role/lifecycle and invokes domain
   operations through room orchestration and the game engine.
4. Repository/store changes commit before publication.
5. Command receipts and subsequent snapshots are reconciled through
   `lib\hostCommands.ts` and `lib\snapshot.ts`, then mapped into UI state.

Public/player snapshots and host snapshots have different information.
Client audio preparation and playback are presentation concerns; authoritative
phase/deadline/scoring decisions belong to the server.

`lib\hostCommands.ts` chooses the next manual host action, preserving Final wagers
after the ordinary board. AnswerPanel uses one guarded native form submission path.
Active player answer/wager layouts keep actions outside their scrollable content.
`components/avatars` uses the shared `@friends-trivia/shared/avatars` roster and
`public/avatars` WebP strips (rest, blink, tongue). Fresh joins send an optional
`avatarId`; RoomRepository validates it and SQLite/Cosmos retain it on the seat
and active scores. Live views use the roster and leaderboard snapshot mappings.
`AvatarSprite` reserves space with a pixel paw until the image loads. The picker
uses `components/avatars/picker.webp` for unselected dogs: concatenate the
64x64 top frames horizontally in sorted avatar ID order (WebP quality 90).
Regenerate it whenever portraits or roster membership change.
Older seats without a dog remain name-only unless they choose one. In LOBBY,
`PlayPage` and `usePlayerRoom` send `player:update-profile` for the connected
player's own seat. `RoomRepository` serializes edits with game start, independent
of the join lock. SQLite updates the player row; Cosmos updates the player,
active score and nickname reservation in one batch. Accepted snapshots refresh
the stored nickname without changing the reconnect token.

`components/avatars/VictoryDog.tsx` uses `public/avatars/victory/<id>.webp`
instead of the portrait strip. Each lossless sheet has three columns (Hop, Flip,
Wiggle) of 51 square 80px frames, ending seated. PlayPage loops Wiggle only
for the joined player's own lobby seat. DisplayPage
uses `lib/clueGains.ts` for positive clue leaders and final individual/team
winners above the podium. `lib/victoryMotion.ts` picks a repeatable motion per
result and player ID, independent of roster order. Display runs two cycles.
Both surfaces freeze on disconnection and respect reduced motion.

`components/avatars/Reactions.tsx` uses `public/avatars/reactions/<id>.webp`
(four vertical 64px frames in shared `reactions` order). `usePlayerRoom` sends
`player:reaction` after an accepted answer through Reveal. `socket.ts` checks
the seat, submission, attempt and two-second cooldown before broadcasting
`room:reaction`. Display's `useRoomReactions` listener in `useRoomWatch.ts`
keeps up to eight stickers for one second, outside persisted game state.

PlayPage keeps a line countdown outside scrolling clue content, with a deadline-derived
player-local background tint that neutralizes during reconnect and clears on clue exit.
Player question views omit GIFs; reveal GIFs and Display/editor GIF rendering are unchanged.
`lib\clueGains.ts` selects tied positive authoritative clue deltas for host results;
settled nonrespondents map to zero, while unavailable results remain undefined.
Display's Final-wager leaderboard opts into individual rendering, capped at five;
normal leaderboards retain team grouping.
Current-attempt answered-player IDs travel with full snapshots and the existing
coalesced/fenced answer-progress updates; only host/Display render live names.
`usePlayerRoom` samples `player:clock` to translate submit events into optional
`tappedAtMs` estimates on `player:answer`. The engine stores a bounded display
time alongside receipt time in SQLite and Cosmos. Live IDs sort by that time,
then receipt and player ID. Display bubbles show avatars and names without ordinals.
During a timed clue, an authoritative snapshot seeds a revision-checked list
of answer times. Post-commit updates can publish progress independently of
the queued host read. A stale or absent list falls back to a snapshot read.
Settlement and deadlines continue to use server timing only.
`lib\answerBreakdown.ts` derives eligible choice percentages and exact named text
from settled results, while `components\leaderboard\RoundResults.tsx` renders them
with the unchanged leaderboard on all three screens, only during LEADERBOARD.
Display opts into choice bars and `components\common\DisplayPages.tsx` in
`RoundResults`; other callers retain tables. Shared Display uses CSS columns
and `lib\displayPages.ts` to page the lobby roster, reveals and results.
`NicknameSchema` limits new player names and edits to 10 characters; stored
snapshots retain support for older names.
`components\answers\DisplayAnswerBubbles.tsx` overlays the fitted clue with
pointer-transparent floating names, using `lib\bubbleMotion.ts` for bounded
movement/collisions and measured crowding fallback. Existing public status and
`lib\bubbleCompletion.ts` drive the silent once-per-attempt celebration.
Motion freezes during pause/reconnection; crowded/reduced-motion layouts are static.
Host's shared `AnsweredPlayers` presentation and player screens stay unchanged.

Price rules use optional `config.allowOverbid`, defaulting on. Shared scoring ranks
absolute distances; the engine merges the existing paged under/over price streams
without changing storage indexes, and Final settles equal closest distances.
Explicit false keeps no-overbid scoring; Forced Player remains exact-match.
`components\answers\PriceGuessDistribution.tsx` and `lib\priceGuessLayout.ts` show
all real guesses on Display REVEAL only, with measured connected labels and a
correct-price marker. Dense charts keep the markers and page grouped guesses
by price. The existing ordinary closest-three list remains below it.
Shared `price-slider.ts` resolves unusable legacy steps and min-relative increments.
Web imports its pure `@friends-trivia/shared/price-slider` subpath to avoid pulling
runtime schema evaluation into the gameplay bundle. Pack saves/imports validate
supplied steps with the shared schema; public snapshots and previews use safe defaults.

## Important subsystems and contracts

`packages\shared\src` contains clue/configuration contracts, socket contracts,
game-state helpers, text handling, and scoring with adjacent tests. When adding a
clue or changing wire data, align shared types, server validation/scoring,
snapshots, web answer/display components, and relevant tests.

`apps\server\src\domain.ts` and `domainStore.ts` separate domain behavior from local
and cloud persistence. `repositories\rooms.ts` is a key room-mutation boundary;
`game\engine.ts` owns phase changes, timers, answer handling, and settlement.
Assigned specials wait in `CLUE_READY` on selection or reset. Public snapshots
withhold question content and media while Display and Play show `SpecialIntro`.
The host's `openAnswers` starts the clock or enters `SPECIAL_VOTE` for Forced
Player; resolving that vote opens the question directly.
Local `persistence.ts` supports SQL transaction orchestration, while application
code also has storage-independent domain adapters.

Media routes and storage modules handle streaming/ranges and storage-specific
operations. Pack bundle imports/exports use route admission, spooling, and worker
codec execution; recovery/cleanup has its own lifecycle in `storage\operations.ts`.
Web audio helpers separate levels, snippets/encoding, playback, and preparation.

Link is a free-text configuration mode (`config.link`), not a new stored clue type.
Server `link.ts` owns its validation/media-reference helpers; pack claims and bundle
version-3 remapping include all four songs. Link and Final Question are excluded
from special eligibility. `game\engine.ts` maintains an independent server-gated
hint deadline through answering/closed phases and pause/recovery; hint text and
question GIFs stay out of public snapshots until due. Web `audioPlayback.ts`
reuses the existing controller for ordered loops, while `lib\linkClues.ts` handles
complete playlists and current-draft reference replacements.

## Storage, configuration, and integrations

`FRIENDS_TRIVIA_MODE` chooses local or cloud in server configuration.
`domainStore.ts` opens better-sqlite3 locally or the Cosmos store in cloud mode.
Media storage similarly selects filesystem or Azure Blob implementations.
Configuration includes `DATABASE_PATH`, `CONTENT_ROOT`, `WEB_DIST`, network/public
URL settings, cloud identity/storage settings, and optional GIF providers.
Read variable definitions in `config.ts`; keep credential values out of docs.
Cloud startup additionally validates admin password/session-key settings in
`adminAuth.ts` before opening storage. App Service resolves Key Vault references;
the server does not fetch vault secrets. `HostLayout.tsx` gates initial host page
mounting and preserves mounted drafts during reauthentication. Host sockets
separately enforce admin expiry/logout as well as existing room tokens.

The packaged desktop forces local mode, places data/content under Electron
user data, serves packaged web assets, and starts the HTTP server for local/LAN
players. In development it opens the Vite app. This is not FinPulse-style
renderer-to-database IPC.

`infra` and Azure scripts describe deployable resources and operational steps.
They are not proof of effective live permissions, quotas, or proxy policies.
`infra\azure\admin-access.bicep` is a separately approved, secret-scoped RBAC
template for the existing shared vault in `Common`; it creates no secrets.

## Development and validation

Run from the repository root:

| Command | Purpose |
|---|---|
| `npm run dev` | Shared package watcher, server, and web development |
| `npm run build` | Shared, web, and server builds |
| `npm run typecheck` | Shared build plus server/web/desktop typechecks |
| `npm run lint` | Run existing workspace lint scripts |
| `npm run test` | Shared build and shared/server/web Vitest suites |
| `npm run test -w @friends-trivia/server -- src/socket.test.ts` | Focused server socket suite |
| `npm run test -w @friends-trivia/web -- src/lib/audioPlayback.test.ts` | Focused audio suite |
| `npm run desktop:dev` | App development plus Electron host |

Shared imports may require its build before standalone workspace checks.
`npm run desktop:install` explicitly installs desktop dependencies.
`desktop:build` installs/builds/packages and can fetch native dependencies;
`desktop:release` publishes through PowerShell automation. Azure scripts and
live cloud tests need explicit environment authorization; none is a
documentation-validation shortcut.

## Where to make changes and related documentation

| Task | Start here |
|---|---|
| Host/player/display interactions | `apps\web\src\pages`, room hooks, socket/snapshot helpers |
| Rules, timers, scores | Shared scoring/contracts, server engine and repositories |
| Library and history APIs | Server routes/repositories and web REST client |
| Audio and uploads | Web audio modules, server media routes and storage |
| Local/cloud persistence | Domain contracts, SQLite adapter, and `cloud` adapters |
| Desktop/network startup | `apps\desktop\src\main.ts`, server network/configuration modules |
| Deployment or release | `infra`, Azure scripts, desktop manifest and release script |

Read [README](../README.md), [Copilot instructions](copilot-instructions.md),
and the [shared package manifest](../packages/shared/package.json) for related
context. Tests are adjacent to source in shared/server/web packages. Keep the
map current as contracts and lifecycle boundaries change; this document is not a
runtime or security audit.
