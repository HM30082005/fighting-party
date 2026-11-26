// PC play page (stage 11): the binding screen. Click a box, press a button or a chord, done.
// Bindings live in this browser (localStorage), one set for gamepads and one for the keyboard.
import { esc } from '/common.js';
import {
  ACTIONS, DEVICES, SLOTS, chordName, cleanBinds, createCapture, defaultBinds, setBind,
} from '/pc/binds.js';

const STORE_KEY = 'fp-pc-binds-v1';
const CAPTURE_MS = 8000;

export function loadBinds() {
  try { return cleanBinds(JSON.parse(localStorage.getItem(STORE_KEY) || 'null')); } catch { return defaultBinds(); }
}
export function saveBinds(binds) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(binds)); } catch { /* private mode */ }
}

const DEV_LABEL = { gamepad: '🎮 Gamepad', keyboard: '⌨ Keyboard' };

/**
 * @param {HTMLElement} host  where the dialog goes
 * @param {{ binds: () => object, setBinds: (b: object) => void, allowed: () => {gamepad: boolean, keyboard: boolean},
 *           padNames: () => string[], onClose: () => void }} o
 */
export function openControls(host, o) {
  const box = document.createElement('div');
  box.className = 'pc-modal';
  box.innerHTML = `
    <div class="px-panel px-notch pc-ctl" role="dialog" aria-label="Controls">
      <div class="pc-ctl-head">
        <h2 class="px-title">Controls</h2>
        <button class="px-btn" id="ctlDone">Done</button>
      </div>
      <p class="pc-help">Click a box, then press a button, or hold a few together for a combo (like <b>L2 + R2</b>), and let go.
        <b>Esc</b> cancels, <b>✕</b> clears a box. If one binding is part of a bigger one (L2 and L2 + R2), holding the bigger one only does that.
        <b>Start</b> or <b>Enter</b> = ready for your fight.</p>
      <div class="pc-ctl-status" id="ctlStatus"></div>
      <table class="pc-binds">
        <thead><tr><th></th>${DEVICES.map((d) => `<th colspan="${SLOTS}" data-dh="${d}">${DEV_LABEL[d]}</th>`).join('')}</tr></thead>
        <tbody id="ctlRows"></tbody>
      </table>
      <div class="pc-ctl-foot">
        <span id="ctlMsg" class="pc-msg"></span>
        <span class="pc-test">Pressing now: <b id="ctlTest">nothing</b></span>
        <button class="px-btn dark" data-reset="gamepad">Reset gamepad</button>
        <button class="px-btn dark" data-reset="keyboard">Reset keyboard</button>
      </div>
    </div>`;
  host.appendChild(box);
  const $ = (s) => box.querySelector(s);

  /** { device, action, slot, cap, until } while waiting for a press */
  let rec = null;
  let msgTimer = 0;
  const say = (text) => {
    $('#ctlMsg').textContent = text;
    clearTimeout(msgTimer);
    if (text) msgTimer = setTimeout(() => ($('#ctlMsg').textContent = ''), 4000);
  };

  function rows() {
    const b = o.binds();
    let group = '';
    $('#ctlRows').innerHTML = ACTIONS.map((a) => {
      const head = a.group !== group ? `<tr class="grp"><td colspan="${1 + DEVICES.length * SLOTS}">${esc((group = a.group))}</td></tr>` : '';
      const cells = DEVICES.map((d) => Array.from({ length: SLOTS }, (_, i) => {
        const c = b[d][a.id][i];
        const on = rec && rec.device === d && rec.action === a.id && rec.slot === i;
        return `<td><span class="pc-cell ${on ? 'rec' : ''} ${c ? '' : 'empty'}">
          <button class="pc-bind" data-d="${d}" data-a="${a.id}" data-s="${i}" title="Click, then press">${on ? 'Press…' : c ? esc(chordName(d, c)) : '—'}</button>
          ${c && !on ? `<button class="pc-clear" data-d="${d}" data-a="${a.id}" data-s="${i}" title="Clear">✕</button>` : ''}
        </span></td>`;
      }).join('')).join('');
      return `${head}<tr data-row="${a.id}"><th>${esc(a.label)}</th>${cells}</tr>`;
    }).join('');
    box.querySelectorAll('.pc-bind').forEach((el) => (el.onclick = () => {
      const { d, a, s } = el.dataset;
      rec = { device: d, action: a, slot: +s, cap: createCapture(d), until: performance.now() + CAPTURE_MS };
      say(d === 'gamepad' && !o.padNames().length ? 'Press any button on your gamepad to connect it first.' : '');
      el.blur();
      rows();
    }));
    box.querySelectorAll('.pc-clear').forEach((el) => (el.onclick = () => {
      const { d, a, s } = el.dataset;
      o.setBinds(setBind(o.binds(), d, a, +s, null).binds);
      rows();
    }));
  }

  function status() {
    const allowed = o.allowed();
    const pads = o.padNames();
    const pad = !allowed.gamepad ? '🎮 Gamepad: switched off in this room'
      : pads.length ? `🎮 ${esc(shortPad(pads[0]))}${pads.length > 1 ? ` (+${pads.length - 1})` : ''}`
      : '🎮 <b class="blink">Press any button on your gamepad to connect</b>';
    const kb = allowed.keyboard ? '⌨ Keyboard: on' : '⌨ Keyboard: switched off in this room';
    const html = `<span>${pad}</span><span>${kb}</span>`;
    if ($('#ctlStatus').innerHTML !== html) $('#ctlStatus').innerHTML = html;
    DEVICES.forEach((d) => box.querySelector(`[data-dh="${d}"]`)?.classList.toggle('off', !allowed[d]));
  }

  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    if (rec) { rec = null; say('Cancelled.'); rows(); } else close();
  };
  addEventListener('keydown', onKey, true);
  $('#ctlDone').onclick = () => close();
  box.addEventListener('mousedown', (e) => { if (e.target === box) close(); });
  box.querySelectorAll('[data-reset]').forEach((el) => (el.onclick = () => {
    const d = el.dataset.reset;
    const b = o.binds();
    o.setBinds({ ...b, [d]: defaultBinds()[d] });
    say(`${DEV_LABEL[d]} back to the default buttons.`);
    rows();
  }));

  function close() {
    removeEventListener('keydown', onKey, true);
    box.remove();
    o.onClose();
  }

  rows();
  status();

  return {
    close,
    /** Called every frame with what is held on each device, and the fight buttons they'd press. */
    tick(held, testing) {
      status();
      if (!rec) {
        const names = ACTIONS.filter((a) => testing.has(a.id)).map((a) => a.label);
        const t = names.join(', ') || 'nothing';
        if ($('#ctlTest').textContent !== t) $('#ctlTest').textContent = t;
        box.querySelectorAll('tr[data-row]').forEach((tr) => tr.classList.toggle('live', testing.has(tr.dataset.row)));
        return;
      }
      if (performance.now() > rec.until && !rec.cap.started) {
        rec = null;
        say('Nothing pressed. Click the box to try again.');
        return rows();
      }
      const chord = rec.cap.feed(held[rec.device]);
      if (rec.cap.started) {
        const live = chordName(rec.device, rec.cap.preview);
        const btn = box.querySelector('.pc-cell.rec .pc-bind');
        if (btn && live && btn.textContent !== `${live}…`) btn.textContent = `${live}…`;
      }
      if (!chord) return;
      const { device, action, slot } = rec;
      rec = null;
      const res = setBind(o.binds(), device, action, slot, chord);
      o.setBinds(res.binds);
      const label = ACTIONS.find((a) => a.id === action)?.label;
      const from = ACTIONS.find((a) => a.id === res.movedFrom)?.label;
      say(`${chordName(device, chord)} → ${label}${from ? ` (taken off ${from})` : ''}`);
      rows();
    },
    get recording() { return !!rec; },
  };
}

/** "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 02fd)" -> "Xbox Wireless Controller" */
export function shortPad(id) {
  return String(id || 'Gamepad').replace(/\s*\(.*\)\s*$/, '').replace(/^[0-9a-f]{4}-[0-9a-f]{4}-/i, '').trim() || 'Gamepad';
}
