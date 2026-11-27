# Party Fighter (fighting-party)

A private Jackbox-style party fighting game. The host's laptop runs the game and shows the
big screen (stream it on Discord); everyone else plays from their phone by opening a link.

Built so far: **stage 1 (server)**, **stage 2 (phone controller)**, **stage 3 (big screen)**,
**stage 4 (fighting core)**, **stage 5 (AI layer)**, **stage 6 (fighters from photos)**, **stage 7 (roast survey)**,
**stage 8 (ability engine)**, **stage 9 (AI abilities and blind draft)**, **stage 10 (tournament, saved fighters
and bots)**, **stage 11 (room settings, PC gamepad and keyboard)**, **stage 12 (pause and Learn)**, **stage 13 (Russian localisation)** and **stage 14 (game night polish)**.
Round 1 turns each player's photo into their own pixel fighter, who walks, jumps, punches, kicks and blocks in real
fights (simulated on the server, drawn live on the big screen). Round 2 has everyone answer AI-written questions
about a friend. Round 3 turns those stories into 5 abilities per fighter, with pixel icons; everyone picks 3 blind,
and the AI then draws the effect art the big screen shows in the fights.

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
pnpm test           # tests, incl. the PC play page with gamepad and keyboard, a game night with bots and a saved fighter, a simulated 4-player game, a phone-driven fight, a lag fairness check and the AI layer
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

## Game night polish (stage 14)

- **Mac launcher.** With Node.js and the project dependencies installed, double-click **Party Fighter.app** in
  Finder. Choose **Same Wi-Fi** or **Online** for a public join link. If the game is already running, it opens
  the existing host page. The launcher keeps this checkout's usual database and writes startup output to
  `packages/server/data/launcher.log`.
- **Sound.** The host screen plays original synthesized music for the lobby, fight and results. Countdown,
  hit, block and finish cues use the same built-in audio. **Sound** on the title screen and host bar controls
  music and effects separately. The host browser remembers both switches.
- **Hit feedback.** Clean hits, heavy hits and blocks have distinct impact markers and phone edge pulses.
  The impact camera movement and the phone pulse respect the device's reduced-motion setting.
- **Recovery.** If the server stops, relaunch it and open the host page in the same browser. The room code,
  player sessions, completed submissions, draft picks and tournament results are saved in the local database.
  In-progress photo uploads may need to be resubmitted. An interrupted fight returns to its ready screen with
  fresh HP. For automatic player reconnect, use the same join address. Online mode uses a temporary
  Cloudflare hostname, which changes when the tunnel restarts, so use the same Wi-Fi address or a stable
  public URL for cross-restart reconnect.
- **Balance review.** The local database held 17 completed games, including 14 two-human games. Individual
  abilities appeared in at most two recorded fights, so the balance values are unchanged.

## Russian localisation (stage 13)

In the host lobby, open **Settings → Room language → Русский**. The room language follows players,
spectators and the PC play page, and applies to pause and Learn. English is the initial default.
Choose the language in the lobby before any round content is generated. The host browser remembers it
for the next room.

In Russian rooms, the AI writes survey questions, invented answers, ability names and jokes directly in Russian.
It uses references from the players' stories, including games, streamers, memes, rap and internet slang.
Russian backup questions, answers and ability kits work with AI switched off. Previously saved fighters
retain their original names and stories when loaded.

## Pause and Learn (stage 12)

- **Settings → "Too fast for you buddy? (Enable Pause)".** Off by default; the host page remembers the last choice.
  When it's on, anyone can pause a live fight: the **Pause** button on the phone gamepad (top middle), **Pause the
  fight** on the phones of players who are watching, **Start** or **Esc** (or the Pause button) on the PC play page,
  and **Pause** in the host bar or the **P** key on the big screen. The fight freezes for everyone, held buttons are
  let go, and the clock, cooldowns and statuses stand still. Only the player who paused or the host can unpause; then a
  3-2-1 runs (anyone can pause again during it) and the fight carries on exactly where it stopped. No limit per fight.
  Switching the setting off mid-pause lets the fight go on. Skipping a paused fight ends it as usual.
- **Pause screen.** On every screen: who paused, Unpause / Learn buttons, your own 3 abilities (hints for the ones you
  haven't used yet), and everyone's abilities seen so far. An ability only shows what it does once it has been used
  (the same rule as before); the rest show as "not seen yet". The two fighters come first.
- **Learn.** Every effect in the game and how effects interact: Basics, Abilities (tap, charge, toggle, channel,
  passive, ultimate and every passive trigger), Statuses, Combos (Soaked + Shocked = zap and the rest), Every effect
  (all 80+ building blocks of the stage 8 catalogue) and Limits (the control cap, biggest hit...). Searchable.
  Open it from **any** phone screen (the **Learn** button bottom right, and on the pause screen), from the PC play page
  (Learn at the top), and from the host bar. The words live in `packages/shared/src/learn.ts` (served at `/api/learn`)
  and `packages/server/public/learn/pause.js`.
- Preview the big screen's pause screen without phones: `/host?demo=pause`.

## PC players: room settings, gamepad and keyboard (stage 11)

- **Settings (host).** In the lobby click **Settings** (next to the join address), or **Settings** in the host bar
  at any time. Two switches, each on or off: **Gamepad control** and **Keyboard control**.
  Off means that control is ignored (the server drops its presses, and anything it was holding is let go). Phones
  always work. The host page remembers your last choice for the next room.
- **PC play page: `/pc?room=CODE`.** Its own address, separate from the view-only `/watch` page. It shows the big
  screen live and plays as the player who joined **in the same browser** (it uses the game page's saved session; no
  name or code to type). It takes the gamepad and/or keyboard only when the room allows them. Browsers only send
  gamepad and key input to the tab in front, so this one page is where you watch and play at once. If you click
  away mid-fight it lets go of everything and shows "Click here to take control again".
- **When people get pointed there.** The game page (where you join, upload, answer and pick abilities) takes no
  gamepad. Once the abilities are picked, a player on a computer sees **Open the PC play page** on the game page.
  Ready for your fight with **Start** (gamepad), **Enter** or the button. Emoji reactions work there too.
- **"Press any button to connect".** Browsers hide gamepads until a button is pressed; the page says so until one
  shows up (Xbox, PlayStation, Switch Pro and others with the browser's standard layout).
- **Controls (⚙ on the PC play page).** Dota-style: each action (move left/right, jump, crouch, punch, kick, block,
  ability 1-3) has 2 boxes for the gamepad and 2 for the keyboard. Click a box, press a button, or hold a few
  together (a chord, like **L2 + R2**) and let go. Sticks (each direction) and triggers can be bound. A chord that is
  already used elsewhere moves to the new action. **Esc** cancels, **✕** clears, **Reset** goes back to the
  defaults. Saved in this browser. While the dialog is open nothing goes to the fight, and the rows light up for
  what you press, so you can test.
- **Chords.** Buttons held at the same time, not one after another. If one binding is part of a bigger one that is
  held (L2 and L2 + R2), only the bigger one counts. A press that could still become a chord waits 70 ms for the
  rest of it (a quick tap still counts once); after a chord, its leftover button does nothing until let go.
- **Same buttons as a phone.** The page sends the very same 10 buttons a phone sends, so the fight doesn't know the
  difference. Lag is measured on the page the presses come from, and the opponent's phone tricks apply there too
  (shuffled abilities, a hidden button, flipped left/right, fake messages; "buzz" and getting hit rumble the gamepad).
- Default gamepad: D-pad or left stick to move, X/□ punch, A/✕ kick, RB/R1 or LT/L2 block, Y/△ B/○ RT/R2 abilities.
  Default keyboard: WASD or arrows, J punch, K kick, L block, 1-3 or U I O abilities.
- Code: `packages/server/public/pc/` (`binds.js` = bindings and chord logic, tested in `test/stage11.test.ts`;
  `devices.js` = reading the gamepad and keys; `controls-ui.js` = the binding dialog; `pc.js` = the page).

## Tournament, saved fighters and bots (stage 10)

- **Tournament.** Everyone fights everyone once (round-robin, spread so nobody fights twice in a row where it can
  be avoided). Standings: wins, then total HP left. Players who aren't fighting send emoji reactions to the big
  screen. The results screen shows the podium, the final standings and the **abilities of the night** (the abilities
  that won the most fights they were used in). Every game's ability results are added up in the database:
  `GET /api/stats/abilities` lists all-time uses and win rates.
- **Saved fighters.** On the results screen each phone can **Save fighter** (look, all 5 abilities with their icons
  and effect art, and the 3 picked) to the host's library, and **Export file** to keep a `.fighter.json`. In round 1
  of a later game, **Load saved fighter** (or **Load from a file**) brings it back: same look and abilities, last
  game's 3 picks pre-selected in the draft. Nobody gets asked about a saved fighter in round 2, but its player still
  writes about a friend. Saving again in the same game updates the entry.
- **Managing saved fighters (host only).** **Saved fighters** on the title screen (or in the host bar while in the
  lobby) opens **http://localhost:3030/fighters**: every saved fighter with its look and abilities, a **Download**
  button (the same `.fighter.json` a phone can load with **Load from a file**) and **Delete** with a confirm step.
  Like `/settings`, it only answers on the host computer, never through the tunnel or the Wi-Fi. Someone already
  playing a fighter keeps it until that game ends.
- **Bots: "I need more friends..."** The host adds bots in the lobby (Easy, Normal or Hard); they count toward the 8.
  - Fighter: a random saved fighter from the library (never one named like a person in the room, renamed
    "Robo-Name"), or, with an empty library, a character the AI invents from a random concept (`invent-character`
    prompt, then `dress-fighter`). A person who loads a fighter a bot is playing takes it; the bot gets another.
  - No survey: bots don't answer and nobody is asked about them. Their abilities come from their character alone
    (or the saved fighter's). With one person and bots, round 2 is skipped.
  - Draft: Easy picks at random, Normal the 3 strongest, Hard the best synergy pair plus the strongest other.
  - Fighting (`src/bots/BotBrain.ts`): reaction time 600 / 300 / 150 ms, blocks about 10 / 30 / 60% of attacks it
    sees; Easy wanders and uses abilities at random, Normal approaches, retreats and uses abilities in range, Hard
    keeps its range, punishes missed attacks, plays its combo pairs and saves its ultimate. They only know their own
    abilities. Bot vs bot fights start by themselves after a 4 s look at the matchup. In the tests Hard beats Easy
    100%, Normal beats Easy ~97% and Hard beats Normal ~87%.

## AI abilities and blind draft (stage 9)

Round 3: each fighter's 5 abilities are written by the AI from the 4 stories their friend told about them.

- **Starts early.** As soon as all 4 stories about someone are final (often while others are still answering),
  `make-abilities` starts for them (~25-45 s on Claude Code). Phones show "Brewing your abilities…" until their own
  cards arrive, then they can pick straight away. After 150 s (`draftAiWaitMs`) anyone still waiting gets a kit
  from the hand-made library, and so does anyone whose AI kit failed.
- **Built from the stage 8 catalogue only.** The prompt shows the AI every building block with its ranges. An answer
  is accepted only if all 5 parse, the kit has a synergy and an anti-synergy pair (`kit.ts`), at least 4 abilities
  have a buff, debuff or control block, at least 2 debuff or control the opponent, and there is at most 1 ultimate;
  otherwise the problems go back to the AI for another try.
- **Balance stays with the server.** Roles are rolled before the call (about 35% of kits get a wild ability, 35% a
  dud, 5% a broken one) and the AI is told which slot is which; `balanceToRole` then fixes the numbers.
- **Icons.** `draw-icons` draws a 24x24 icon per ability with drawing commands (same palette and commands as the
  fighters). They show on the draft cards, the gamepad buttons and next to the name when an ability is used.
- **Blind draft.** Cards show name, icon, vague type, cooldown and hint. The description and the story behind it are
  never sent to the phone before the ability is used once.
- **Effect art.** After someone locks in, `draw-effects` draws a 16x16 "thing" (shot, falling object, bomb, turret)
  and a 32x32 "impact" (blast, zone, cloud, wall) for each of their 3 abilities. The big screen fetches them from
  `/api/rooms/CODE/art` and draws them over the plain stage 8 visuals; until they arrive the plain visuals are used.
- **No AI?** With the AI switched off (or down) the game runs exactly as stage 8: library kits, emoji icons, plain
  visuals.
- Prompts `make-abilities`, `draw-icons`, `draw-effects` (v1) are locked; golden sets passed 3/3, 2/2, 2/2 on
  Claude Code. `pnpm ai:golden --prompt draw-icons --art` prints the drawings in the terminal.

## Abilities (stage 8)

The ability engine. Every ability is plain JSON (`Ability` in `packages/shared/src/abilities.ts`): a name, a vague
hint for the blind draft, an activation, a target, a cooldown and up to 4 effects. Stage 9's AI writes these from the
survey stories (stage 9, below); 42 hand-made ones (`packages/server/src/abilities/library.ts`) are the fallback.

- **88 effects, 18 statuses.** Damage (strikes, projectiles, beams, bombs, grabs, counters), buffs (shields, haste,
  rage, lifesteal, thorns, invisibility, revive), debuffs and control (stun, silence, disarm, root, freeze, slow,
  confuse, drunk, poison, burn, marked and more), zones, walls, traps, summons, arena tricks (lights out, slow-mo,
  low gravity) and phone tricks (hide a button, shuffle buttons, flip the d-pad, fake message; never Block).
- **Activations.** Tap, charge (hold up to 2 s), toggle (drains HP), channel (rooted), passive (9 triggers like
  "when hit" or "below 30% HP") and ultimate (once per fight).
- **Status combos.** Soaked + Shocked stuns, Soaked + Burning makes steam, Frozen shatters on a big hit, Drunk +
  Confused scrambles controls, Poisoned halves healing, Burning + Stinky explodes.
- **Hard limits** (`LIMITS` in `FightSim.ts`): max 40 damage per hit, HP up to 150%, at most 2 s of control in any 5 s
  then 1.5 s immunity, 12 projectiles, 2 summons, 4 zones, stat changes within ±60%, phone tricks under 4 s.
- **Balance.** `power.ts` scores each ability in damage per cooldown. A kit's abilities each get a role: mostly
  normal, sometimes wild (strong) or a dud, and about 1 in 20 is broken on purpose. Numbers and cooldowns are scaled to
  fit. Kits are dealt with at least one synergy pair and one anti-synergy pair (`kit.ts`).
- **Validation.** `parseAbility` accepts sloppy JSON (aliases, snake_case, milliseconds), clamps every number and
  drops anything unknown, so AI mistakes can't break a fight.
- **Fuzz test:** `pnpm fuzz` runs 10,000 random abilities (numbers at their extremes) in bot fights and fails on any
  crash, freeze, broken limit or stuck fighter. `pnpm fuzz 2000 42` sets count and seed.

## Roast survey (stage 7)

Round 2: everyone answers 4 questions about one friend on their phone (A about B, B about C, C about A, shuffled
every game, nobody gets themselves). The answers become that friend's abilities in stages 8 and 9.

- **Fresh questions every game.** The AI (`write-questions`) writes one question per category for each friend, using
  their name and what it saw in their photo. Each set covers 4 different categories out of the plan's 12 (legendary
  night out, drunk behaviour, signature habit, catchphrase, worst decision, embarrassing moment, hidden talent, food,
  group chat persona, survival instinct, rival or nemesis, superpower in disguise). Never cached, never yes/no.
- **Written during round 1.** A friend's questions start as soon as their fighter is ready, so round 2 usually starts
  with questions waiting (about 4 seconds each with Claude Code).
- **Backup bank.** 60 hand-written questions, 5 per category (`packages/server/src/survey/questionBank.ts`). Used
  when the AI is switched off, fails, or takes longer than 20 seconds into round 2.
- **Make something up.** The 🎲 button (or a blank answer, or running out of time) lets the AI invent an answer in
  the spirit of the question (`invent-answer`). A tap asks the AI straight away and the phone shows what it wrote
  (blank and timed-out answers go in one call per friend). If the AI can't, a line from the backup list is used.
  Made-up answers are marked as invented.
- **Roast level.** The host picks it in the lobby: Family-friendly, Pub level or No limits (default). No limits
  blocks only slurs and real threats. The host page remembers the choice.
- **AI on/off.** `/settings` has a "Use the AI in games" switch. Off = random fighters, backup questions and backup
  made-up answers; the Test buttons still work.
- **For stages 8 and 9:** `room.surveyStories(friendId)` gives every story about a fighter (category, question,
  answer, author, invented), and `await room.surveyStoriesReady()` waits for made-up answers still being written.
- Preview the big screen: `/host?demo=survey-writing` and `/host?demo=survey`.

## Fighters from photos (stage 6)

Round 1: each player takes or uploads a photo on their phone (anything with arms and legs works). The phone
shrinks it to about 150 KB and sends it to the host. Two AI steps turn it into a fighter (LLMs only, the AI never
makes an image):

1. **describe-photo** writes a character sheet: body type, skin, hair, clothes and colours, accessories, the one
   signature feature friends would recognise, and a playful one-liner.
2. **dress-fighter** picks parts from the library below and draws two small pixel pieces with drawing commands
   (`px`, `rect`, `line`, `outline`, `mirror`): an 8x8 chest print and a 16x16 signature item (held in the hand,
   on the head or on the back: a guitar, a camera, a party hat, wings...).

The game then draws the fighter itself from that "look", so **every move of the fighting core animates for every
fighter**: idle, walk, crouch, jump, block, punch, kick, back kick, low kick, air punch and kick, ability cast,
hit, knocked down, KO and the win pose. The phone shows your fighter playing through its moves.

- Takes 15 to 40 seconds per photo with Claude Code (several players at once share the 3 AI slots).
- No one in the photo: the phone says why and asks for another. The AI fails: the sheet is mapped onto the parts
  by keywords. The AI is off or down: a random fighter in your colour. **Surprise me** gives a random one,
  **Keep my fighter from last game** reuses yours.
- Not you? Send another photo any time during round 1. When everyone is ready, the round waits 6 seconds so the
  last fighter gets seen, then moves on. Time's up: anyone without a fighter gets a random one.
- Photos are never saved. Only the AI's text answers are cached in `data/ai-cache/`.
- Preview: `/host?demo` (lobby, podium and `?demo=fight`) uses sample fighters made by the real pipeline.

**Style guide** (all in code, `packages/shared/src/look.ts` and `packages/server/public/theme/fighter.js`):

| | |
| --- | --- |
| Size | 48x64 art pixels, side view, drawn 4x on the big screen; 1 px dark outline (#1e1020) around every shape |
| Palette | 32 locked colours (6 skin tones, 10 neutrals and hair colours, 16 colours). The AI can only use these ids; shading is derived (back limbs 80%, shadows 72-78%) |
| Base bodies | slim, average, broad, round (belly), each can be tall; same skeleton and poses for all |
| Hair | bald, buzz, short, spiky, curly, afro, long, ponytail, bun, bob, mohawk, side part |
| Headwear | cap, backwards cap, beanie, hood, brim hat, headband, bandana, crown, helmet, animal ears |
| Face | stubble, moustache, beard, long beard; glasses, sunglasses |
| Clothes | top: none, T-shirt, long sleeve, tank, hoodie, jacket, suit, dress, jersey (plus a trim colour); bottom: trousers, jeans, shorts, skirt, leggings, none; shoes: trainers, boots, sandals, barefoot, smart |
| Extras (up to 3) | cape, scarf, chain, backpack, belt, gloves, tie, headphones, wristbands, tail, earrings, mask |
| AI drawings | chest print 8x8, signature item 16x16 (hand, head or back), at least 12 pixels or it's dropped |

To add a part: add it to the list in `look.ts`, draw it in `fighter.js`, then write `dress-fighter.v2.md` naming it
(prompts are locked) and run `pnpm ai:golden --prompt dress-fighter` and `pnpm ai:lock`.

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
- **Prompts are locked files** in `packages/server/prompts/` (`check-ai`, `vision-check`, `describe-photo`, `dress-fighter` so far).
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
- Testing on a computer: the phone page also takes the keyboard (when the room allows the keyboard, see stage 11).
  Arrows or WASD, J punch, K kick, L block, 1-3 abilities.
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
- **Round screens**: lobby with VIP start; create (take/upload a photo, then watch your fighter
  play through its moves; see stage 6); roast survey (one question per screen, timer, "Make something up",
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
| Fighter looks: palette, parts library, drawing commands (stage 6) | `packages/shared/src/look.ts` |
| Photo → fighter pipeline, sheet mapping, random fighters (stage 6) | `packages/server/src/fighters/` |
| Fighter renderer, every pose for every look (stage 6) | `packages/server/public/theme/fighter.js` |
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
