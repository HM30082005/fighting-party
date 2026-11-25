# Party Fighter (fighting-party)

A private Jackbox-style party fighting game. The host's laptop runs the game and shows the
big screen (stream it on Discord); everyone else plays from their phone by opening a link.

This is **stage 1: the server**. Rounds are placeholders (no AI, no real fighting yet), but the
whole flow works end to end: rooms, join by code, reconnects, every round, results, and a free
public tunnel so friends abroad can join.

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
pnpm test           # 15 tests, including a full simulated 4-player game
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
| Plain test pages for host and phone (replaced in stages 2 and 3) | `packages/server/public/` |

Rounds: lobby → 1 Create (placeholder fighter) → 2 Roast survey (3 placeholder questions about an
assigned friend; nobody gets themselves) → 3 Blind draft (pick 3 of 5 placeholder cards) →
4 Tournament (round-robin; fighters press Ready, a coin flip decides) → Results (saved to SQLite).
Every round has a timer and fills in defaults if someone is away; the host can skip any step.

Reconnects: each phone keeps a session token, so a refresh, locked screen or dropped connection
rejoins the same player. Opening the same player on a second device takes over from the first.
The host page also survives a refresh. Lobby players who stay away for 2 minutes are removed;
in-game players are kept. Rooms nobody is connected to are deleted after 30 minutes.
