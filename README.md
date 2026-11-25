# Party Fighter (fighting-party)

A private Jackbox-style party fighting game. The host's laptop runs the game and shows the
big screen (stream it on Discord); everyone else plays from their phone by opening a link.

Built so far: **stage 1 (server)**, **stage 2 (phone controller)**, **stage 3 (big screen)**,
**stage 4 (fighting core)** and **stage 5 (AI layer)**. Rounds still use placeholder content (no AI yet) and everyone shares one
placeholder fighter body, but fights are real: walking, jumping, punches, kicks, blocks and a fireball
stand-in for abilities, simulated on the server and drawn live on the big screen.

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
pnpm test           # 60 tests, incl. a simulated 4-player game, a phone-driven fight, a lag fairness check and the AI layer
pnpm ai:golden      # run the AI prompts' example sets on your first-choice AI (add --provider codex-cli, --show)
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

## The AI layer (stage 5)

The game asks an AI (text and photos in, JSON out; never an image-generation model) through one door,
`AIService` in `packages/server/src/ai/`. Open **http://localhost:3030/settings** on the host computer
(or **AI settings** on the title screen) to pick who answers:

| Provider | Uses | Cost |
| --- | --- | --- |
| **Claude Code** (default first choice) | `claude -p` on this computer, your Claude plan login | counts towards your plan's limits |
| **Codex** (default backup) | `codex exec` on this computer, your ChatGPT plan login | counts towards your plan's limits |
| Anthropic API key / OpenAI API key | a key you type in (kept in `data/ai-settings.json`, never sent back to the browser) | pay per use, only if ticked |
| Fake | made-up answers, no AI | free, for offline testing |

- One-time setup: install Claude Code, open Terminal, run `claude` once and log in. The game finds it on PATH or in
  the usual install folders; the settings page takes a full path too.
- **Test** sends one short text and one small picture (a random coloured shape the AI must name correctly).
  **Try a photo** turns any photo into the character sheet a fighter will be drawn from in stage 6.
- `pnpm start` runs a tiny check call at start and prints whether the AI works (`--no-ai-check` skips it).
- Every answer is checked against a Zod schema. A bad answer is retried on the same AI with the errors fed back
  (3 tries), then the next AI in the order is tried; logged out / usage limit / not installed skip straight to the
  next. If all fail, the game uses a built-in fallback for that step so a round never gets stuck.
- At most 3 calls run at once (settings: 1 to 4); answers are cached in `data/ai-cache/` so a crash or restart
  never repeats a call.
- The CLIs run with no tools, no MCP servers, no saved session, in an empty temp folder, and without
  `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` in their environment, so they only answer and never bill an API key.
- The settings API only answers this computer (http://localhost), never the tunnel or the Wi-Fi.
- **Prompts are locked files** in `packages/server/prompts/` (`check-ai`, `vision-check`, `describe-photo` so far).
  Never edit one: copy it to the next version (`describe-photo.v2.md`), run `pnpm ai:golden --prompt describe-photo`,
  then `pnpm ai:lock`. A test fails if a locked prompt changes. Put your own test photos in
  `packages/server/data/golden-photos/` (not committed) to add them to the photo golden set.

## Fights (stage 4)

- The server simulates each match at 60 ticks a second (`packages/server/src/fight/FightSim.ts`);
  the big screen gets 30 frames a second and smooths between them.
- A 3-2-1 countdown, then 90 seconds. K.O. or the most health left when time runs out wins.
- Moves: walk (slower backwards), jump (with left/right to jump forwards or back), crouch (ducks punches),
  **punch** 5, **kick** 8, **back + kick** = back kick 8 with longer reach, **down + kick** = low kick
  that trips (jump over it), jump + punch/kick for air attacks, **block** takes 80% off.
  The 3 ability buttons all throw a fireball (12 damage, the card's cooldown) until abilities are built in stage 8.
- A press made during another move is remembered for 8 ticks and fires as soon as it can.
- **Lag evening-out** (`packages/server/src/fight/lag.ts`): the server pings both fighters' phones every
  second. The closer player's presses are held back so that "see it, press, it lands" takes as long for
  both (up to 200 ms extra). Each fighter's ping shows under their health bar.
- **Watch page for far-away friends**: `/watch?room=CODE` shows the big screen live from the server,
  without the Discord stream delay (the lobby shows the link). Fight on the phone, watch there.
- Testing on a computer: the phone page also takes the keyboard. Arrows or WASD, J punch, K kick,
  L block, 1-3 abilities.
- Preview without phones: http://localhost:3030/host?demo=fight plays a scripted fight.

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
| Fight simulation, lag evening-out (stage 4) | `packages/server/src/fight/` |
| Live fight drawing, placeholder fighter (stage 4) | `packages/server/public/fight-view.js`, `theme/fighter.js` |
| Shared look: background, fonts, buttons, pixel figures | `packages/server/public/theme/` |
| AI layer: providers, validation, retries, cache, settings API (stage 5) | `packages/server/src/ai/`, `public/settings.*` |
| Locked prompts and their golden sets (stage 5) | `packages/server/prompts/` |

Rounds: lobby → 1 Create (placeholder fighter) → 2 Roast survey (3 placeholder questions about an
assigned friend; nobody gets themselves) → 3 Blind draft (pick 3 of 5 placeholder cards) →
4 Tournament (round-robin; fighters press Ready, then fight with the gamepad) → Results (saved to SQLite).
Every round has a timer and fills in defaults if someone is away; the host can skip any step.

Reconnects: each phone keeps a session token, so a refresh, locked screen or dropped connection
rejoins the same player. Opening the same player on a second device takes over from the first.
The host page also survives a refresh. Lobby players who stay away for 2 minutes are removed;
in-game players are kept. Rooms nobody is connected to are deleted after 30 minutes.
