import { localizeStatic, setLanguage, t as tr } from '/i18n.js';
// PC play page (stage 11), at /pc?room=CODE. The live big screen (like /watch) that also plays:
// this browser's player fights with a gamepad and/or the keyboard, when the host's advanced room
// settings allow it. Presses go to the server as the very same buttons the phone sends.
import { emit, esc } from '/common.js';
import { createHostView } from '/host-view.js';
import { gridDataUrl } from '/theme/pixel-art.js';
import { ACTIONS, chordName, createResolver } from '/pc/binds.js';
import { createGamepads, createKeyboard } from '/pc/devices.js';
import { loadBinds, openControls, saveBinds, shortPad } from '/pc/controls-ui.js';
import { isLearnOpen, openLearn } from '/learn/learn.js';

const params = new URLSearchParams(location.search);
const urlRoom = (params.get('room') || '').toUpperCase();
const REACTIONS = ['🔥', '😂', '😱', '💀', '👏', '🍿'];
const TRICKS = { shuffle: '🔀 Your abilities got shuffled!', flipDpad: '🔄 Left and right are flipped!', buzz: '📳 Bzzzt!' };
const EMPTY = new Set();

const root = document.getElementById('root');
// Straight to a websocket (no slow polling start); falls back to polling if a network blocks it.
const socket = io({ reconnectionDelay: 300, reconnectionDelayMax: 2000, timeout: 8000, transports: ['websocket', 'polling'], tryAllTransports: true });
window.__fp = { socket };

let pub = null;
let me = null;
let attached = false;
let attachError = '';
let binds = loadBinds();
let controlsUi = null;

const view = createHostView(root, {
  watch: true,
  pc: true,
  code: urlRoom,
  // Stage 12: the pause screen shows this player's own abilities (with hints) and lets them unpause.
  pauseFor: () => ({ meId: attached ? me?.playerId ?? null : null, kit: attached ? me?.kit ?? null : null }),
  onPause: (on) => pause(on),
});

// --- the HUD on top of the big screen ------------------------------------------
const hud = document.createElement('div');
hud.id = 'pcHud';
hud.innerHTML = `
  <div class="pc-top">
    <div class="pc-chip" id="pcDev"></div>
    <button class="px-btn dark" id="pcPause" data-room-title="Pause the fight (Start or Esc)" title="${tr("Pause the fight (Start or Esc)")}" hidden>${tr("Pause")}</button>
    <button class="px-btn dark" id="pcLearn" data-room-title="Every effect in the game and how they interact" title="${tr("Every effect in the game and how they interact")}" data-room-text="Learn">${tr("Learn")}</button>
    <button class="px-btn dark" id="pcCtl" data-room-title="Choose your buttons" title="${tr("Choose your buttons")}" data-room-text="⚙ Controls">${tr("⚙ Controls")}</button>
  </div>
  <div class="px-panel px-notch pc-card" id="pcCard" hidden></div>
  <div class="pc-react" id="pcReact" hidden>${REACTIONS.map((e) => `<button data-e="${e}">${e}</button>`).join('')}</div>
  <div class="pc-abil" id="pcAbil" hidden></div>
  <div class="pc-trick" id="pcTrick" hidden></div>
  <button class="pc-focus" id="pcFocus" hidden><span data-room-text="Click here to take control again">${tr("Click here to take control again")}</span><small data-room-text="Browsers only send your gamepad and keys to the window in front.">${tr("Browsers only send your gamepad and keys to the window in front.")}</small></button>`;
document.body.appendChild(hud);
document.addEventListener('roomlanguagechange', () => {
  localizeStatic(hud);
  controlsUi?.close();
});
const $ = (s) => hud.querySelector(s);
$('#pcCtl').onclick = () => openControlsDialog();
$('#pcLearn').onclick = () => openLearn();
$('#pcPause').onclick = () => pause(!pub?.pause || !!pub.pause.resumeAt);
$('#pcFocus').onclick = () => { window.focus(); $('#pcFocus').hidden = true; };
hud.querySelectorAll('[data-e]').forEach((b) => (b.onclick = async () => {
  b.disabled = true;
  setTimeout(() => (b.disabled = false), 500);
  const res = await emit(socket, 'player:react', { emoji: b.dataset.e });
  if (!res.ok) view.toast(res.error);
}));

function openControlsDialog() {
  if (controlsUi) return;
  controlsUi = openControls(document.body, {
    binds: () => binds,
    setBinds: (b) => { binds = b; saveBinds(b); paintAbilities(true); },
    allowed,
    padNames: () => gamepads.names,
    onClose: () => { controlsUi = null; },
  });
}

// --- connection, session and clock -------------------------------------------
const session = () => { try { return JSON.parse(localStorage.getItem('fp-session') || 'null'); } catch { return null; } };

let skew = 0;
const serverNow = () => Date.now() + skew;
const samples = [];
function measure() {
  if (!socket.connected) return;
  const t0 = Date.now();
  socket.timeout(4000).emit('time:ping', t0, (err, server) => {
    if (err) return;
    const t1 = Date.now();
    samples.push({ rtt: t1 - t0, skew: server + (t1 - t0) / 2 - t1 });
    if (samples.length > 8) samples.shift();
    skew = samples.reduce((a, x) => (x.rtt < a.rtt ? x : a)).skew;
  });
}
setInterval(() => (me?.fight || samples.length < 3) && measure(), 1000);
setInterval(measure, 5000);
socket.on('net:ping', (ack) => typeof ack === 'function' && ack());

async function attach() {
  const s = session();
  const code = urlRoom || s?.roomCode;
  if (code && !pub) {
    const info = await fetch(`/api/rooms/${encodeURIComponent(code)}`).then((r) => r.json()).catch(() => null);
    if (!pub && info?.ok) {
      setLanguage(info.language);
      view.render(null);
    }
  }
  if (!s || !s.sessionToken || (urlRoom && s.roomCode !== urlRoom)) {
    attached = false;
    attachError = 'none';
    return paint();
  }
  const res = await emit(socket, 'pad:attach', { roomCode: code, sessionToken: s.sessionToken });
  attached = res.ok;
  attachError = res.ok ? '' : res.error;
  if (res.ok && !urlRoom) history.replaceState(null, '', `/pc?room=${res.roomCode}`);
  paint();
}

socket.on('connect', () => { view.setOnline(true); measure(); attach(); });
socket.on('disconnect', () => { view.setOnline(false); sendNothing(); });
socket.on('room:state', (s) => { pub = s; view.render(s); paint(); });
socket.on('player:private', (p) => { me = p; paint(); view.repaintPause(); });
socket.on('fight:frame', (f) => view.frame(f));
socket.on('room:reaction', ({ playerId, emoji }) => view.reaction(playerId, emoji));
socket.on('fight:hit', (h) => gamepads.rumble(Math.min(400, 90 + h.damage * 10), h.blocked ? 0.25 : Math.min(1, 0.35 + h.damage / 25), h.blocked ? 0.4 : 0.8));
socket.on('pad:replaced', () => { attached = false; attachError = 'replaced'; sendNothing(); paint(); });
socket.on('room:closed', () => { attached = false; me = null; pub = null; attachError = 'closed'; view.render(null); paint(); });
// Came back to this tab (e.g. after joining on the game page): try again.
addEventListener('focus', () => { if (!attached && socket.connected && attachError !== 'replaced') attach(); });

// --- what the room allows ---------------------------------------------------------
function allowed() {
  const c = pub?.controls ?? { gamepad: true, keyboard: true };
  return { gamepad: !!c.gamepad, keyboard: !!c.keyboard };
}
const fighting = () => !!(attached && me?.fight && pub?.phase === 'tournament');
const myMatch = () => (me?.match ? pub?.tournament?.matches[me.match.index] : null);

// --- input loop -----------------------------------------------------------------------
const gamepads = createGamepads();
const keyboard = createKeyboard((code, down) => {
  if (down && (code === 'Enter' || code === 'NumpadEnter') && !controlsUi) ready();
  // Esc pauses or unpauses the fight (Esc in the Learn pages or the Controls dialog closes those instead).
  if (down && code === 'Escape' && !controlsUi && !isLearnOpen()) pauseKey();
  tick();
});
const resolvers = { gamepad: createResolver(), keyboard: createResolver() };
/** Fight button -> the device holding it, as last sent to the server. */
const sent = new Map();
let startWasDown = false;

function send(button, down, source) {
  if (!socket.connected) return;
  socket.emit('pad:input', { button, down, source, t: Math.round(serverNow()) });
}
function sendNothing() {
  if (!sent.size) return;
  sent.clear();
  if (socket.connected) socket.emit('pad:releaseAll');
}

/** Opponent's phone tricks (stage 8), played on this page too: hidden buttons and shuffled abilities. */
function applyTricks(buttons) {
  const fx = me?.fight?.phoneFx;
  if (!fx || serverNow() > fx.until) return buttons;
  const out = new Map();
  for (const [b, src] of buttons) {
    if (fx.kind === 'hideButton' && fx.button === b && b !== 'block') continue;
    const m = /^ab(\d)$/.exec(b);
    out.set(fx.kind === 'shuffle' && fx.order && m ? `ab${fx.order[+m[1]]}` : b, src);
  }
  return out;
}

let lastHeld = { gamepad: EMPTY, keyboard: EMPTY };
function tick() {
  const now = performance.now();
  const pad = gamepads.read();
  const ok = allowed();
  // Start on the gamepad = ready for my match.
  const startDown = pad.has('b9');
  // Start = ready for my match, or pause / unpause during a fight (stage 12).
  if (startDown && !startWasDown && !controlsUi && ok.gamepad) {
    if (canPauseNow()) pauseKey();
    else ready();
  }
  startWasDown = startDown;

  const held = { gamepad: ok.gamepad ? pad : EMPTY, keyboard: ok.keyboard ? keyboard.held : EMPTY };
  lastHeld = held;
  const rg = resolvers.gamepad(binds.gamepad, held.gamepad, now);
  const rk = resolvers.keyboard(binds.keyboard, held.keyboard, now);

  if (controlsUi) {
    // Setting up buttons: nothing goes to the fight, the dialog shows what would be pressed.
    sendNothing();
    controlsUi.tick({ gamepad: pad, keyboard: keyboard.held }, new Set([...rg.held, ...rk.held]));
    return;
  }
  if (!fighting() || pub?.pause || isLearnOpen()) return sendNothing();

  let want = new Map();
  for (const a of rk.held) want.set(a, 'keyboard');
  for (const a of rg.held) want.set(a, 'gamepad');
  want = applyTricks(want);
  for (const [b, src] of [...sent]) {
    if (!want.has(b)) { sent.delete(b); send(b, false, src); }
  }
  for (const [b, src] of want) {
    if (!sent.has(b)) { sent.set(b, src); send(b, true, src); }
  }
  // Quick taps of a key that could have become a combo: press it once now.
  const taps = applyTricks(new Map([...[...rk.taps].map((a) => [a, 'keyboard']), ...[...rg.taps].map((a) => [a, 'gamepad'])]));
  for (const [b, src] of taps) {
    if (sent.has(b)) continue;
    send(b, true, src);
    send(b, false, src);
  }
}
// Background tabs get no animation frames: still let go of everything.
setInterval(() => document.visibilityState === 'hidden' && sendNothing(), 500);

// --- pause (stage 12) ----------------------------------------------------------------------
/** A live fight this page could pause or unpause (the room's Settings must allow it). */
function canPauseNow() {
  if (!attached || !pub?.pauseEnabled || pub.phase !== 'tournament') return false;
  const t = pub.tournament;
  const m = t?.matches[t.currentIndex ?? -1];
  return m?.status === 'fighting' || !!pub.pause;
}
async function pause(on) {
  const res = await emit(socket, 'pad:pause', { on });
  if (!res.ok) view.toast(res.error);
}
/** Start / Esc: pause, or unpause if I'm the one who paused (or stop the 3-2-1). */
function pauseKey() {
  if (!canPauseNow()) return;
  const p = pub.pause;
  if (!p || p.resumeAt) return pause(true);
  if (p.byId === me?.playerId) return pause(false);
}

async function ready() {
  const m = myMatch();
  if (!attached || !me?.match || me.match.ready || m?.status !== 'waiting') return;
  const res = await emit(socket, 'pad:ready');
  if (!res.ok) view.toast(res.error);
}

// --- painting ------------------------------------------------------------------------
const nameOf = (id) => pub?.players.find((p) => p.id === id)?.name ?? '?';
const colorOf = (id) => pub?.players.find((p) => p.id === id)?.color ?? '#888';

function devText() {
  const ok = allowed();
  const parts = [];
  if (ok.gamepad) {
    parts.push(gamepads.names.length
      ? `<span class="on">🎮 ${esc(shortPad(gamepads.names[0]))}</span>`
      : `<span class="blink">${tr("🎮 Press any button on your gamepad to connect")}</span>`);
  } else parts.push(`<span class="off">${tr("🎮 off in this room")}</span>`);
  parts.push(ok.keyboard ? `<span class="on">${tr("⌨ Keyboard")}</span>` : `<span class="off">${tr("⌨ off in this room")}</span>`);
  return parts.join('');
}

function cardHtml() {
  const gameLink = `/?room=${esc(urlRoom || session()?.roomCode || '')}`;
  if (attachError === 'replaced') return `<b>${tr("This page was opened in another tab.")}</b><p>${tr("That tab takes your controls now.")}</p><button class="px-btn" id="pcRetry">${tr("Use this tab instead")}</button>`;
  if (attachError === 'closed') return `<b>${tr("The host closed the room.")}</b>`;
  if (!attached) {
    if (attachError && attachError !== 'none') return `<b>${esc(tr(attachError))}</b><p><a class="px-btn" href="${gameLink}">${tr("Open the game page")}</a></p>`;
    return `<b>${tr("Join on the game page first")}</b><p>${tr("Open the game page in")} <b>${tr("this browser")}</b>${tr(", join the room and do the rounds there. This page then plays as you.")}</p>
      <p><a class="px-btn" href="${gameLink}" target="_blank">${tr("Open the game page")}</a> <button class="px-btn dark" id="pcRetry">${tr("I've joined")}</button></p>`;
  }
  const ok = allowed();
  if (!ok.gamepad && !ok.keyboard) return `<b>${tr("The host switched PC controls off for this room.")}</b><p>${tr("Play on the game page (your phone or the other tab). You can still watch here.")}</p>`;
  if (!pub || pub.phase === 'lobby' || pub.phase === 'create' || pub.phase === 'survey' || pub.phase === 'draft') {
    return `<b>${tr("You're in,")} ${esc(me?.name ?? '')}!</b><p>${tr("Do the rounds on the game page. Once the abilities are picked, come back here: this tab watches the fights and takes your")} ${ok.gamepad && ok.keyboard ? tr("gamepad or keyboard") : ok.gamepad ? tr("a gamepad") : tr("the keyboard")}.</p>
      <p class="dim">${tr("Meanwhile, set up your buttons with ⚙ Controls.")}</p>`;
  }
  if (pub.phase === 'tournament') {
    const m = myMatch();
    if (me?.match && m?.status === 'waiting') {
      const vs = `<b style="color:${esc(colorOf(me.match.opponentId))}">${esc(nameOf(me.match.opponentId))}</b>`;
      if (me.match.ready) return `<b>${tr("Ready!")}</b><p>${tr("Waiting for")} ${vs}…</p>`;
      return `<b>${tr("Your fight: you vs")} ${vs}</b><p>${tr("Press")} <b>Start</b> ${tr("on the gamepad or")} <b>Enter</b> ${tr("when you're ready.")}</p><button class="px-btn" id="pcReady">${tr("I'm ready!")}</button>`;
    }
  }
  return '';
}

let lastCard = '';
let lastDev = '';
function paint() {
  const dev = devText();
  if (dev !== lastDev) $('#pcDev').innerHTML = lastDev = dev;
  const live = fighting();
  const card = live ? '' : cardHtml();
  if (card !== lastCard) {
    lastCard = card;
    $('#pcCard').innerHTML = card;
    $('#pcCard').hidden = !card;
    const retry = $('#pcRetry');
    if (retry) retry.onclick = () => { attachError = ''; attach(); };
    const r = $('#pcReady');
    if (r) r.onclick = () => ready();
  }
  $('#pcCard').classList.toggle('pc-side', !!attached && !!pub && ['lobby', 'create', 'survey', 'draft'].includes(pub.phase));
  $('#pcReact').hidden = !attached || pub?.phase !== 'tournament' || live;
  document.body.classList.toggle('pc-fighting', live);
  $('#pcPause').hidden = !canPauseNow();
  $('#pcPause').textContent = pub?.pause && !pub.pause.resumeAt ? tr("Unpause") : tr("Pause");
  paintAbilities();
}
setInterval(() => { const d = devText(); if (d !== lastDev) $('#pcDev').innerHTML = lastDev = d; }, 500);

/** Which device's button names to show next to the abilities. */
function shownDevice() {
  const ok = allowed();
  if (ok.gamepad && (gamepads.names.length || !ok.keyboard)) return 'gamepad';
  return 'keyboard';
}

let abilKey = '';
function paintAbilities(force) {
  const kit = attached && pub?.phase === 'tournament' ? me?.kit : null;
  const el = $('#pcAbil');
  el.hidden = !kit;
  if (!kit) return;
  const dev = shownDevice();
  const key = JSON.stringify([kit.map((k) => [k.name, k.icon?.length]), dev, binds[dev].ab0, binds[dev].ab1, binds[dev].ab2]);
  if (key === abilKey && !force) return;
  abilKey = key;
  el.innerHTML = kit.map((k, i) => {
    const chord = binds[dev][`ab${i}`].find(Boolean);
    return `<div class="pc-ab" data-slot="${i}">
      <span class="pc-ab-icon">${k.icon ? `<img class="px-icon" alt="" src="${gridDataUrl(k.icon, 2)}">` : '✨'}<i class="cd"></i><em></em></span>
      <span class="pc-ab-txt"><b>${esc(k.name)}</b><small>${chord ? esc(chordName(dev, chord)) : tr("not bound")}</small></span>
    </div>`;
  }).join('');
}

let trickId = 0;
let buzz = 0;
let blurred = false;
addEventListener('blur', () => { blurred = true; });
addEventListener('focus', () => { blurred = false; $('#pcFocus').hidden = true; });

/** Every frame: cooldowns, tricks and the "take control again" button. */
function paintFight() {
  const f = attached ? me?.fight : null;
  $('#pcFocus').hidden = !(f && blurred && document.visibilityState === 'visible');
  if (!f || !me?.kit) {
    $('#pcTrick').hidden = true;
    clearInterval(buzz);
    return;
  }
  const now = serverNow();
  hud.querySelectorAll('.pc-ab').forEach((el) => {
    const i = +el.dataset.slot;
    const k = me.kit[i];
    const left = Math.max(0, (f.readyAt[i] ?? 0) - now);
    el.querySelector('.cd').style.height = `${Math.min(100, (100 * left) / Math.max(1, k.cooldown * 1000)).toFixed(1)}%`;
    el.querySelector('em').textContent = f.spent?.[i] ? '✖' : left > 0 ? Math.ceil(left / 1000) : '';
    el.classList.toggle('on', !!f.abilityOn?.[i]);
    el.classList.toggle('passive', k.activation === 'passive');
  });
  const fx = f.phoneFx && now < f.phoneFx.until ? f.phoneFx : null;
  if ((fx?.id ?? 0) !== trickId) {
    trickId = fx?.id ?? 0;
    clearInterval(buzz);
    const box = $('#pcTrick');
    box.hidden = !fx;
    if (fx) {
      const label = ACTIONS.find((a) => a.id === fx.button)?.label ?? fx.button;
      box.innerHTML = fx.kind === 'fakeMessage' ? `<small>${tr("Messages · now")}</small><b>${esc(tr(fx.text ?? ''))}</b>`
        : fx.kind === 'hideButton' ? `🙈 ${tr("Your ")}<b>${esc(tr(label))}</b>${tr(" button is gone!")}`
        : esc(tr(TRICKS[fx.kind] ?? '😵'));
      if (fx.kind === 'buzz') buzz = setInterval(() => gamepads.rumble(200, 0.2, 0.6), 260);
    }
  }
}

// Start once everything above exists.
// Inputs are read about every 8 ms (quicker than the screen refresh, so presses land sooner);
// the HUD is painted once per screen refresh.
setInterval(() => { try { tick(); } catch (e) { console.error(e); } }, 8);
(function loop() {
  try { paintFight(); } catch (e) { console.error(e); }
  requestAnimationFrame(loop);
})();
