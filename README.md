# Party Fighter (fighting-party)

A private Jackbox-style party fighting game. The host's laptop runs the game and shows the
big screen (stream it on Discord); everyone else plays from their phone by opening a link.

Built so far: **stage 1 (server)**, **stage 2 (phone controller)** and **stage 3 (big screen)**. Rounds still use placeholder
content (no AI yet) and fights are a simple stand-in (no positions yet), but phones drive the whole
game: join, every round, a landscape fight gamepad, vibration on hits and automatic rejoin.

## Run it

Needs Node.js 22.13 or newer and pnpm (`corepack enable` once, or `npm i -g pnpm`).

```bash
pnpm install
pnpm start          # server + free Cloudflare tunnel, opens the host page
```

- Host page: http://localhost:3030/host. Click **Create room**; it shows the code, join link and QR code.
- Players open the join link (or scan the QR code) on their phone, type a name and join.
- The first player is the VIP and can start from their phone, or the host clicks **Start game**.

Other ways to run:

```bash
pnpm dev            # no tunnel, no browser, restarts on code changes
pnpm start -- --no-tunnel   # same Wi-Fi only
pnpm start -- --port 4000
pnpm test           # 18 tests, including a full simulated 4-player game and a phone-driven fight
pnpm typecheck
```

### Testing alone on one computer

Open http://localhost:3030/host in one window and http://localhost:3030/?room=CODE in a few
**private/incognito windows or different browsers** (each player is remembered per browser,
so two normal tabs of the same browser count as the same player).

## The tunnel

`pnpm start` opens a free Cloudflare quick tunnel (no account). The first run downloads the
official `cloudflared` binary once (or uses one already installed, e.g. `brew install cloudflared`).
You get a new `https://<random>.trycloudflare.com` address every run; the host page shows it.
If the tunnel can't start, the game keeps going and shows the same-Wi-Fi address instead.

## The big screen (stage 3)

`/host` is what the host's laptop shows and streams on Discord, in the "Arena at sunset" look: an animated
pixel-art colosseum drawn in code (`packages/server/public/theme/arena.js`), pixel fonts (Press Start 2P and
VT323, free OFL fonts served from npm packages, so no internet needed), sandstone block buttons and little
pixel fighters in each player's colour (stand-ins until stage 6 draws the real ones).

- Screens: title menu, lobby (join link, room code tiles, QR code, 8 fighter slots), one screen per round
  (who's done, timer), tournament (VS screen with health bars and live inputs, standings, up next) and a
  champion podium. Emoji reactions from phones float up on the left.
- Everything sits on a fixed 1600x900 stage scaled to the window, so text stays big on a stream.
  Press **Full screen** on the title menu for the cleanest stream.
- Host buttons (Skip, New game, Close room) fade out when the mouse stops. Press **H** to pin or hide them.
- Preview every screen with made-up players: http://localhost:3030/host?demo (or `?demo=fight`, `?demo=results`).
- Phones get a simpler version of the same look (`/theme/theme.css` plus their own `style.css`).

## The phone controller (stage 2)

Plain HTML/CSS/JS modules in `packages/controller/public` (no build step), served at `/`.

- **Join**: room code (pre-filled from the link or QR), name, colour (taken colours greyed out).
- **Round screens**: lobby with VIP start; create (take/upload a photo, preview only for now, then a
  placeholder pixel fighter); roast survey (one question per screen, timer, "Make something up",
  typing survives a lock or reload); blind draft (5 cards, tap 3, lock in); between fights
  (live match, next opponent, emoji reactions to the big screen, your abilities); results.
- **Fight gamepad** (landscape): D-pad on the left (slide between directions, diagonals press both);
  punch, kick, block and 3 ability buttons with cooldown rings on the right. Kick + back = back kick.
  If the phone is upright or rotation-locked, the pad is turned 90° so it still works held sideways.
  Phones send only presses and releases; everything is released if the app goes to the background.
- **Vibration on hit**: Android uses the Vibration API; iPhones (iOS 18+) get a light tap via a
  hidden switch; everyone also gets a red screen flash.
- **Rejoin**: fast reconnect (300 ms to 2 s backoff), immediate retry when the phone wakes, a
  "Reconnecting…" overlay, and a screen wake lock during the game where the browser allows it.
- **Stand-in fight** (`packages/server/src/rooms/stubFight.ts`, replaced in stage 4): every attack lands;
  punch 5, kick 8, ability 12 then cooldown; block cuts damage by 80%; KO or more health at 60 s wins.

## What's in stage 1

| Part | Where |
| --- | --- |
| Shared types and input validation (Zod) | `packages/shared/src/index.ts` |
| Room logic: players, VIP, round state machine, stub rounds, timers | `packages/server/src/rooms/Room.ts` |
| Room codes, idle cleanup | `packages/server/src/rooms/RoomManager.ts` |
| Survey loop and round-robin schedule | `packages/server/src/rooms/schedule.ts` |
| Fastify + Socket.IO server, reconnects, QR codes | `packages/server/src/app.ts` |
| Cloudflare quick tunnel | `packages/server/src/tunnel.ts` |
| SQLite (built-in `node:sqlite`): finished games, presets table for stage 10 | `packages/server/src/storage.ts` |
| Host launcher (`pnpm start`) | `packages/server/src/index.ts` |
| Phone controller (stage 2) | `packages/controller/public/` |
| Big screen (stage 3) | `packages/server/public/host.html`, `host-view.js`, `host.css` |
| Shared look: background, fonts, buttons, pixel figures | `packages/server/public/theme/` |

Rounds: lobby → 1 Create (placeholder fighter) → 2 Roast survey (3 placeholder questions about an
assigned friend; nobody gets themselves) → 3 Blind draft (pick 3 of 5 placeholder cards) →
4 Tournament (round-robin; fighters press Ready, then fight with the gamepad) → Results (saved to SQLite).
Every round has a timer and fills in defaults if someone is away; the host can skip any step.

Reconnects: each phone keeps a session token, so a refresh, locked screen or dropped connection
rejoins the same player. Opening the same player on a second device takes over from the first.
The host page also survives a refresh. Lobby players who stay away for 2 minutes are removed;
in-game players are kept. Rooms nobody is connected to are deleted after 30 minutes.
