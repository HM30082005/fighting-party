import { t as tr } from '/i18n.js';
// Landscape fight gamepad: D-pad under the left thumb, punch/kick/block plus 3 abilities under the right.
// Sends only changes (press and release). If the phone is upright or rotation-locked, the whole pad is
// rotated 90° so it still works held sideways.
import * as haptics from './haptics.js';
import { gridDataUrl } from '/theme/pixel-art.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const TYPE_GLYPH = { melee: '👊', projectile: '☄️', defence: '🛡️', movement: '💨', ultimate: '⭐', zone: '🪤', support: '💚', curse: '🌀', chaos: '🎲' };
const STATUS_ICONS = {
  Burning: '🔥', Soaked: '💧', Shocked: '⚡', Frozen: '🧊', Poisoned: '☠️', Drunk: '🍺', Stinky: '🦨',
  Slowed: '🐌', Weakened: '🥀', Vulnerable: '🎯', Marked: '❌', Stunned: '💫', Rooted: '🌱',
  Silenced: '🤐', Confused: '😵‍💫', Enraged: '😡', Hyped: '🤩', Shielded: '🛡️',
};
const HOW = { charge: 'Hold to charge, let go to fire.', toggle: 'Tap to switch on, tap again to switch off.', channel: 'Hold to keep it going.', passive: 'Passive: works by itself, no button.', ultimate: 'Ultimate: once per fight.' };
export const glyphFor = (type) => TYPE_GLYPH[String(type).toLowerCase().replace(/[^a-z]/g, '')] ?? '✨';

// --- movement style: the classic D-pad or a floating joystick. Remembered per phone. ---
const MOVE_KEY = 'fp-move';
/** @returns {'dpad' | 'stick'} */
export function getMoveMode() {
  try { return localStorage.getItem(MOVE_KEY) === 'stick' ? 'stick' : 'dpad'; } catch { return 'dpad'; }
}
/** @param {'dpad' | 'stick'} mode */
export function setMoveMode(mode) {
  try { localStorage.setItem(MOVE_KEY, mode === 'stick' ? 'stick' : 'dpad'); } catch { /* private mode */ }
}

// Joystick art: chunky pixel circles drawn once into tiny canvases and scaled up crisp.
function pixelDisc(size, paint) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const r = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const col = paint(Math.hypot(x + 0.5 - r, y + 0.5 - r), x, y, r);
      if (col) { g.fillStyle = col; g.fillRect(x, y, 1, 1); }
    }
  }
  return c.toDataURL();
}
let stickArt = null;
function getStickArt() {
  if (stickArt) return stickArt;
  const base = pixelDisc(30, (d, x, y, r) => {
    if (d > r) return null;
    if (d > r - 1.4) return '#1e1020';
    if (d > r - 3.4) return x + y < r * 1.6 ? '#7a4a72' : x + y > r * 2.5 ? '#3a1f38' : '#5a2e52';
    if (d > r - 4.4) return '#1e1020';
    if (Math.abs(d - r * 0.42) < 0.6) return 'rgba(90, 46, 82, 0.9)'; // inner "neutral" ring
    return (x + y) % 2 ? 'rgba(30, 16, 32, 0.62)' : 'rgba(42, 22, 48, 0.62)';
  });
  const thumb = (lo, mid, hi) => pixelDisc(14, (d, x, y, r) => {
    if (d > r) return null;
    if (d > r - 1.2) return '#1e1020';
    if (x + y < r * 0.95 && d < r - 2) return hi;
    if (x + y > r * 2.5) return lo;
    return mid;
  });
  stickArt = { base, thumb: thumb('#8a5a34', '#d9a66a', '#f6d39a'), thumbOn: thumb('#c8472a', '#ffd25a', '#fff3b0') };
  return stickArt;
}

/**
 * @param {HTMLElement} root
 * @param {{ send: (button: string, down: boolean) => void, releaseAll: () => void, serverNow: () => number, keysAllowed?: () => boolean, onPause?: () => void }} io
 */
export function mountGamepad(root, io) {
  root.innerHTML = `
    <div class="pad" id="pad">
      <div class="pad-top">
        <div class="mine"><div class="spread"><span id="gpMe"></span><span id="gpMeHp"></span></div><div class="hpbar"><div id="gpMeBar"></div></div></div>
        <div class="mid"><div class="timer" id="gpTimer"></div><div class="mid-btns"><button class="move-toggle" id="gpMove" type="button"></button><button class="move-toggle pause-btn" id="gpPause" type="button" aria-label="${tr("Pause the fight")}" hidden>${tr("Pause").toLowerCase()}</button></div></div>
        <div class="foe"><div class="spread"><span id="gpFoeHp"></span><span id="gpFoe"></span></div><div class="hpbar"><div id="gpFoeBar"></div></div></div>
      </div>
      <div class="pad-body">
        <div class="dpad" id="dpad">
          <div class="arrow up">▲</div><div class="arrow down">▼</div><div class="arrow left">◀</div><div class="arrow right">▶</div>
          <div class="nub"></div>
        </div>
        <div class="stick-zone" id="stickZone"></div>
        <div class="stick" id="stick">
          <div class="stick-base"></div>
          <i class="sa up">▲</i><i class="sa down">▼</i><i class="sa left">◀</i><i class="sa right">▶</i>
          <div class="stick-thumb"></div>
        </div>
        <div class="status-strip" id="gpStatus"></div>
        <div class="actions">
          <button class="btn ab ab0" data-b="ab0"><span class="glyph"></span><span class="ring"></span><span class="secs"></span></button>
          <button class="btn ab ab1" data-b="ab1"><span class="glyph"></span><span class="ring"></span><span class="secs"></span></button>
          <button class="btn ab ab2" data-b="ab2"><span class="glyph"></span><span class="ring"></span><span class="secs"></span></button>
          <button class="btn block" data-b="block"><span class="glyph">🛡</span>${tr("BLOCK").toLowerCase()}</button>
          <button class="btn punch" data-b="punch"><span class="glyph">👊</span>${tr("PUNCH").toLowerCase()}</button>
          <button class="btn kick" data-b="kick"><span class="glyph">🦵</span>${tr("KICK").toLowerCase()}</button>
        </div>
      </div>
      <div class="ab-info" id="gpInfo" hidden></div>
      <div class="fake-msg" id="gpFake" hidden></div>
      <div class="ko" id="gpKo" hidden></div>
      <div class="ko count" id="gpCount" hidden></div>
    </div>`;
  const pad = root.querySelector('#pad');
  document.body.classList.add('fighting');

  const held = new Set();
  const press = (b) => {
    if (held.has(b)) return;
    held.add(b);
    haptics.tick();
    io.send(b, true);
    paint();
  };
  const release = (b) => {
    if (!held.has(b)) return;
    held.delete(b);
    io.send(b, false);
    paint();
  };
  const releaseEverything = () => {
    if (held.size === 0) return;
    held.clear();
    io.releaseAll();
    paint();
  };

  function paint() {
    pad.querySelectorAll('.arrow, .sa').forEach((el) => el.classList.toggle('on', held.has(el.classList[1])));
    stick.classList.toggle('pushed', DIRS.some((d) => held.has(d)));
    pad.querySelectorAll('[data-b]').forEach((el) => {
      if (!el.dataset.b.startsWith('ab')) el.classList.toggle('on', held.has(el.dataset.b));
    });
  }

  // --- rotation: lay the pad out landscape whatever the phone does ---
  const rotate = () => {
    pad.classList.toggle('rotated', innerHeight > innerWidth);
    if (stickPointer === null) requestAnimationFrame(restStick);
  };
  addEventListener('resize', rotate);

  // --- D-pad: one finger, direction from the vector to the centre (slide between directions) ---
  const dpad = pad.querySelector('#dpad');
  let dpadPointer = null;
  const DIRS = ['up', 'down', 'left', 'right'];
  function dpadAt(e) {
    const r = dpad.getBoundingClientRect();
    let dx = e.clientX - (r.left + r.width / 2);
    let dy = e.clientY - (r.top + r.height / 2);
    if (pad.classList.contains('rotated')) [dx, dy] = [dy, -dx]; // screen -> pad coordinates
    const radius = Math.min(r.width, r.height) / 2;
    const want = new Set();
    if (Math.hypot(dx, dy) > radius * 0.18) {
      const angle = Math.atan2(dy, dx); // 0 = right, +90° = down
      const deg = (angle * 180) / Math.PI;
      // 8 sectors: diagonals press both (e.g. jump + right).
      if (deg > -67.5 && deg < 67.5) want.add('right');
      if (deg > 112.5 || deg < -112.5) want.add('left');
      if (deg > 22.5 && deg < 157.5) want.add('down');
      if (deg < -22.5 && deg > -157.5) want.add('up');
    }
    for (const d of DIRS) (want.has(d) ? press : release)(d);
  }
  const dpadEnd = (e) => {
    if (e.pointerId !== dpadPointer) return;
    dpadPointer = null;
    DIRS.forEach(release);
  };
  dpad.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    dpadPointer = e.pointerId;
    dpad.setPointerCapture(e.pointerId);
    dpadAt(e);
  });
  dpad.addEventListener('pointermove', (e) => e.pointerId === dpadPointer && dpadAt(e));
  dpad.addEventListener('pointerup', dpadEnd);
  dpad.addEventListener('pointercancel', dpadEnd);
  dpad.addEventListener('lostpointercapture', dpadEnd);

  // --- floating joystick: put a thumb anywhere on the left side, the stick appears under it.
  // Read like a console stick in a fighting game: left/right walk, up jumps, down crouches, diagonals
  // press both. Up and down need a bigger push than left/right so walking never jumps by accident,
  // and a direction lets go a little later than it turns on so it doesn't flicker at the edge.
  const zone = pad.querySelector('#stickZone');
  const stick = pad.querySelector('#stick');
  const body = pad.querySelector('.pad-body');
  const thumb = stick.querySelector('.stick-thumb');
  const art = getStickArt();
  stick.querySelector('.stick-base').style.backgroundImage = `url(${art.base})`;
  thumb.style.setProperty('--thumb', `url(${art.thumb})`);
  thumb.style.setProperty('--thumb-on', `url(${art.thumbOn})`);
  let stickPointer = null;
  let cx = 0;
  let cy = 0;
  /** Screen point -> pad-body coordinates (the pad may be rotated 90°). */
  function bodyPoint(e) {
    const r = pad.getBoundingClientRect();
    const [x, y] = pad.classList.contains('rotated') ? [e.clientY - r.top, r.right - e.clientX] : [e.clientX - r.left, e.clientY - r.top];
    return [x - body.offsetLeft, y - body.offsetTop];
  }
  const stickRadius = () => stick.offsetWidth / 2 || 80;
  function clampCentre() {
    const R = stickRadius();
    const maxX = zone.offsetLeft + zone.offsetWidth - R * 0.6;
    cx = Math.min(Math.max(cx, R * 0.9), Math.max(R * 0.9, maxX));
    cy = Math.min(Math.max(cy, R * 0.9), Math.max(R * 0.9, body.clientHeight - R * 0.9));
  }
  function placeStick(tx = 0, ty = 0) {
    stick.style.left = `${cx}px`;
    stick.style.top = `${cy}px`;
    thumb.style.transform = `translate(${tx}px, ${ty}px)`;
  }
  function restStick() {
    const R = stickRadius();
    cx = zone.offsetLeft + R + 26;
    cy = body.clientHeight - R - 18;
    clampCentre();
    placeStick();
    stick.classList.remove('live');
  }
  function stickAt(e) {
    const R = stickRadius();
    const [px, py] = bodyPoint(e);
    let dx = px - cx;
    let dy = py - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > R) {
      // Dragged past the rim: the base follows the thumb, so turning around is always quick.
      cx = px - (dx / dist) * R;
      cy = py - (dy / dist) * R;
      clampCentre();
      dx = px - cx;
      dy = py - cy;
    }
    const len = Math.hypot(dx, dy);
    const k = len > R ? R / len : 1;
    const nx = (dx * k) / R; // -1..1, +x = right
    const ny = (dy * k) / R; // -1..1, +y = down
    const travel = R * 0.62;
    placeStick(nx * travel, ny * travel);
    const want = new Set();
    const side = (d) => (held.has(d) ? 0.24 : 0.36);
    const vert = (d) => (held.has(d) ? 0.4 : 0.55);
    if (nx > side('right')) want.add('right');
    if (nx < -side('left')) want.add('left');
    if (ny < -vert('up')) want.add('up');
    if (ny > vert('down')) want.add('down');
    for (const d of DIRS) (want.has(d) ? press : release)(d);
  }
  const stickEnd = (e) => {
    if (e.pointerId !== stickPointer) return;
    stickPointer = null;
    DIRS.forEach(release);
    restStick();
  };
  zone.addEventListener('pointerdown', (e) => {
    if (stickPointer !== null) return;
    e.preventDefault();
    stickPointer = e.pointerId;
    try { zone.setPointerCapture(e.pointerId); } catch { /* finger already gone */ }
    [cx, cy] = bodyPoint(e);
    clampCentre();
    stick.classList.add('live');
    stickAt(e);
  });
  zone.addEventListener('pointermove', (e) => e.pointerId === stickPointer && stickAt(e));
  zone.addEventListener('pointerup', stickEnd);
  zone.addEventListener('pointercancel', stickEnd);
  zone.addEventListener('lostpointercapture', stickEnd);

  // --- the switch between the two (also in the lobby and on the "your fight" screen) ---
  const moveBtn = pad.querySelector('#gpMove');
  function applyMoveMode() {
    const mode = getMoveMode();
    if (stickPointer !== null) stickEnd({ pointerId: stickPointer });
    if (dpadPointer !== null) dpadEnd({ pointerId: dpadPointer });
    pad.classList.toggle('move-stick', mode === 'stick');
    moveBtn.textContent = mode === 'stick' ? tr('🕹 stick') : tr('✚ d-pad');
    moveBtn.setAttribute('aria-label', `${tr("Movement: ")}${mode === 'stick' ? tr('joystick') : tr("D-pad")}${tr(". Tap to switch.")}`);
    requestAnimationFrame(restStick);
  }
  moveBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    setMoveMode(getMoveMode() === 'stick' ? 'dpad' : 'stick');
    haptics.tick();
    applyMoveMode();
  });
  applyMoveMode();
  rotate();

  // --- pause (stage 12): only when the host's Settings allow it ---
  const pauseBtn = pad.querySelector('#gpPause');
  pauseBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    haptics.tick();
    releaseEverything();
    io.onPause?.();
  });

  // --- ability info: press and hold an ability button to see what it does ---
  const info = pad.querySelector('#gpInfo');
  let infoFor = null;
  function showInfo(slot) {
    const k = kit[slot];
    if (!k) return;
    infoFor = slot;
    info.innerHTML = `<b>${esc(glyphFor(k.type))} ${esc(k.name)}</b> <span class="badge">${esc(tr(k.type))}</span> <span class="badge">⏱ ${k.cooldown}${tr("s")}</span>
      <div>${k.description ? esc(k.description) : `${esc(k.hint)}<div class="muted small">${tr("Use it once to find out what it really does.")}</div>`}</div>
      ${k.story ? `<div class="muted small">📖 ${esc(k.story)}</div>` : ''}
      ${HOW[k.activation] ? `<div class="muted small">${tr(HOW[k.activation])}</div>` : ''}`;
    info.hidden = false;
  }
  let infoTimer = 0;
  function hideInfo(slot) {
    if (slot !== undefined && slot !== infoFor) return;
    clearTimeout(infoTimer);
    infoFor = null;
    info.hidden = true;
  }
  /** Show the card for a few seconds (when the browser cut the hold short). */
  function flashInfo(slot) {
    showInfo(slot);
    clearTimeout(infoTimer);
    infoTimer = setTimeout(() => hideInfo(slot), 2500);
  }

  // --- buttons: each finger owns the button it pressed until it lifts ---
  // Ability buttons can be shuffled by the opponent (stage 8): button i then fires ability order[i].
  let order = [0, 1, 2];
  pad.querySelectorAll('[data-b]').forEach((el) => {
    const pos = el.dataset.b.startsWith('ab') ? Number(el.dataset.b[2]) : null;
    let owner = null;
    let holdTimer = 0;
    let downAt = 0;
    let b = el.dataset.b;
    let slot = pos;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      owner = e.pointerId;
      downAt = performance.now();
      if (pos !== null) {
        slot = order[pos];
        b = `ab${slot}`;
      }
      try { el.setPointerCapture(e.pointerId); } catch { /* finger already gone */ }
      press(b);
      el.classList.add('on');
      if (slot !== null) {
        clearTimeout(holdTimer);
        holdTimer = setTimeout(() => showInfo(slot), 350);
      }
    });
    const end = (e) => {
      if (e.pointerId !== owner) return;
      owner = null;
      clearTimeout(holdTimer);
      if (slot !== null) {
        // Some phones cancel a long touch themselves (their own long-press gesture).
        // Then keep the card up for a moment instead of losing it.
        if (e.type !== 'pointerup' && performance.now() - downAt > 250) flashInfo(slot);
        else hideInfo(slot);
      }
      release(b);
      el.classList.remove('on');
    };
    // Long-press menus (Android, desktop browsers emulating touch) also open the card.
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (slot !== null) flashInfo(slot);
    });
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('lostpointercapture', end);
  });
  pad.addEventListener('contextmenu', (e) => e.preventDefault());
  // iOS: stop pinch / double-tap zoom and the rubber-band scroll while fighting.
  const stop = (e) => e.preventDefault();
  pad.addEventListener('touchstart', stop, { passive: false });
  pad.addEventListener('touchmove', stop, { passive: false });
  pad.addEventListener('gesturestart', stop);

  // --- keyboard, for testing on a computer: arrows/WASD, J punch, K kick, L block, 1-3 abilities ---
  // Only when the host's advanced room settings allow the keyboard (stage 11).
  const KEYS = {
    ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
    a: 'left', d: 'right', w: 'up', s: 'down', j: 'punch', k: 'kick', l: 'block', 1: 'ab0', 2: 'ab1', 3: 'ab2',
  };
  const keyOf = (e) => KEYS[e.key] ?? KEYS[e.key.toLowerCase?.()];
  const onKeyDown = (e) => {
    const b = keyOf(e);
    if (!b || e.metaKey || e.ctrlKey || e.altKey) return;
    if (io.keysAllowed && !io.keysAllowed()) return;
    e.preventDefault();
    if (!e.repeat) press(b);
  };
  const onKeyUp = (e) => {
    const b = keyOf(e);
    if (b) release(b);
  };
  addEventListener('keydown', onKeyDown);
  addEventListener('keyup', onKeyUp);

  // Let go of everything if the app goes to the background mid-press.
  const onHide = () => document.visibilityState === 'hidden' && releaseEverything();
  document.addEventListener('visibilitychange', onHide);
  addEventListener('blur', releaseEverything);

  // --- state from the server ---
  let fight = null;
  let kit = [];
  function update(view) {
    pauseBtn.hidden = !view.canPause;
    if (view.paused) releaseEverything();
    fight = view.fight;
    kit = view.kit ?? [];
    pad.querySelector('#gpMe').textContent = view.meName;
    pad.querySelector('#gpFoe').textContent = view.foeName;
    if (fight) {
      pad.querySelector('#gpMeHp').textContent = fight.hp;
      pad.querySelector('#gpFoeHp').textContent = fight.opponentHp;
      pad.querySelector('#gpMeBar').style.width = `${fight.hp}%`;
      pad.querySelector('#gpFoeBar').style.width = `${fight.opponentHp}%`;
    }
    applyPhoneFx(fight?.phoneFx ?? null);
    paintAbilities();
    const mine = (fight?.statuses ?? []).map((s) => STATUS_ICONS[s] ?? '').join(' ');
    const ping = fight?.pingMs != null ? `📶 ${fight.pingMs}${tr(" ms")}` : '';
    pad.querySelector('#gpStatus').textContent = view.status ?? [mine, ping].filter(Boolean).join('  ');
    const ko = pad.querySelector('#gpKo');
    ko.hidden = !view.ko;
    ko.textContent = view.ko ?? '';
    if (view.ko) releaseEverything();
  }

  function paintAbilities() {
    [0, 1, 2].forEach((pos) => {
      const el = pad.querySelector(`.ab${pos}`);
      const slot = order[pos];
      const k = kit[slot];
      if (!k) return;
      const g = el.querySelector('.glyph');
      const icon = k.icon ? gridDataUrl(k.icon, 2) : '';
      if (g.dataset.icon !== (icon || k.type)) {
        g.dataset.icon = icon || k.type;
        if (icon) g.innerHTML = `<img class="px-icon" alt="" src="${icon}">`;
        else g.textContent = glyphFor(k.type);
      }
      el.setAttribute('aria-label', k.name);
      el.classList.toggle('passive', k.activation === 'passive');
      el.classList.toggle('spent', !!fight?.spent?.[slot]);
      el.classList.toggle('active', !!fight?.abilityOn?.[slot]);
    });
  }

  // --- tricks the opponent plays on this phone (stage 8). Never the Block button, at most 4 s. ---
  let phoneFxId = 0;
  let phoneFxUntil = 0;
  let buzzTimer = 0;
  function applyPhoneFx(fx) {
    if (!fx) {
      if (phoneFxId) clearPhoneFx();
      return;
    }
    if (fx.id === phoneFxId) return;
    clearPhoneFx();
    phoneFxId = fx.id;
    phoneFxUntil = fx.until;
    pad.classList.add(`fx-${fx.kind}`);
    if (fx.kind === 'hideButton' && fx.button && fx.button !== 'block') pad.querySelector(`[data-b="${fx.button}"]`)?.classList.add('fx-hidden');
    if (fx.kind === 'shuffle' && fx.order) order = fx.order;
    if (fx.kind === 'buzz') buzzTimer = setInterval(() => haptics.hit(4, false), 260);
    if (fx.kind === 'fakeMessage' || fx.kind === 'flipDpad') {
      const box = pad.querySelector('#gpFake');
      box.innerHTML = fx.kind === 'flipDpad' ? `🔄 <b>${getMoveMode() === 'stick' ? tr("Stick") : tr("D-pad")}${tr(" flipped!")}</b>` : `<small>${tr("Messages · now")}</small><b>${esc(tr(fx.text ?? ''))}</b>`;
      box.hidden = false;
    }
    paintAbilities();
  }
  function clearPhoneFx() {
    phoneFxId = 0;
    clearInterval(buzzTimer);
    order = [0, 1, 2];
    pad.className = pad.className.replace(/\bfx-\S+/g, '').trim();
    pad.querySelectorAll('.fx-hidden').forEach((el) => el.classList.remove('fx-hidden'));
    pad.querySelector('#gpFake').hidden = true;
    paintAbilities();
  }

  // Cooldown rings, animated locally from the server's "ready at" times.
  let raf = 0;
  const count = pad.querySelector('#gpCount');
  function frame() {
    raf = requestAnimationFrame(frame);
    if (!fight) return;
    const now = io.serverNow();
    // 3-2-1 countdown, then FIGHT! for a moment.
    const toGo = (fight.startsAt ?? 0) - now;
    const text = toGo > 0 ? String(Math.ceil(toGo / 1000)) : toGo > -700 ? tr("FIGHT!") : '';
    if (count.textContent !== text) {
      count.textContent = text;
      count.hidden = !text || !pad.querySelector('#gpKo').hidden;
    }
    if (phoneFxId && now > phoneFxUntil) clearPhoneFx();
    [0, 1, 2].forEach((pos) => {
      const i = order[pos];
      const k = kit[i];
      if (!k) return;
      const el = pad.querySelector(`.ab${pos}`);
      const left = Math.max(0, (fight.readyAt[i] ?? 0) - now);
      const frac = Math.min(1, left / (k.cooldown * 1000));
      el.style.setProperty('--cd', `${(frac * 100).toFixed(1)}%`);
      el.classList.toggle('cooling', left > 0);
      el.classList.toggle('ready', left === 0);
      el.querySelector('.secs').textContent = fight.spent?.[i] ? '✖' : left > 0 ? Math.ceil(left / 1000) : '';
    });
  }
  frame();

  function setTimer(text, low) {
    const t = pad.querySelector('#gpTimer');
    t.textContent = text;
    t.classList.toggle('low', !!low);
  }

  function unmount() {
    cancelAnimationFrame(raf);
    clearInterval(buzzTimer);
    releaseEverything();
    removeEventListener('resize', rotate);
    removeEventListener('blur', releaseEverything);
    removeEventListener('keydown', onKeyDown);
    removeEventListener('keyup', onKeyUp);
    document.removeEventListener('visibilitychange', onHide);
    document.body.classList.remove('fighting');
    root.innerHTML = '';
  }

  return { update, setTimer, unmount, el: pad, releaseAll: releaseEverything };
}
