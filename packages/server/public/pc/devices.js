// PC play page (stage 11): reads the gamepad and the keyboard into sets of held inputs
// (names as in binds.js). Browsers only show a gamepad after one of its buttons is pressed,
// and only send gamepad and key input to the tab in front.

const ON = 0.5;   // stick / trigger pushed past this = held
const OFF = 0.35; // and let go below this (so it doesn't flicker at the edge)

export function createGamepads() {
  const held = new Set();
  /** pad index -> resting value per axis (some pads report triggers as axes that rest at -1) */
  const rest = new Map();
  let names = [];
  let lastPad = null;

  function read() {
    const pads = [...(navigator.getGamepads?.() ?? [])].filter((p) => p && p.connected !== false);
    names = pads.map((p) => p.id);
    const now = new Set();
    for (const p of pads) {
      p.buttons.forEach((b, i) => {
        const id = `b${i}`;
        const v = typeof b === 'object' ? Math.max(b.value ?? 0, b.pressed ? 1 : 0) : Number(b);
        if (v >= (held.has(id) ? OFF : ON)) now.add(id);
      });
      if (!rest.has(p.index)) rest.set(p.index, p.axes.map((v) => (p.mapping !== 'standard' && Math.abs(v) > 0.9 ? Math.sign(v) : 0)));
      const r = rest.get(p.index);
      p.axes.forEach((v, i) => {
        if (r[i]) {
          // Resting at one end (a trigger): pulling it is "+", however the pad reports it.
          const pulled = (v - r[i]) / (-2 * r[i]);
          const id = `a${i}+`;
          if (pulled >= (held.has(id) ? OFF : ON)) now.add(id);
          return;
        }
        for (const [sign, id] of [[1, `a${i}+`], [-1, `a${i}-`]]) {
          if (v * sign >= (held.has(id) ? OFF : ON)) now.add(id);
        }
      });
      if (p.buttons.some((b) => b.pressed)) lastPad = p;
    }
    held.clear();
    for (const x of now) held.add(x);
    return held;
  }

  addEventListener('gamepaddisconnected', (e) => rest.delete(e.gamepad.index));

  return {
    read,
    get held() { return held; },
    /** Names of the connected pads ("Xbox Wireless Controller (STANDARD GAMEPAD ...)"). */
    get names() { return names; },
    /** Rumble every pad that can (hit = short and strong, buzz = light). */
    rumble(ms, strong, weak) {
      for (const p of navigator.getGamepads?.() ?? []) {
        try { p?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak }); } catch { /* not supported */ }
      }
    },
    get last() { return lastPad; },
  };
}

export function createKeyboard(onKey = () => {}) {
  const held = new Set();
  const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName ?? '') || e.target?.isContentEditable;
  addEventListener('keydown', (e) => {
    if (typing(e) || e.metaKey || (e.ctrlKey && e.code !== 'ControlLeft' && e.code !== 'ControlRight')) return;
    // Keys the page uses for the game: keep the browser from scrolling or opening things.
    if (/^(Arrow|Space|Tab|Key|Digit|Shift|Alt|Control|Numpad)/.test(e.code) || e.code === 'Enter' || e.code === 'Backspace') e.preventDefault();
    if (e.repeat) return;
    held.add(e.code);
    onKey(e.code, true);
  });
  addEventListener('keyup', (e) => {
    if (!held.delete(e.code)) return;
    onKey(e.code, false);
  });
  // Alt-tab, clicking into Discord...: everything is let go.
  const clear = () => {
    if (!held.size) return;
    held.clear();
    onKey(null, false);
  };
  addEventListener('blur', clear);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && clear());
  return {
    get held() { return held; },
    clear,
  };
}
