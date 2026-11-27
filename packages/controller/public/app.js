import { language, localizeStatic, setLanguage, t as tr } from '/i18n.js';
// Phone controller: one screen per round, the landscape gamepad for fights, and automatic rejoin.
import { getMoveMode, glyphFor, mountGamepad, setMoveMode } from './gamepad.js';
import * as haptics from './haptics.js';
import { paintLook } from '/theme/fighter.js';
import { gridDataUrl } from '/theme/pixel-art.js';
import { openLearn } from '/learn/learn.js';
import { pauseHtml, tickPause, wirePause } from '/learn/pause.js';

const REACTIONS = ['🔥', '😂', '😱', '💀', '👏', '🍿'];
const ROUND_LABEL = { lobby: 'Lobby', create: 'Round 1 · Create', survey: 'Round 2 · Roast survey', draft: 'Round 3 · Blind draft', tournament: 'Round 4 · Tournament', results: 'Results' };

const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const app = $('#app');

// ---------------------------------------------------------------------------
// Connection, session and clock
// ---------------------------------------------------------------------------

const params = new URLSearchParams(location.search);
const urlRoom = (params.get('room') || '').toUpperCase();

const socket = io({
  // Reconnect quickly after a locked screen or a network switch (Wi-Fi to mobile data).
  reconnectionDelay: 300,
  reconnectionDelayMax: 2000,
  timeout: 8000,
  // Straight to a websocket (no slow polling start); falls back to polling if a network blocks it.
  transports: ['websocket', 'polling'],
  tryAllTransports: true,
});

window.__fp = { socket }; // handy when debugging from the browser console

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* private mode */ } },
};
const session = () => store.get('fp-session');

function emit(event, ...args) {
  return new Promise((resolve) =>
    socket.timeout(8000).emit(event, ...args, (err, res) => resolve(err ? { ok: false, error: tr("No answer from the host. Check your connection.") } : res)),
  );
}

let skew = 0; // server clock minus ours
const serverNow = () => Date.now() + skew;
let rtt = null;
// Clock sync: keep the last few samples and trust the one with the quickest round trip
// (it has the least room for error). Presses are stamped with this clock in fights.
const syncSamples = [];
async function measure() {
  if (!socket.connected) return;
  const t0 = Date.now();
  socket.timeout(4000).emit('time:ping', t0, (err, server) => {
    if (err) return;
    const t1 = Date.now();
    rtt = t1 - t0;
    syncSamples.push({ rtt, skew: server + rtt / 2 - t1 });
    if (syncSamples.length > 8) syncSamples.shift();
    skew = syncSamples.reduce((best, x) => (x.rtt < best.rtt ? x : best)).skew;
    paintNet();
  });
}
// More often while fighting, so the clock stays tight.
setInterval(() => (document.body.classList.contains('fighting') || syncSamples.length < 3) && measure(), 1000);
setInterval(() => !document.body.classList.contains('fighting') && measure(), 5000);
// The host measures our lag during matches; just answer.
socket.on('net:ping', (ack) => typeof ack === 'function' && ack());

let pub = null; // public room state
let me = null; // private state
let joined = false;
let joinMessage = '';

// --- rejoin after a locked screen, refresh or dropped connection ---
let offlineTimer = null;
socket.on('connect', async () => {
  clearTimeout(offlineTimer);
  $('#offline').hidden = true;
  measure();
  const s = session();
  if (!s) return render();
  if (urlRoom && urlRoom !== s.roomCode) {
    store.del('fp-session');
    return render();
  }
  const res = await emit('player:resume', s);
  if (res.ok) {
    joined = true;
    keepAwake();
  } else {
    store.del('fp-session');
    leaveGame(res.error);
  }
  render();
});
socket.on('disconnect', () => {
  // Only show the overlay if it takes more than a moment.
  clearTimeout(offlineTimer);
  offlineTimer = setTimeout(() => { if (joined) $('#offline').hidden = false; }, 800);
  rtt = null;
  paintNet();
});
socket.io.on('reconnect_attempt', (n) => ($('#offlineWhy').textContent = n > 3 ? `${tr("Try ")}${n}${tr(". Is the host's laptop still on?")}` : ''));
// Back from a locked screen: reconnect now instead of waiting for the backoff timer.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (!socket.connected) socket.connect();
  else measure();
  keepAwake();
});
addEventListener('pageshow', (e) => e.persisted && !socket.connected && socket.connect());
addEventListener('online', () => !socket.connected && socket.connect());

socket.on('room:state', (s) => {
  pub = s;
  setLanguage(s.language);
  render();
});
socket.on('player:private', (p) => {
  me = p;
  render();
});
socket.on('fight:hit', (h) => haptics.hit(h.damage, h.blocked));
socket.on('session:replaced', () => leaveGame(tr("You opened the game on another tab or phone."), false));
socket.on('player:kicked', () => { store.del('fp-session'); leaveGame(tr("The host removed you from the room.")); });
socket.on('room:closed', (why) => { store.del('fp-session'); leaveGame(why); });

function leaveGame(msg, clear = true) {
  joined = false;
  me = null;
  pub = null;
  joinMessage = tr(msg || '');
  if (clear) store.del('fp-session');
  render();
}

// Keep the screen on during a game so phones don't lock mid-round (where supported).
let wakeLock = null;
async function keepAwake() {
  try {
    if (joined && 'wakeLock' in navigator && !wakeLock && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => (wakeLock = null));
    }
  } catch { /* not allowed yet; retried on the next tap */ }
}
addEventListener('pointerdown', keepAwake, { passive: true });

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------

let screen = null; // { key, update?, unmount?, timer? }
const nameOf = (id) => pub?.players.find((p) => p.id === id)?.name ?? '?';
const colorOf = (id) => pub?.players.find((p) => p.id === id)?.color ?? '#888';
const self = () => pub?.players.find((p) => p.id === me?.playerId);

function screenKey() {
  if (!joined) return 'join';
  // Wait until both views describe the same round (they arrive as two messages).
  if (!pub || !me || me.phase !== pub.phase) return 'loading';
  switch (pub.phase) {
    case 'survey': {
      if (!me.survey || me.survey.status === 'writing') return 'survey-writing';
      const idx = me.survey.answers.findIndex((a) => a === null);
      return idx === -1 ? 'survey-done' : `survey-${idx}`;
    }
    case 'draft':
      if (!me.draft || me.draft.status === 'writing') return 'draft-writing';
      return me.draft.picks ? 'draft-locked' : 'draft';
    case 'create':
      if (me.create?.status === 'working') return 'create-working';
      return me.create?.submitted ? 'create-done' : 'create';
    case 'tournament': {
      const m = pub.tournament?.matches[pub.tournament.currentIndex];
      if (me.match && m && m.status !== 'waiting') return `fight-${me.match.index}`;
      if (me.match) return `ready-${me.match.index}`;
      return 'between';
    }
    default:
      return pub.phase;
  }
}

const SCREENS = {
  join: joinScreen,
  loading: () => portrait(`<p class="muted center">${tr("Joining…")}</p>`),
  lobby: lobbyScreen,
  create: createScreen,
  'create-done': createDoneScreen,
  'create-working': createWorkingScreen,
  'survey-writing': () => portrait(`<div class="panel center"><div class="big-emoji">🤔</div><h2>${tr("Thinking up questions…")}</h2><p class="muted">${tr("The AI is writing questions about")} ${me.survey ? `<b style="color:${esc(colorOf(me.survey.targetId))}">${esc(me.survey.targetName)}</b>` : tr("your friend")}${tr(". Start remembering their worst stories.")}</p></div>`),
  'survey-done': surveyDoneScreen,
  draft: draftScreen,
  'draft-writing': draftWritingScreen,
  'draft-locked': draftLockedScreen,
  between: betweenScreen,
  results: resultsScreen,
};

function render() {
  const key = screenKey();
  const locale = language();
  if (!screen || screen.key !== key || screen.locale !== locale) {
    screen?.unmount?.();
    app.innerHTML = '';
    const make = SCREENS[key] ?? (key.startsWith('survey-') ? surveyScreen : key.startsWith('fight-') ? fightScreen : key.startsWith('ready-') ? readyScreen : null);
    screen = { key, locale, ...(make ? make() ?? {} : {}) };
    window.scrollTo(0, 0);
  }
  screen.update?.();
  paintHeader();
  tickTimer();
  paintPause();
}

// ---------------------------------------------------------------------------
// Stage 12: Learn (every screen) and pause
// ---------------------------------------------------------------------------

const learnFab = document.createElement('button');
learnFab.id = 'learnFab';
learnFab.type = 'button';
learnFab.dataset.roomText = '📖 Learn';
learnFab.dataset.roomAriaLabel = 'Learn: every effect in the game and how they interact';
learnFab.onclick = () => openLearn();
document.body.appendChild(learnFab);
document.addEventListener('roomlanguagechange', () => localizeStatic(document));
localizeStatic(document);
let joinDraft = null;

/** A fight is on right now (anyone's). */
function liveFight() {
  const t = pub?.tournament;
  const m = t?.matches[t.currentIndex ?? -1];
  return pub?.phase === 'tournament' && m?.status === 'fighting';
}
/** Can this phone pause now? (Pausing again during the 3-2-1 counts too.) */
const canPause = () => !!(joined && pub?.pauseEnabled && liveFight() && (!pub.pause || pub.pause.resumeAt));

async function setPause(on) {
  const res = await emit('player:pause', { on });
  if (!res.ok) showError(res);
  return res;
}

/** The server's clock, frozen while the fight is paused (cooldown rings stand still). */
const fightClock = () => (pub?.pause ? pub.pause.at : serverNow());

let pauseEl = null;
let pauseKey = '';
function paintPause() {
  const p = joined && liveFight() ? pub?.pause : null;
  if (!p) {
    pauseEl?.remove();
    pauseEl = null;
    pauseKey = '';
    return;
  }
  // On the fight screen it sits inside the gamepad, so it turns with it when the phone is held sideways.
  const parent = document.getElementById('pad') ?? document.body;
  const key = JSON.stringify([p, me?.kit, pub.players.map((x) => [x.id, x.name, x.color]), parent.id]);
  if (pauseEl && pauseEl.parentElement === parent && key === pauseKey) return;
  pauseKey = key;
  if (!pauseEl || pauseEl.parentElement !== parent) {
    pauseEl?.remove();
    pauseEl = document.createElement('div');
    parent.appendChild(pauseEl);
  }
  pauseEl.className = `pz ${parent === document.body ? '' : 'pz-inside'}`;
  pauseEl.innerHTML = pauseHtml(pub, { meId: me?.playerId ?? null, kit: me?.kit ?? null });
  wirePause(pauseEl, { onPause: (on) => setPause(on), learnParent: parent === document.body ? undefined : parent });
  tickPause(pauseEl, serverNow());
}
setInterval(() => pauseEl && tickPause(pauseEl, serverNow()), 200);

/** Portrait layout with the shared header. Returns nothing; screens fill #body. */
function portrait(bodyHtml) {
  app.innerHTML = `
    <div class="top">
      <div class="me"><span class="dot" id="hdrDot"></span><span id="hdrName"></span></div>
      <div class="timer" id="hdrTimer"></div>
    </div>
    <div class="spread"><div class="round" id="hdrRound"></div><div class="net" id="hdrNet"></div></div>
    <div id="body">${bodyHtml}</div>
    <div class="error" id="err"></div>`;
}

function paintHeader() {
  if (!$('#hdrName') || !me || !pub) return paintNet();
  $('#hdrName').textContent = me.name;
  $('#hdrDot').style.background = self()?.color ?? '#888';
  $('#hdrRound').textContent = `${tr(ROUND_LABEL[pub.phase])} · ${pub.code}`;
  paintNet();
}

function paintNet() {
  const el = $('#hdrNet');
  if (!el) return;
  el.textContent = !socket.connected ? tr('● offline') : rtt == null ? tr('● connected') : `● ${rtt}${tr(" ms")}`;
  el.classList.toggle('bad', !socket.connected || (rtt ?? 0) > 300);
}

function tickTimer() {
  const left = pub?.deadline ? Math.max(0, Math.ceil((pub.deadline - serverNow()) / 1000)) : null;
  const text = left == null ? '' : left >= 60 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : `${left}${tr("s")}`;
  if (screen?.timer) screen.timer(text, left != null && left <= 10);
  const t = $('#hdrTimer');
  if (t) {
    t.textContent = text;
    t.classList.toggle('low', left != null && left <= 10);
  }
}
setInterval(tickTimer, 250);

function showError(res) {
  const el = $('#err');
  if (el) el.textContent = res.ok ? '' : tr(res.error);
  return res.ok;
}

async function submit(phase, data) {
  return showError(await emit('player:submit', { phase, data }));
}

// --- Join -------------------------------------------------------------------

function joinScreen() {
  const s = session();
  app.innerHTML = `
    <h1>Party Fighter</h1>
    <div class="panel">
      <label class="field" for="room">${tr("Room code")}</label>
      <input type="text" id="room" class="code-input" maxlength="4" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="ABCD" />
      <label class="field" for="name">${tr("Your name")}</label>
      <input type="text" id="name" maxlength="16" autocomplete="nickname" placeholder="${tr("Name")}" />
      <label class="field">${tr("Colour")}</label>
      <div class="swatches" id="swatches"></div>
      <div style="height:18px"></div>
      <button class="wide" id="join">${tr("Join")}</button>
      <div class="error" id="err">${esc(joinMessage)}</div>
    </div>
    <p class="muted small center">${tr("Tip: keep this page open. If your screen locks, you'll jump straight back in.")}</p>`;
  const room = $('#room');
  room.value = joinDraft?.code ?? (urlRoom || s?.roomCode || '');
  $('#name').value = joinDraft?.name ?? store.get('fp-name') ?? '';
  joinDraft = null;
  let color = store.get('fp-color');
  let info = null;

  async function loadRoom() {
    const code = room.value.trim().toUpperCase();
    info = null;
    if (code.length === 4) {
      try {
        const r = await fetch(`/api/rooms/${encodeURIComponent(code)}`);
        const next = r.ok ? await r.json() : null;
        if (!room.isConnected || room.value !== code) return;
        info = next;
        if (info?.language && setLanguage(info.language)) {
          joinDraft = { code, name: $('#name').value };
          render();
          return;
        }
        $('#err').textContent = r.ok ? (info.phase !== 'lobby' ? tr("That game has already started. Wait for the next one!") : '') : `${tr("No room with code ")}${code}${tr(". Check the big screen!")}`;
      } catch { /* offline: the join call will say so */ }
    }
    paintSwatches();
  }
  function paintSwatches() {
    const colors = info?.colors ?? ['#e74c3c', '#3498db', '#2ecc71', '#f1c40f', '#9b59b6', '#e67e22', '#1abc9c', '#ff6fb5'];
    const taken = new Set(info?.taken ?? []);
    if (!color || taken.has(color.toLowerCase())) color = colors.find((c) => !taken.has(c.toLowerCase()));
    $('#swatches').innerHTML = colors.map((c) => `<button class="swatch ${c === color ? 'sel' : ''} ${taken.has(c.toLowerCase()) ? 'taken' : ''}"
      style="background:${c}" data-c="${c}" aria-label="${tr("colour ")}${c}" ${taken.has(c.toLowerCase()) ? 'disabled' : ''}></button>`).join('');
    app.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => { color = b.dataset.c; paintSwatches(); }));
  }
  room.addEventListener('input', () => {
    room.value = room.value.toUpperCase().replace(/[^A-Z]/g, '');
    loadRoom();
  });
  loadRoom();
  if (room.value) $('#name').focus();

  $('#join').onclick = async () => {
    const name = $('#name').value.trim();
    if (!name) return ($('#err').textContent = tr("Type your name first."));
    store.set('fp-name', name);
    store.set('fp-color', color);
    $('#join').disabled = true;
    const res = await emit('player:join', { roomCode: room.value.trim().toUpperCase(), name, color });
    $('#join').disabled = false;
    if (!res.ok) return ($('#err').textContent = tr(res.error));
    store.set('fp-session', { roomCode: res.roomCode, sessionToken: res.sessionToken });
    joined = true;
    joinMessage = '';
    keepAwake();
    render();
  };
}

// --- Movement setting: D-pad or floating joystick (remembered on this phone) ----

function movePanel() {
  return `<div class="panel"><h3>${tr("Fight controls")}</h3>
    <div class="move-pick"><button class="secondary" data-m="dpad">${tr("✚ D-pad")}</button><button class="secondary" data-m="stick">${tr("🕹 Joystick")}</button></div>
    <p class="muted small" id="moveHelp"></p></div>`;
}
function bindMovePanel() {
  const paintPick = () => {
    const mode = getMoveMode();
    document.querySelectorAll('.move-pick button').forEach((b) => b.classList.toggle('sel', b.dataset.m === mode));
    const help = $('#moveHelp');
    if (help) help.textContent = mode === 'stick'
      ? tr("Put your left thumb anywhere on the left side and slide: sideways walks, up jumps, down crouches.")
      : tr("Four arrows under your left thumb. Slide between them for diagonals.");
  };
  document.querySelectorAll('.move-pick button').forEach((b) => (b.onclick = () => { setMoveMode(b.dataset.m); paintPick(); }));
  paintPick();
}

// --- Lobby ------------------------------------------------------------------

function lobbyScreen() {
  portrait(`
    <div class="panel center" id="youCard"><div class="big-emoji">🥊</div><h2>${tr("You're in!")}</h2><p class="muted" id="lobbyMsg"></p>
      <button class="wide" id="vipStart" hidden>${tr("Everybody's in!")}</button></div>
    <div class="panel"><h3>${tr("Players")} <span class="muted" id="count"></span></h3><div class="players" id="players"></div></div>
    ${movePanel()}
    <button class="secondary wide" id="leave">${tr("Leave room")}</button>`);
  bindMovePanel();
  $('#vipStart').onclick = async () => showError(await emit('player:start'));
  $('#leave').onclick = async () => {
    await emit('player:leave');
    leaveGame('');
  };
  return {
    update() {
      const vip = self()?.isVip;
      const enough = pub.players.length >= 2;
      $('#vipStart').hidden = !vip;
      $('#vipStart').disabled = !enough;
      $('#lobbyMsg').textContent = vip
        ? enough ? tr("You're the VIP: start when everyone is in.") : tr("You're the VIP. Waiting for at least one more player…")
        : tr("Waiting for the VIP or the host to start…");
      $('#youCard').style.borderTop = `6px solid ${self()?.color ?? '#888'}`;
      $('#count').textContent = `(${pub.players.length}/8)`;
      $('#players').innerHTML = pub.players.map((p) => `<span class="chip ${p.connected ? '' : 'off'}"><span class="dot" style="background:${esc(p.color)}"></span>${esc(p.name)}${p.isVip ? ' <span class="badge gold">VIP</span>' : ''}${p.bot ? ` <span class="badge">🤖 ${esc(p.bot)}</span>` : ''}</span>`).join('');
    },
  };
}

// --- Round 1: create (stage 6: the photo becomes your pixel fighter) ------------

const POSE_SHOW = [['idle', 60], ['walk', 50], ['punch', 18], ['idle', 20], ['kick', 22], ['idle', 20], ['lowKick', 22], ['jump', 24], ['airKick', 22], ['block', 30], ['backKick', 28], ['cast', 30], ['hit', 14], ['win', 60]];

/** A canvas that plays the fighter through its moves (so you see every animation works). */
function fighterShow(canvas, getLook) {
  let i = 0, t = 0, raf = 0, last = 0;
  const step = (now) => {
    raf = requestAnimationFrame(step);
    if (now - last < 1000 / 30) return;
    last = now;
    const [pose, len] = POSE_SHOW[i];
    t += 2; // 30 fps drawing, the game's 60 ticks a second
    if (t >= len * 2) { t = 0; i = (i + 1) % POSE_SHOW.length; }
    paintLook(canvas, getLook(), { pose, tick: t, color: self()?.color, seed: me?.playerId });
  };
  raf = requestAnimationFrame(step);
  return () => cancelAnimationFrame(raf);
}

/** Shrink a photo on the phone before sending: longest side 768 px, JPEG. */
function shrinkPhoto(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 768 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => reject(new Error(tr("Couldn't read that photo. Try a JPEG or PNG.")));
    img.src = URL.createObjectURL(file);
  });
}

/** Wires the photo buttons inside `root`; calls back once a photo is sent. */
function photoPicker(onSent) {
  const send = async (input) => {
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    try {
      const data = await shrinkPhoto(f);
      const ok = await submit('create', { kind: 'photo', image: data });
      if (ok) onSent?.();
    } catch (e) {
      showError({ ok: false, error: e.message });
    }
  };
  $('#takePhoto').onclick = () => $('#cam').click();
  $('#uploadPhoto').onclick = () => $('#file').click();
  $('#cam').onchange = () => send($('#cam'));
  $('#file').onchange = () => send($('#file'));
}

const PHOTO_BUTTONS = `
  <div class="photo-btns">
    <button id="takePhoto">${tr("📷 Take photo")}</button>
    <button id="uploadPhoto" class="secondary">${tr("🖼️ Upload")}</button>
  </div>
  <input type="file" id="cam" accept="image/*" capture="user" hidden />
  <input type="file" id="file" accept="image/*" hidden />`;

function createScreen() {
  const had = !!self()?.look;
  portrait(`
    <div class="panel">
      <h2>${tr("Make your fighter")}</h2>
      <p class="muted">${tr("Take or pick a photo of yourself (or anything with arms and legs). Full body is best. The AI turns it into your pixel fighter.")}</p>
      <p class="warn" id="rejected" hidden></p>
      ${PHOTO_BUTTONS}
      <div style="height:12px"></div>
      ${had ? `<button class="wide" id="keep">${tr("Keep my fighter from last game")}</button><div style="height:10px"></div>` : ''}
      <button class="secondary wide" id="random">${tr("🎲 Surprise me (random fighter)")}</button>
      <p class="muted small">${tr("Your photo goes only to the host's computer and its AI. It isn't saved.")}</p>
    </div>
    <div class="panel">
      <h3>${tr("Saved fighters")}</h3>
      <p class="muted small">${tr("Play a fighter saved after an earlier game: same look and the same 5 abilities, and nobody gets asked about you this round.")}</p>
      <button class="secondary wide" id="loadSaved">${tr("📂 Load saved fighter")}</button>
      <div id="savedList"></div>
      <div style="height:10px"></div>
      <button class="secondary wide" id="loadFile">${tr("📄 Load from a file")}</button>
      <input type="file" id="presetFile" accept=".json,application/json,text/plain" hidden />
    </div>`);
  photoPicker();
  $('#random').onclick = () => submit('create', { kind: 'random' });
  if (had) $('#keep').onclick = () => submit('create', { kind: 'keep' });
  $('#loadSaved').onclick = () => savedList($('#savedList'));
  $('#loadFile').onclick = () => $('#presetFile').click();
  $('#presetFile').onchange = async () => {
    const f = $('#presetFile').files?.[0];
    $('#presetFile').value = '';
    if (!f) return;
    if (f.size > 400_000) return showError({ ok: false, error: tr("That file is too big to be a saved fighter.") });
    submit('create', { kind: 'file', file: await f.text() });
  };
  return {
    update() {
      const r = $('#rejected');
      const bad = me.create?.status === 'rejected';
      r.hidden = !bad;
      if (bad) r.textContent = `${tr(me.create.message)}${tr(" Try another photo.")}`;
    },
  };
}

/** The host's saved fighters, each with a Play button. */
async function savedList(el) {
  el.innerHTML = `<p class="muted small center">${tr("Loading…")}</p>`;
  const res = await emit('player:presets');
  if (!showError(res)) return (el.innerHTML = '');
  if (!res.presets.length) {
    el.innerHTML = `<p class="muted small center">${tr("No saved fighters on this host yet. Save yours after a game!")}</p>`;
    return;
  }
  el.innerHTML = res.presets.map((p) => `
    <div class="saved ${p.taken ? 'taken' : ''}">
      <canvas width="72" height="99" class="pixel" data-look="${p.id}"></canvas>
      <div class="body"><b>${esc(p.name)}</b><div class="muted small">${p.abilities.map(esc).join(' · ')}</div></div>
      <button data-play="${p.id}" ${p.taken ? 'disabled' : ''}>${p.taken ? tr("Taken") : tr("Play")}</button>
    </div>`).join('');
  for (const p of res.presets) {
    const c = el.querySelector(`[data-look="${p.id}"]`);
    if (c) paintLook(c, p.look, { pose: 'idle', tick: 0 });
  }
  el.querySelectorAll('[data-play]').forEach((b) => (b.onclick = () => submit('create', { kind: 'preset', id: Number(b.dataset.play) })));
}

function createWorkingScreen() {
  portrait(`
    <div class="panel center">
      <div class="spinner big"></div>
      <h2>${tr("Drawing your fighter…")}</h2>
      <p class="muted" id="progress"></p>
      <p class="muted small">${tr("This takes about half a minute.")}</p>
    </div>`);
  return { update() { $('#progress').textContent = tr(me.create?.message ?? ''); } };
}

function createDoneScreen() {
  portrait(`
    <div class="panel fighter-card">
      <h2>${tr("Fighter ready!")}</h2>
      <canvas id="fighter" width="192" height="264" class="pixel"></canvas>
      <p class="center" id="sig"></p>
      <p class="muted center small" id="vibe"></p>
      <p class="warn" id="rejected" hidden></p>
      <p class="muted center small">${tr("Not you? Try another photo:")}</p>
      ${PHOTO_BUTTONS}
    </div>
    <p class="muted center">${tr("Waiting for everyone else…")}</p>`);
  photoPicker();
  const stop = fighterShow($('#fighter'), () => self()?.look);
  return {
    update() {
      const look = self()?.look;
      $('#sig').textContent = look?.signature && look.signature !== 'a mystery fighter' ? look.signature : tr("A mystery fighter!");
      $('#vibe').textContent = me.create?.vibe ? `“${tr(me.create.vibe)}”` : '';
    },
    unmount: stop,
  };
}

// --- Round 2: roast survey ----------------------------------------------------

/** One answer for the phone's recap; made-up ones show what the AI wrote. */
function answerHtml(sv, i) {
  const made = sv.invented?.[i];
  return `<div class="answer ${made ? 'made' : ''}">
    <div class="small muted">${made ? tr("🎲 The AI made up") : tr("You wrote")} · ${esc(sv.questions[i])}</div>
    <div>${esc(sv.answers[i] ?? '')}</div>
  </div>`;
}

function surveyDoneScreen() {
  portrait(`<div class="panel center"><div class="big-emoji">✍️</div><h2>${tr("All done!")}</h2><p class="muted">${tr("Waiting for everyone else to finish roasting.")}</p></div>
    <div class="panel" id="recap"></div>`);
  const update = () => {
    const sv = me.survey;
    if (!sv) return;
    $('#recap').innerHTML = `<p class="muted">${tr("Your answers about")} <b style="color:${esc(colorOf(sv.targetId))}">${esc(sv.targetName)}</b></p>` + sv.answers.map((_, i) => answerHtml(sv, i)).join('');
  };
  update();
  return { update };
}

function surveyScreen() {
  const sv = me.survey;
  const idx = sv.answers.findIndex((a) => a === null);
  portrait(`
    <div id="lastMade"></div>
    <div class="panel">
      <p class="muted">${tr("You're writing about")} <b style="color:${esc(colorOf(sv.targetId))}">${esc(sv.targetName)}</b> ${tr("· question")} ${idx + 1}${tr(" of ")}${sv.questions.length}</p>
      ${sv.categories?.[idx] ? `<span class="chip cat">${esc(tr(sv.categories[idx]))}</span>` : ''}
      <h2>${esc(sv.questions[idx])}</h2>
      <textarea id="answer" rows="4" maxlength="280" placeholder="${tr("Tell us the story…")}"></textarea>
      <div class="spread small muted"><span>${tr("Real stories work best. Only you and the AI see who wrote it.")}</span><span id="chars">0/280</span></div>
      <div style="height:10px"></div>
      <div class="row" style="flex-wrap:nowrap">
        <button class="secondary" id="madeUp" style="flex:1">${tr("🎲 Make something up")}</button>
        <button id="send" style="flex:1">${tr("Send")}</button>
      </div>
    </div>`);
  const box = $('#answer');
  const draftKey = `fp-draft-${pub.code}-${sv.targetId}-${idx}`;
  box.value = sessionStorage.getItem(draftKey) || ''; // survives a reload or lock mid-typing
  const count = () => ($('#chars').textContent = `${box.value.length}/280`);
  box.oninput = () => { sessionStorage.setItem(draftKey, box.value); count(); };
  count();
  // No idea? The AI invents an answer in the spirit of the question (a backup line if the AI is off).
  $('#madeUp').onclick = async () => {
    $('#madeUp').disabled = $('#send').disabled = true;
    const ok = await submit('survey', { questionIndex: idx, answer: '', madeUp: true });
    if (ok) sessionStorage.removeItem(draftKey);
    else $('#madeUp').disabled = $('#send').disabled = false;
  };
  $('#send').onclick = async () => {
    if (!box.value.trim()) return ($('#err').textContent = tr("Write something, or tap \"Make something up\"."));
    $('#send').disabled = true;
    const ok = await submit('survey', { questionIndex: idx, answer: box.value });
    if (ok) sessionStorage.removeItem(draftKey);
    else $('#send').disabled = false;
  };
  // The answer the AI made up for the previous question (it arrives a few seconds after the tap).
  const update = () => {
    const cur = me.survey;
    const prev = idx - 1;
    $('#lastMade').innerHTML = cur && prev >= 0 && cur.invented?.[prev] ? `<div class="panel">${answerHtml(cur, prev)}</div>` : '';
  };
  update();
  return { update };
}

// --- Round 3: blind draft -----------------------------------------------------

const ACTIVATION_LABEL = { charge: '✊ hold to charge', toggle: '🔁 on/off', channel: '✊ hold', passive: '⚙️ passive', ultimate: '⭐ once per fight' };

/** The card's AI-drawn icon, or the emoji for its type until it arrives. */
const cardIcon = (c) => (c.icon ? `<img class="px-icon" alt="" src="${gridDataUrl(c.icon, 3)}">` : glyphFor(c.type));

function draftWritingScreen() {
  portrait(`<div class="panel center"><div class="big-emoji">🧪</div><h2>${tr("Brewing your abilities…")}</h2>
    <p class="muted">${tr("The AI is turning what your friends said about you into 5 secret abilities. You'll pick 3 of them blind.")}</p>
    <p class="muted small" id="draftWho"></p></div>`);
  return {
    update() {
      const ready = pub?.kitsReady?.length ?? 0;
      const el = $('#draftWho');
      if (el) el.textContent = ready ? `${ready}${tr(" of ")}${pub.players.length}${tr(" fighters ready")}` : '';
    },
  };
}

function draftScreen() {
  // A saved fighter starts with last game's 3 picks selected.
  const picks = new Set(me.draft.suggested ?? []);
  portrait(`
    <h2>${tr("Pick 3 of 5")}</h2>
    <p class="muted">${me.draft.suggested ? tr("Your saved fighter: last game's 3 are picked. Lock in, or swap some.") : tr("You only get hints. The full ability is revealed the first time you use it.")}</p>
    <div id="cards"></div>
    <div style="height:8px"></div>
    <button class="wide" id="lock" disabled>${tr("Lock in (0/3)")}</button>`);
  const paint = () => {
    $('#cards').innerHTML = me.draft.cards.map((c) => `
      <div class="card ${picks.has(c.id) ? 'picked' : ''}" data-card="${c.id}" role="button">
        <div class="icon">${cardIcon(c)}</div>
        <div class="body"><div class="name">${esc(c.name)}</div>
          <div class="row small"><span class="badge">${esc(tr(c.type))}</span><span class="badge">⏱ ${c.cooldown}${tr("s")}</span>${c.activation && c.activation !== 'tap' ? `<span class="badge">${esc(tr(ACTIVATION_LABEL[c.activation] ?? c.activation))}</span>` : ''}</div>
          <div class="muted small">${esc(c.hint)}</div></div>
        <div class="check">${picks.has(c.id) ? '✅' : ''}</div>
      </div>`).join('');
    app.querySelectorAll('[data-card]').forEach((el) => (el.onclick = () => {
      const id = Number(el.dataset.card);
      if (picks.has(id)) picks.delete(id);
      else if (picks.size < 3) picks.add(id);
      paint();
    }));
    $('#lock').disabled = picks.size !== 3;
    $('#lock').textContent = `${tr("Lock in (")}${picks.size}/3)`;
  };
  paint();
  $('#lock').onclick = () => submit('draft', { picks: [...picks] });
  // Icons arrive a little after the cards: repaint when they do.
  let iconKey = me.draft.cards.map((c) => (c.icon ? 1 : 0)).join('');
  return {
    update() {
      const k = me.draft?.cards.map((c) => (c.icon ? 1 : 0)).join('') ?? '';
      if (k !== iconKey && me.draft?.cards.length) { iconKey = k; paint(); }
    },
  };
}

function draftLockedScreen() {
  const d = me.draft;
  portrait(`
    <h2>${tr("Locked in!")}</h2>
    ${d.picks.map((i) => `<div class="card picked"><div class="icon">${cardIcon(d.cards[i])}</div><div class="body"><div class="name">${esc(d.cards[i].name)}</div><div class="muted small">${esc(d.cards[i].hint)}</div></div></div>`).join('')}
    <p class="muted center">${tr("Waiting for everyone else…")}</p>`);
}

// --- Round 4: tournament ------------------------------------------------------

// --- On a computer: the PC play page (stage 11) --------------------------------

/** A computer with a mouse (not a phone or tablet). */
const onComputer = () => matchMedia('(hover: hover) and (pointer: fine)').matches && !matchMedia('(any-pointer: coarse)').matches;
const pcAllowed = () => !!(pub?.controls?.gamepad || pub?.controls?.keyboard);
function pcPanel() {
  if (!onComputer() || !pcAllowed()) return '';
  const c = pub.controls;
  const what = c.gamepad && c.keyboard ? tr("a gamepad or the keyboard") : c.gamepad ? tr("a gamepad") : tr("the keyboard");
  return `<div class="panel pc-panel"><h3>${tr("🖥 On a computer?")}</h3>
    <p class="small">${tr("Open the")} <b>${tr("PC play page")}</b>${tr(": it shows the fights live and you play with")} ${what}. Keep it in front while you fight.</p>
    <button class="wide" id="openPc">${tr("Open the PC play page")}</button></div>`;
}
function bindPcPanel() {
  const b = $('#openPc');
  if (b) b.onclick = () => window.open(`/pc?room=${encodeURIComponent(pub.code)}`, 'fp-pc');
}

function readyScreen() {
  portrait(`
    ${pcPanel()}
    <div class="panel center">
      <div class="round">${tr("Your fight")}</div>
      <div class="vs" style="margin:14px 0"><h2 style="color:${esc(self()?.color)}">${esc(me.name)}</h2><b>${tr("VS")}</b><h2 id="foe"></h2></div>
      <p>${tr("📱↪️ Turn your phone sideways and get your thumbs ready.")}</p>
      <button class="wide" id="ready">${tr("I'm ready!")}</button>
      <p class="muted small" id="readyMsg"></p>
    </div>
    ${movePanel()}
    ${standingsPanel()}`);
  bindMovePanel();
  bindPcPanel();
  $('#foe').textContent = nameOf(me.match.opponentId);
  $('#foe').style.color = colorOf(me.match.opponentId);
  $('#ready').onclick = async () => {
    goFullscreen(); // needs this tap; Android only, iPhones ignore it
    await submit('tournament', { ready: true });
  };
  return {
    update() {
      $('#ready').hidden = me.match?.ready;
      $('#readyMsg').textContent = me.match?.ready ? tr("Ready! Waiting for your opponent…") : tr("The fight starts when you both tap ready, or when the timer runs out.");
    },
  };
}

function goFullscreen() {
  const el = document.documentElement;
  try {
    if (!document.fullscreenElement && el.requestFullscreen) {
      el.requestFullscreen({ navigationUI: 'hide' }).then(() => window.screen.orientation?.lock?.('landscape').catch(() => {})).catch(() => {});
    }
  } catch { /* not supported */ }
}

function fightScreen() {
  const pad = mountGamepad(app, {
    send: (button, down) => socket.connected && socket.emit('player:input', { button, down, t: Math.round(serverNow()) }),
    releaseAll: () => socket.connected && socket.emit('player:releaseAll'),
    serverNow: fightClock,
    keysAllowed: () => pub?.controls?.keyboard !== false && !pub?.pause,
    onPause: () => canPause() && setPause(true),
  });
  return {
    timer: pad.setTimer,
    unmount: pad.unmount,
    update() {
      const m = pub.tournament?.matches[me.match?.index];
      let ko = null;
      if (m?.status === 'done') ko = m.winnerId === me.playerId ? tr("🏆 You win!") : '💥 K.O.';
      pad.update({
        canPause: canPause(),
        paused: !!pub.pause,
        meName: me.name,
        foeName: nameOf(me.match?.opponentId),
        fight: me.fight,
        kit: me.kit,
        ko,
      });
    },
  };
}

function standingsPanel() {
  const t = pub.tournament;
  if (!t) return '';
  return `<div class="panel"><h3>${tr("Standings")}</h3><table><tr><th>${tr("Player")}</th><th>${tr("W")}</th><th>${tr("L")}</th><th>${tr("HP")}</th></tr>${t.standings.map((s) => `
    <tr class="${s.playerId === me.playerId ? 'mine' : ''}"><td><span class="dot" style="background:${esc(colorOf(s.playerId))}"></span> ${esc(nameOf(s.playerId))}</td><td>${s.wins}</td><td>${s.losses}</td><td>${s.hpLeft}</td></tr>`).join('')}</table></div>`;
}

function kitPanel() {
  if (!me.kit) return '';
  return `<div class="panel"><h3>${tr("Your abilities")}</h3>${me.kit.map((k) => `
    <div class="ability"><b>${glyphFor(k.type)} ${esc(k.name)}</b> <span class="badge">${esc(tr(k.type))}</span> <span class="badge">⏱ ${k.cooldown}${tr("s")}</span>
      <div class="small ${k.description ? '' : 'muted'}">${k.description ? esc(k.description) : `${esc(k.hint)}${tr(" · use it once to find out what it really does")}`}</div></div>`).join('')}</div>`;
}

function betweenScreen() {
  portrait(`
    ${pcPanel()}
    <div class="panel" id="now"></div>
    <button class="wide secondary" id="pauseBtn" hidden>${tr("Pause the fight")}</button>
    <div class="panel"><h3>${tr("Send a reaction")}</h3><div class="reactions">${REACTIONS.map((e) => `<button data-e="${e}">${e}</button>`).join('')}</div></div>
    <div id="next"></div>
    <div id="kit"></div>
    <div id="standings"></div>`);
  app.querySelectorAll('[data-e]').forEach((b) => (b.onclick = async () => {
    haptics.tick();
    b.disabled = true;
    setTimeout(() => (b.disabled = false), 500);
    showError(await emit('player:react', { emoji: b.dataset.e }));
  }));
  bindPcPanel();
  $('#pauseBtn').onclick = () => canPause() && setPause(true);
  let lastKit = '';
  let lastStandings = '';
  return {
    update() {
      const t = pub.tournament;
      const m = t?.matches[t.currentIndex];
      if (m) {
        const hp = m.hp ?? m.hpLeft;
        const bar = (id, v) => `<div><div class="spread"><b style="color:${esc(colorOf(id))}">${esc(nameOf(id))}</b><span>${v ?? ''}</span></div><div class="hpbar"><div style="width:${v ?? 100}%"></div></div></div>`;
        $('#now').innerHTML = `<div class="round">${tr("Fight")} ${m.index + 1}${tr(" of ")}${t.matches.length} · ${m.status === 'waiting' ? tr("getting ready") : m.status === 'fighting' ? tr("FIGHTING") : `${esc(nameOf(m.winnerId))}${tr(" wins!")}`}</div>
          <div class="vs" style="margin-top:8px">${bar(m.a, hp?.a)}<b>${tr("VS")}</b>${bar(m.b, hp?.b)}</div>`;
      }
      $('#pauseBtn').hidden = !canPause();
      const n = me.nextMatch;
      $('#next').innerHTML = n
        ? `<div class="panel center"><b>${n.fightsUntil <= 1 ? tr("You're up next") : `${tr("You fight in ")}${n.fightsUntil} matches`}</b> ${tr("against")} <b style="color:${esc(colorOf(n.opponentId))}">${esc(nameOf(n.opponentId))}</b></div>`
        : `<div class="panel center muted">${tr("No fights left for you. Enjoy the show!")}</div>`;
      const k = kitPanel();
      if (k !== lastKit) $('#kit').innerHTML = lastKit = k;
      const s = standingsPanel();
      if (s !== lastStandings) $('#standings').innerHTML = lastStandings = s;
    },
  };
}

// --- Results ------------------------------------------------------------------

function resultsScreen() {
  const top = pub.tournament?.standings[0];
  portrait(`
    <div class="panel center"><div class="big-emoji">🏆</div><h2>${esc(nameOf(top?.playerId))}${tr(" wins!")}</h2>
      <p class="muted">${top?.playerId === me.playerId ? tr("That's you!") : tr("Better luck next time.")}</p></div>
    ${standingsPanel()}
    ${kitPanel()}
    <div class="panel" id="savePanel">
      <h3>${tr("Keep this fighter")}</h3>
      <p class="muted small">${tr("Save your fighter with all 5 abilities to the host's computer and load it next game. Export a file to keep it yourself or take it to another host.")}</p>
      <button class="wide" id="saveFighter">${tr("💾 Save fighter")}</button>
      <div style="height:10px"></div>
      <button class="secondary wide" id="exportFighter">${tr("⬇️ Export file")}</button>
      <p class="muted small center" id="saveMsg"></p>
    </div>
    <p class="muted center">${tr("The host can start a new game with the same players.")}</p>`);
  let file = null;
  const save = async () => {
    const res = await emit('player:saveFighter');
    if (!showError(res)) return null;
    file = res.file;
    $('#saveMsg').textContent = tr("Saved! Pick \"Load saved fighter\" in round 1 next game.");
    return file;
  };
  $('#saveFighter').onclick = save;
  $('#exportFighter').onclick = async () => {
    const f = file ?? (await save());
    if (!f) return;
    const blob = new Blob([JSON.stringify(f)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${f.name.replace(/[^\w-]+/g, '_') || 'fighter'}.fighter.json`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  };
  return {
    update() {
      const sv = me.save;
      $('#savePanel').hidden = !sv?.canSave;
      $('#saveFighter').textContent = sv?.presetId ? tr("💾 Saved (save again)") : tr("💾 Save fighter");
    },
  };
}

render();
