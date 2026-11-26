// PC play page (stage 11): the bindings model. Pure logic, no DOM, so the tests can run it.
//
// A binding is a chord: one input, or a few held together (e.g. L2+R2). Inputs are named:
//   gamepad:  b0..b16 = buttons (standard layout), a0+ / a0- = an axis pushed one way (sticks, some triggers)
//   keyboard: KeyboardEvent.code, e.g. KeyJ, ArrowLeft, ShiftLeft, Digit1
// Every action has 2 slots per device (like Dota's primary / secondary key).
// When one held binding is part of a bigger held one (L2 vs L2+R2), only the bigger one counts.

/** The 10 fight buttons, in the order the binding screen lists them. Same names the phone sends. */
export const ACTIONS = [
  { id: 'left', label: 'Move left', group: 'Movement' },
  { id: 'right', label: 'Move right', group: 'Movement' },
  { id: 'up', label: 'Jump', group: 'Movement' },
  { id: 'down', label: 'Crouch', group: 'Movement' },
  { id: 'punch', label: 'Punch', group: 'Attacks' },
  { id: 'kick', label: 'Kick', group: 'Attacks' },
  { id: 'block', label: 'Block', group: 'Attacks' },
  { id: 'ab0', label: 'Ability 1', group: 'Abilities' },
  { id: 'ab1', label: 'Ability 2', group: 'Abilities' },
  { id: 'ab2', label: 'Ability 3', group: 'Abilities' },
];
export const ACTION_IDS = ACTIONS.map((a) => a.id);
export const DEVICES = ['gamepad', 'keyboard'];
export const SLOTS = 2;
/** Most inputs one chord may hold. */
export const MAX_CHORD = 3;
/** A press that could still grow into a bigger chord waits this long for the rest of it. */
export const CHORD_GRACE_MS = 70;

/** Fixed, never bindable: Start / Enter = ready for your match, Escape = cancel. */
export const RESERVED = { gamepad: ['b9'], keyboard: ['Enter', 'NumpadEnter', 'Escape'] };

export const DEFAULT_BINDS = {
  gamepad: {
    left: [['b14'], ['a0-']],
    right: [['b15'], ['a0+']],
    up: [['b12'], ['a1-']],
    down: [['b13'], ['a1+']],
    punch: [['b2'], null],
    kick: [['b0'], null],
    block: [['b5'], ['b6']],
    ab0: [['b3'], null],
    ab1: [['b1'], null],
    ab2: [['b7'], null],
  },
  keyboard: {
    left: [['KeyA'], ['ArrowLeft']],
    right: [['KeyD'], ['ArrowRight']],
    up: [['KeyW'], ['ArrowUp']],
    down: [['KeyS'], ['ArrowDown']],
    punch: [['KeyJ'], null],
    kick: [['KeyK'], null],
    block: [['KeyL'], null],
    ab0: [['Digit1'], ['KeyU']],
    ab1: [['Digit2'], ['KeyI']],
    ab2: [['Digit3'], ['KeyO']],
  },
};

const clone = (x) => JSON.parse(JSON.stringify(x));
export const defaultBinds = () => clone(DEFAULT_BINDS);

/** A chord in one fixed order, so the same keys always compare equal. */
export const normChord = (chord) => [...new Set(chord)].sort().slice(0, MAX_CHORD);
export const chordKey = (chord) => normChord(chord).join('+');

/** Repair whatever came out of storage: unknown actions dropped, missing ones defaulted. */
export function cleanBinds(raw) {
  const out = defaultBinds();
  if (!raw || typeof raw !== 'object') return out;
  for (const dev of DEVICES) {
    const src = raw[dev];
    if (!src || typeof src !== 'object') continue;
    for (const id of ACTION_IDS) {
      const slots = Array.isArray(src[id]) ? src[id] : null;
      if (!slots) continue;
      out[dev][id] = Array.from({ length: SLOTS }, (_, i) => {
        const c = slots[i];
        if (!Array.isArray(c) || !c.length || !c.every((x) => typeof x === 'string' && x.length < 40)) return null;
        const n = normChord(c);
        return n.some((x) => RESERVED[dev].includes(x)) ? null : n;
      });
    }
  }
  return out;
}

/**
 * Put a chord on an action's slot. The same chord anywhere else on that device is taken off there
 * (Dota style). Returns the new binds and the action it was moved from, if any.
 */
export function setBind(binds, device, action, slot, chord) {
  const next = clone(binds);
  const n = chord ? normChord(chord) : null;
  let movedFrom = null;
  if (n) {
    const key = chordKey(n);
    for (const id of ACTION_IDS) {
      next[device][id] = next[device][id].map((c, i) => {
        if (!c || chordKey(c) !== key || (id === action && i === slot)) return c;
        if (id !== action) movedFrom = id;
        return null;
      });
    }
  }
  next[device][action][slot] = n;
  return { binds: next, movedFrom };
}

const isSubset = (small, big) => small.length < big.length && small.every((x) => big.includes(x));

/**
 * Turns the inputs held on one device into the fight buttons held. Keeps a little memory between
 * calls for the chord grace (a press that may still become a chord waits CHORD_GRACE_MS).
 */
export function createResolver() {
  /** binding key -> when it was first fully held */
  const since = new Map();
  /** binding keys counting right now */
  const live = new Set();
  /** binding key -> action, for presses still in their grace time (a quick tap still counts) */
  const waitingFor = new Map();
  return function resolve(deviceBinds, active, now) {
    const all = [];
    for (const id of ACTION_IDS) {
      (deviceBinds?.[id] ?? []).forEach((c, i) => c?.length && all.push({ action: id, chord: c, key: `${id}#${i}#${chordKey(c)}` }));
    }
    const held = all.filter((b) => b.chord.every((x) => active.has(x)));
    const heldKeys = new Set(held.map((b) => b.key));
    for (const k of [...since.keys()]) if (!heldKeys.has(k)) since.delete(k);
    for (const k of [...live]) if (!heldKeys.has(k)) live.delete(k);
    // Let go during its grace time without becoming a chord: it was a quick tap, press it once.
    const taps = new Set();
    for (const [k, action] of [...waitingFor]) {
      if (heldKeys.has(k)) continue;
      waitingFor.delete(k);
      taps.add(action);
    }
    const out = new Set();
    let waiting = false;
    for (const b of held) {
      if (!since.has(b.key)) since.set(b.key, now);
      // A bigger chord that is held too wins.
      if (held.some((o) => isSubset(b.chord, o.chord))) {
        live.delete(b.key);
        waitingFor.delete(b.key);
        // Stays out until let go, so finishing a chord never fires its smaller part afterwards.
        since.set(b.key, -Infinity);
        continue;
      }
      if (since.get(b.key) === -Infinity) continue;
      // Could still grow into a bigger chord: give the other fingers a moment.
      if (!live.has(b.key) && all.some((o) => isSubset(b.chord, o.chord)) && now - since.get(b.key) < CHORD_GRACE_MS) {
        waiting = true;
        waitingFor.set(b.key, b.action);
        continue;
      }
      waitingFor.delete(b.key);
      live.add(b.key);
      out.add(b.action);
    }
    for (const a of out) taps.delete(a);
    return { held: out, waiting, taps };
  };
}

/**
 * Recording a new binding: the biggest set of inputs held at the same time, saved once
 * everything is let go.
 */
export function createCapture(device) {
  let best = [];
  let started = false;
  // Something still held from before the box was clicked doesn't count: wait for all to be let go first.
  let armed = false;
  return {
    /** Feed the inputs held now. Returns the finished chord once all are let go, else null. */
    feed(active) {
      const now = [...active].filter((x) => !RESERVED[device].includes(x));
      if (!armed) {
        armed = now.length === 0;
        return null;
      }
      if (now.length) {
        started = true;
        if (now.length > best.length) best = normChord(now);
        return null;
      }
      return started && best.length ? best : null;
    },
    get started() { return started; },
    get preview() { return best; },
  };
}

// --- names on screen ---------------------------------------------------------

const PAD_NAMES = [
  'A / ✕', 'B / ○', 'X / □', 'Y / △', 'LB / L1', 'RB / R1', 'LT / L2', 'RT / R2',
  'Back / Share', 'Start', 'L-stick click', 'R-stick click', 'D-pad ↑', 'D-pad ↓', 'D-pad ←', 'D-pad →', 'Home',
];
const AXIS_NAMES = { 'a0-': 'L-stick ←', 'a0+': 'L-stick →', 'a1-': 'L-stick ↑', 'a1+': 'L-stick ↓', 'a2-': 'R-stick ←', 'a2+': 'R-stick →', 'a3-': 'R-stick ↑', 'a3+': 'R-stick ↓' };
const KEY_NAMES = {
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Space: 'Space', ShiftLeft: 'L-Shift', ShiftRight: 'R-Shift',
  ControlLeft: 'L-Ctrl', ControlRight: 'R-Ctrl', AltLeft: 'L-Alt', AltRight: 'R-Alt', MetaLeft: 'L-Cmd', MetaRight: 'R-Cmd',
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'",
  Comma: ',', Period: '.', Slash: '/', Backspace: 'Backspace', Tab: 'Tab', CapsLock: 'Caps',
};

export function inputName(device, id) {
  if (device === 'gamepad') {
    if (/^b\d+$/.test(id)) return PAD_NAMES[+id.slice(1)] ?? `Button ${id.slice(1)}`;
    if (AXIS_NAMES[id]) return AXIS_NAMES[id];
    const m = /^a(\d+)([+-])$/.exec(id);
    return m ? `Axis ${m[1]} ${m[2]}` : id;
  }
  if (KEY_NAMES[id]) return KEY_NAMES[id];
  if (/^Key[A-Z]$/.test(id)) return id.slice(3);
  if (/^Digit\d$/.test(id)) return id.slice(5);
  if (/^Numpad/.test(id)) return `Num ${id.slice(6)}`;
  return id;
}

export const chordName = (device, chord) => (chord?.length ? chord.map((x) => inputName(device, x)).join(' + ') : '');
