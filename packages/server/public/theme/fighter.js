// Every fighter on the big screen and the phones (stage 6).
//
// A fighter is a "look" (packages/shared/src/look.ts): one of 4 base bodies plus parts from a fixed
// library (hair, headwear, face, top, bottom, shoes, extras) in one locked 32-colour palette, plus two
// small pixel pieces the AI drew (a chest print and a signature item). The look is dressed onto an
// animated skeleton, so every move of the fighting core (walk, jump, crouch, punches, kicks, blocks,
// hits, KO, win) animates for every fighter.
//
// Art pixels are drawn straight onto the canvas as scale x scale squares, so it stays crisp.
// Coordinates in a pose: x forward (towards where the fighter faces), y up from the feet.
// The whole fighter fits in 48x64 art pixels.

/** The locked palette. Keep in sync with FIGHTER_PALETTE in packages/shared/src/look.ts (a test checks). */
export const PALETTE = [
  '#ffe0c4', '#f2c29a', '#d9a066', '#b07442', '#83502c', '#56341f',
  '#1a1420', '#3b2a24', '#6b4226', '#a0522d', '#e6c35c', '#f4ecd8', '#ffffff', '#a3a3b0', '#5c5c6c', '#2e2e3a',
  '#c0283a', '#ff6a5a', '#ff8c1a', '#ffd23c', '#8fd14f', '#2e9e4a', '#1d5c3a', '#2ec4c4',
  '#5aa0ee', '#2846b4', '#1c2660', '#8c4ad8', '#ff6fb5', '#7a1a3a', '#c8a26a', '#4a6a96',
];
const GRID_CHARS = '0123456789abcdefghijklmnopqrstuv';
const OUTLINE = '#1e1020';

function hash(s) {
  let h = 2166136261;
  for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}
function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.max(0, Math.min(255, Math.round(v * f))));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

/** Body height in art pixels (the server's standing hurtbox is 220 px = 55 art px at scale 4). */
export const ART_SCALE = 4;

const lerp = (a, b, t) => a + (b - a) * t;
const lerpP = (p, q, t) => [lerp(p[0], q[0], t), lerp(p[1], q[1], t)];

// Base skeleton (idle). hip, neck, head centre; each arm: elbow, hand; each leg: knee, foot.
const IDLE = {
  hip: [0, 24], neck: [1, 42], head: [2, 49],
  fArm: [[6, 34], [10, 40]], bArm: [[-3, 33], [4, 38]],
  fLeg: [[5, 12], [7, 0]], bLeg: [[-3, 12], [-6, 0]],
  lean: 0,
};

/** Key poses. Moves animate from a wind-up pose into the strike over their startup. */
const POSES = {
  idle: IDLE,
  crouch: { hip: [0, 14], neck: [3, 30], head: [5, 37], fArm: [[8, 24], [12, 30]], bArm: [[0, 22], [6, 27]], fLeg: [[9, 10], [7, 0]], bLeg: [[-2, 9], [-7, 0]] },
  jump: { hip: [0, 26], neck: [1, 44], head: [2, 51], fArm: [[6, 38], [8, 46]], bArm: [[-5, 37], [-8, 44]], fLeg: [[7, 18], [3, 9]], bLeg: [[-3, 17], [-7, 9]] },
  block: { hip: [-1, 24], neck: [0, 42], head: [0, 49], fArm: [[7, 38], [6, 47]], bArm: [[5, 35], [7, 44]], fLeg: [[4, 12], [6, 0]], bLeg: [[-4, 12], [-8, 0]] },
  crouchBlock: { hip: [-1, 14], neck: [1, 30], head: [2, 37], fArm: [[8, 27], [7, 35]], bArm: [[6, 24], [8, 32]], fLeg: [[8, 10], [6, 0]], bLeg: [[-3, 9], [-8, 0]] },
  punchWind: { hip: [-1, 24], neck: [-1, 42], head: [-1, 49], fArm: [[0, 36], [3, 40]], bArm: [[-4, 33], [2, 38]], fLeg: [[5, 12], [8, 0]], bLeg: [[-4, 12], [-8, 0]] },
  punch: { hip: [1, 24], neck: [4, 42], head: [5, 49], fArm: [[14, 42], [25, 43]], bArm: [[-2, 34], [3, 38]], fLeg: [[7, 12], [10, 0]], bLeg: [[-3, 12], [-8, 0]] },
  kickWind: { hip: [-1, 25], neck: [-3, 43], head: [-4, 50], fArm: [[2, 35], [7, 39]], bArm: [[-7, 34], [-9, 40]], fLeg: [[8, 20], [6, 10]], bLeg: [[-3, 12], [-4, 0]] },
  kick: { hip: [0, 25], neck: [-6, 42], head: [-8, 48], fArm: [[1, 36], [6, 40]], bArm: [[-9, 36], [-13, 41]], fLeg: [[14, 25], [29, 26]], bLeg: [[-2, 12], [-3, 0]] },
  backKickWind: { hip: [0, 25], neck: [4, 41], head: [6, 47], fArm: [[6, 33], [2, 30]], bArm: [[-1, 34], [-4, 30]], fLeg: [[2, 12], [1, 0]], bLeg: [[-6, 20], [-10, 14]] },
  backKick: { hip: [-2, 26], neck: [-12, 38], head: [-17, 42], fArm: [[-8, 31], [-4, 27]], bArm: [[-14, 33], [-18, 28]], fLeg: [[16, 30], [38, 31]], bLeg: [[-2, 12], [-2, 0]] },
  lowKickWind: { hip: [0, 13], neck: [2, 29], head: [4, 36], fArm: [[8, 22], [11, 27]], bArm: [[-2, 20], [-4, 14]], fLeg: [[8, 9], [5, 0]], bLeg: [[-4, 8], [-8, 0]] },
  lowKick: { hip: [-1, 12], neck: [-4, 27], head: [-6, 33], fArm: [[3, 20], [7, 24]], bArm: [[-6, 16], [-7, 9]], fLeg: [[14, 6], [32, 3]], bLeg: [[-5, 8], [-9, 0]] },
  airPunch: { hip: [0, 26], neck: [2, 44], head: [3, 51], fArm: [[12, 40], [22, 35]], bArm: [[-5, 37], [-8, 43]], fLeg: [[7, 18], [3, 9]], bLeg: [[-3, 17], [-7, 9]] },
  airKick: { hip: [0, 28], neck: [-4, 45], head: [-5, 52], fArm: [[3, 40], [6, 46]], bArm: [[-8, 39], [-11, 45]], fLeg: [[12, 18], [24, 8]], bLeg: [[-3, 19], [-6, 12]] },
  castWind: { hip: [-1, 24], neck: [-2, 42], head: [-2, 49], fArm: [[-4, 34], [-7, 38]], bArm: [[-5, 33], [-9, 36]], fLeg: [[5, 12], [8, 0]], bLeg: [[-4, 12], [-8, 0]] },
  cast: { hip: [1, 24], neck: [4, 42], head: [5, 49], fArm: [[12, 40], [19, 39]], bArm: [[11, 37], [18, 36]], fLeg: [[7, 12], [11, 0]], bLeg: [[-3, 12], [-9, 0]] },
  hit: { hip: [-2, 24], neck: [-7, 41], head: [-10, 47], fArm: [[0, 38], [5, 44]], bArm: [[-12, 39], [-15, 45]], fLeg: [[4, 12], [5, 0]], bLeg: [[-4, 12], [-7, 0]] },
  blockHit: { hip: [-2, 24], neck: [-2, 42], head: [-2, 49], fArm: [[5, 38], [4, 47]], bArm: [[3, 35], [5, 44]], fLeg: [[3, 12], [5, 0]], bLeg: [[-5, 12], [-9, 0]] },
  down: { hip: [-4, 4], neck: [-22, 5], head: [-29, 6], fArm: [[-16, 9], [-10, 12]], bArm: [[-18, 2], [-12, 1]], fLeg: [[6, 6], [16, 3]], bLeg: [[6, 2], [17, 1]] },
  win: { hip: [0, 24], neck: [0, 42], head: [0, 49], fArm: [[4, 50], [6, 59]], bArm: [[-5, 34], [-2, 28]], fLeg: [[4, 12], [6, 0]], bLeg: [[-4, 12], [-7, 0]] },
};

/** Move timings [startup, active, recovery] mirrored from the server (FightSim.ts MOVES). */
const TIMING = { punch: [4, 2, 8], kick: [6, 3, 10], backKick: [9, 3, 14], lowKick: [5, 3, 12], airPunch: [3, 6, 6], airKick: [5, 10, 6], cast: [10, 1, 16] };

function blend(p, q, t) {
  const o = {};
  for (const k of ['hip', 'neck', 'head']) o[k] = lerpP(p[k], q[k], t);
  for (const k of ['fArm', 'bArm', 'fLeg', 'bLeg']) o[k] = [lerpP(p[k][0], q[k][0], t), lerpP(p[k][1], q[k][1], t)];
  return o;
}

/** The skeleton for a pose at a given tick of it. */
export function skeleton(pose, poseTick) {
  const t = poseTick;
  switch (pose) {
    case 'walk': {
      const s = Math.sin(t * 0.35);
      const p = blend(IDLE, IDLE, 0);
      p.fLeg = [[4 + s * 3, 12], [6 + s * 7, 0 + Math.max(0, s) * 2]];
      p.bLeg = [[-2 - s * 3, 12], [-5 - s * 7, 0 + Math.max(0, -s) * 2]];
      p.hip = [0, 24 + Math.abs(s)];
      p.neck = [1, 42 + Math.abs(s)];
      p.head = [2, 49 + Math.abs(s)];
      p.fArm = [[6 - s, 34 + Math.abs(s)], [10 - s, 40 + Math.abs(s)]];
      return p;
    }
    case 'idle': {
      const b = Math.sin(t * 0.08) > 0 ? 1 : 0; // breathing bob
      const p = blend(IDLE, IDLE, 0);
      for (const k of ['neck', 'head']) p[k] = [p[k][0], p[k][1] - b];
      p.fArm = p.fArm.map(([x, y]) => [x, y - b]);
      p.bArm = p.bArm.map(([x, y]) => [x, y - b]);
      return p;
    }
    case 'punch': case 'kick': case 'backKick': case 'lowKick': case 'airPunch': case 'airKick': case 'cast': {
      const [su, act, rec] = TIMING[pose];
      const rest = pose.startsWith('air') ? POSES.jump : pose === 'lowKick' ? POSES.crouch : IDLE;
      const wind = POSES[pose + 'Wind'] ?? rest;
      if (t < su) return blend(wind, POSES[pose], Math.max(0, (t - su / 2) / (su / 2)));
      if (t < su + act) return POSES[pose];
      // recovery: pull the limb back to the resting pose
      return blend(POSES[pose], rest, Math.min(1, (t - su - act) / rec));
    }
    case 'ko':
      return t < 10 ? blend(POSES.hit, POSES.down, t / 10) : POSES.down;
    case 'win': {
      const up = Math.floor(t / 15) % 2;
      const p = blend(POSES.win, POSES.win, 0);
      if (up) p.fArm = [[5, 49], [9, 57]];
      return p;
    }
    default:
      return POSES[pose] ?? IDLE;
  }
}


/** The 4 base bodies: widths of torso, arms, legs (art px) and a belly for "round". */
const BODIES = {
  slim: { torso: 11, arm: 3, hand: 4, leg: 4, foot: 5, belly: 0 },
  average: { torso: 13, arm: 4, hand: 5, leg: 5, foot: 5, belly: 0 },
  broad: { torso: 17, arm: 5, hand: 6, leg: 6, foot: 6, belly: 0 },
  round: { torso: 15, arm: 4, hand: 5, leg: 5, foot: 5, belly: 9 },
};

const col = (id, fallback = '#ff00ff') => PALETTE[id] ?? fallback;

/** Bounding box of the drawn pixels of a grid (x1..x2, y1..y2 in grid coords, y down). */
const boxes = new WeakMap();
function gridBox(rows) {
  let b = boxes.get(rows);
  if (b) return b;
  b = { x1: rows[0].length, y1: rows.length, x2: 0, y2: 0 };
  rows.forEach((r, y) => {
    for (let x = 0; x < r.length; x++) if (r[x] !== '.') { b.x1 = Math.min(b.x1, x); b.x2 = Math.max(b.x2, x); b.y1 = Math.min(b.y1, y); b.y2 = Math.max(b.y2, y); }
  });
  boxes.set(rows, b);
  return b;
}

/** A stand-in look for a player without one yet (old saves, demo screens): their colour, hair/skin from their id. */
export function defaultLook(color = '#e74c3c', seed = color) {
  const h = hash(seed);
  return {
    v: 1, body: 'average', tall: false, skin: (h >>> 3) % 6,
    hair: { style: ['short', 'spiky', 'curly', 'long', 'bob', 'buzz'][h % 6], color: [6, 7, 8, 9, 10][(h >>> 6) % 5] },
    headwear: { style: 'none', color: 6 }, facialHair: { style: 'none', color: 6 }, eyewear: { style: 'none', color: 6 },
    top: { style: 'tshirt', color: nearest(color), trim: 12 }, bottom: { style: 'trousers', color: 26 },
    shoes: { style: 'trainers', color: 7 }, extras: [], chest: null, item: null, signature: '',
  };
}

function nearest(hex) {
  const rgb = (x) => { const n = parseInt(x.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  const [r, g, b] = /^#[0-9a-f]{6}$/i.test(hex) ? rgb(hex) : [200, 40, 60];
  let best = 16, bd = Infinity;
  PALETTE.forEach((p, i) => {
    if (i < 6) return;
    const [r2, g2, b2] = rgb(p);
    const d = 2 * (r - r2) ** 2 + 4 * (g - g2) ** 2 + 3 * (b - b2) ** 2;
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}

/** A tall fighter's skeleton is stretched upwards a little (still inside 64 px). */
function stretch(sk, f) {
  if (f === 1) return sk;
  const up = ([x, y]) => [x, y * f];
  const o = {};
  for (const k of ['hip', 'neck', 'head']) o[k] = up(sk[k]);
  for (const k of ['fArm', 'bArm', 'fLeg', 'bLeg']) o[k] = [up(sk[k][0]), up(sk[k][1])];
  return o;
}

/**
 * Draw a fighter. x = centre (canvas px), floorY = canvas y of the floor, alt = height above it (px).
 * face: 1 right, -1 left. flash: draw all white (just got hit). look: the player's FighterLook
 * (falls back to a stand-in in their colour).
 */
export function drawFighter(ctx, { x, floorY, alt = 0, face = 1, pose = 'idle', poseTick = 0, color, seed, look, scale = ART_SCALE, flash = false, alpha = 1 }) {
  const L = look && look.v === 1 ? look : defaultLook(color, seed ?? color);
  const B = BODIES[L.body] ?? BODIES.average;
  const sk = stretch(skeleton(pose, poseTick), L.tall ? 1.1 : 1);
  const S = scale;
  const ox = Math.round(x / S);
  const oy = Math.round((floorY - alt) / S);
  const px = (ax) => (ox + Math.round(ax * face)) * S;
  const py = (ay) => (oy - Math.round(ay)) * S;
  ctx.save();
  ctx.globalAlpha = alpha;
  const paint = (fill) => { ctx.fillStyle = flash ? '#ffffff' : fill; };

  // ---- primitives (art coords: x forward, y up) ----
  const dot = (ax, ay, size, fill) => {
    paint(fill);
    const h = Math.floor(size / 2);
    const cx = Math.round(ax) - h, cy = Math.round(ay) + h;
    ctx.fillRect(face === 1 ? px(cx) : px(cx + size - 1), py(cy), size * S, size * S);
  };
  const seg = (a, b, size, fill) => {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]))));
    for (let i = 0; i <= n; i++) dot(lerp(a[0], b[0], i / n), lerp(a[1], b[1], i / n), size, fill);
  };
  /** Filled rectangle in art coords (x1..x2, y1..y2 inclusive, y up). */
  const rect = (x1, y1, x2, y2, fill) => {
    paint(fill);
    const a = Math.round(face === 1 ? x1 : -x2), b = Math.round(face === 1 ? x2 : -x1);
    ctx.fillRect((ox + a) * S, (oy - Math.round(y2)) * S, (b - a + 1) * S, (Math.round(y2) - Math.round(y1) + 1) * S);
  };
  const orect = (x1, y1, x2, y2, fill) => { rect(x1 - 1, y1 - 1, x2 + 1, y2 + 1, OUTLINE); rect(x1, y1, x2, y2, fill); };
  /** A pixel grid (rows of palette chars), top-left corner at art (x0, y0), y up. */
  const grid = (rows, x0, y0) => {
    rows.forEach((row, gy) => {
      for (let gx = 0; gx < row.length; gx++) {
        const i = GRID_CHARS.indexOf(row[gx]);
        if (i >= 0) rect(x0 + gx, y0 - gy, x0 + gx, y0 - gy, PALETTE[i]);
      }
    });
  };

  // ---- colours ----
  const skin = col(L.skin), skinD = shade(skin, 0.78);
  const top = L.top.style === 'none' ? skin : col(L.top.color), topD = shade(top, 0.72), trim = col(L.top.trim);
  const bare = ['none', 'tank', 'dress'].includes(L.top.style);
  const longSleeve = ['longsleeve', 'hoodie', 'jacket', 'suit'].includes(L.top.style);
  const bot = col(L.bottom.color), botD = shade(bot, 0.72);
  const dress = L.top.style === 'dress';
  const legsBare = L.bottom.style === 'none' || L.bottom.style === 'skirt' || (dress && !['trousers', 'jeans', 'leggings'].includes(L.bottom.style));
  const hair = col(L.hair.color), hairD = shade(hair, 0.75);
  const extra = (k) => L.extras.find((e) => e.kind === k);
  const gloves = extra('gloves');
  const hand = gloves ? col(gloves.color) : skin, handD = gloves ? shade(col(gloves.color), 0.78) : skinD;
  const shoe = col(L.shoes.color);

  const shoulder = lerpP(sk.neck, sk.hip, 0.15);
  const along = (t, dx = 0) => { const p = lerpP(sk.hip, sk.neck, t); return [p[0] + dx, p[1]]; };
  const T = B.torso, half = Math.floor(T / 2);
  /** Rows of the torso from art height y1 to y2, following the spine's lean; x1..x2 across it. */
  const band = (y1, y2, c, x1 = -half, x2 = half) => {
    if (Math.abs(sk.neck[1] - sk.hip[1]) < 8) return; // lying down: no room for bands
    for (let y = Math.round(y1); y <= Math.round(y2); y++) {
      const t = (y - sk.hip[1]) / (sk.neck[1] - sk.hip[1] || 1);
      const cx = Math.round(lerp(sk.hip[0], sk.neck[0], Math.max(0, Math.min(1, t))));
      rect(cx + x1, y, cx + x2, y, c);
    }
  };
  const hipY = Math.round(sk.hip[1]), neckY = Math.round(sk.neck[1]);
  const torsoBottom = hipY - half, torsoTop = neckY + half;
  const lying = pose === 'ko' || pose === 'down';

  const limb = (from, [mid, end], size, upper, lower, tip, tipSize) => {
    seg(from, mid, size + 2, OUTLINE); seg(mid, end, size + 2, OUTLINE); dot(end[0], end[1], tipSize + 2, OUTLINE);
    seg(from, mid, size, upper); seg(mid, end, size, lower); dot(end[0], end[1], tipSize, tip);
  };
  const leg = (from, [knee, foot], back) => {
    const d = (c) => (back ? shade(c, 0.8) : c);
    const up = legsBare ? skin : bot;
    const low = legsBare || L.bottom.style === 'shorts' ? skin : bot;
    const sh = L.shoes.style;
    const footC = sh === 'barefoot' || sh === 'sandals' ? skin : shoe;
    const w = L.bottom.style === 'leggings' ? B.leg - 1 : B.leg;
    limb(from, [knee, foot], w, d(up), d(low), d(footC), B.foot);
    if (L.bottom.style === 'shorts') seg(knee, lerpP(knee, foot, 0.2), w, d(bot)); // shorts reach just past the knee
    if (sh === 'boots') { seg(lerpP(knee, foot, 0.55), foot, w + 1, d(shoe)); dot(foot[0], foot[1], B.foot, d(shoe)); }
    if (sh === 'trainers') rect(Math.round(foot[0]) - 2, Math.round(foot[1]) - 2, Math.round(foot[0]) + 2, Math.round(foot[1]) - 2, back ? '#c8c8d0' : '#ffffff');
    if (sh === 'sandals') rect(Math.round(foot[0]) - 2, Math.round(foot[1]), Math.round(foot[0]) + 2, Math.round(foot[1]), d(shoe));
  };
  const arm = (from, [elbow, h], back) => {
    const d = (c) => (back ? shade(c, 0.8) : c);
    const up = bare ? skin : top;
    const low = longSleeve ? top : skin;
    limb(from, [elbow, h], B.arm, d(up), d(low), back ? handD : hand, B.hand);
    if (longSleeve && (L.top.style === 'jacket' || L.top.style === 'suit')) seg(lerpP(elbow, h, 0.75), lerpP(elbow, h, 0.8), B.arm, d(trim));
    const wb = extra('wristbands');
    if (wb) seg(lerpP(elbow, h, 0.72), lerpP(elbow, h, 0.8), B.arm + 1, d(col(wb.color)));
  };
  const skirt = (rows, c) => {
    const [hx, hy] = sk.hip;
    for (let r = 0; r < rows; r++) {
      const w = half + 1 + Math.floor(r / 2);
      rect(hx - w - 1, hy - r - 1, hx + w + 1, hy - r + 1, OUTLINE);
    }
    for (let r = 0; r < rows; r++) {
      const w = half + Math.floor(r / 2);
      rect(hx - w, hy - r, hx + w, hy - r, r === rows - 1 ? shade(c, 0.8) : c);
    }
  };
  const itemAt = (anchor) => {
    if (!L.item || L.item.anchor !== anchor) return;
    const g = L.item.grid;
    if (anchor === 'hand') {
      // held at the drawing's bottom-left corner, so it sticks out forwards and up, clear of the face
      const bb = gridBox(g);
      const [hx, hy] = sk.fArm[1];
      grid(g, Math.round(hx) - 2 - bb.x1, Math.round(hy) - 2 + bb.y2);
    }
    if (anchor === 'back') { const [bx, by] = along(0.62, -half - 1); grid(g, Math.round(bx) - 8, Math.round(by) + 8); }
    if (anchor === 'head') { const [hx, hy] = sk.head; grid(g, Math.round(hx) - 8, Math.round(hy) + 8 + 15 + (L.headwear.style === 'none' ? 0 : 2)); }
  };

  // ---- back layer: cape, tail, back item, back limbs ----
  const cape = extra('cape');
  if (cape) {
    const sway = pose === 'walk' ? Math.sin(poseTick * 0.35) * 2 : 0;
    const end = [sk.hip[0] - 9 - sway, Math.max(2, sk.hip[1] - 16)];
    seg(along(0.92, -2), end, 10, OUTLINE);
    seg(along(0.92, -2), end, 8, shade(col(cape.color), 0.85));
  }
  const tail = extra('tail');
  if (tail) {
    const wag = Math.sin(poseTick * 0.2) * 2;
    const a = along(0.1, -half), b = [a[0] - 6, a[1] - 3], c = [a[0] - 11, a[1] + 2 + wag];
    seg(a, b, 5, OUTLINE); seg(b, c, 5, OUTLINE);
    seg(a, b, 3, col(tail.color)); seg(b, c, 3, col(tail.color));
  }
  itemAt('back');
  leg(sk.hip, sk.bLeg, true);
  arm(shoulder, sk.bArm, true);

  // ---- torso ----
  seg(sk.hip, sk.neck, T + 2, OUTLINE);
  seg(sk.hip, sk.neck, T, top);
  seg(along(0.15, -half + 1), along(0.95, -half + 1), 2, topD); // shading on the back side
  if (B.belly) {
    const bc = along(0.38, half - 3);
    dot(bc[0], bc[1], B.belly + 2, OUTLINE);
    dot(bc[0], bc[1], B.belly, top);
    dot(bc[0] - 2, bc[1] - 3, 3, topD);
  }
  // trousers come up to the hips
  if (!legsBare && !dress) band(torsoBottom, hipY + 1, bot);
  else if (L.bottom.style === 'none' && !dress) band(torsoBottom, hipY - 1, bot);
  switch (L.top.style) {
    case 'tank': seg(along(0.85, -half + 2), along(1, -half + 2), 3, skin); seg(along(0.85, half - 2), along(1, half - 2), 3, skin); break;
    case 'hoodie': {
      const hood = along(1.02, -half);
      dot(hood[0], hood[1], 7, OUTLINE); dot(hood[0], hood[1], 5, topD);
      seg(along(0.93, half - 3), along(0.75, half - 3), 1, trim); seg(along(0.93, half - 1), along(0.75, half - 1), 1, trim);
      band(hipY + 2, hipY + 3, topD); // hem
      band(hipY + 5, hipY + 7, topD, -2, half - 2); // front pocket
      break;
    }
    case 'jacket': case 'suit':
      seg(along(0.08, half - 2), along(0.98, half - 2), 3, trim);
      seg(along(0.6, half - 4), along(0.98, half - 4), 1, topD); // lapel
      break;
    case 'jersey':
      seg(along(0.1, -half + 1), along(0.95, -half + 1), 2, trim);
      band(torsoTop - 1, torsoTop, trim);
      band(hipY + 2, hipY + 2, trim);
      break;
    case 'longsleeve': case 'tshirt':
      seg(along(0.96, half - 3), along(1, half - 3), 2, skin); // neckline
      break;
  }
  const belt = extra('belt');
  if (belt) { band(hipY, hipY + 1, col(belt.color)); band(hipY, hipY + 1, '#e6c35c', half - 3, half - 2); }
  else if (!legsBare && !dress && ['trousers', 'jeans'].includes(L.bottom.style)) band(hipY + 1, hipY + 1, '#3a2a1a');
  if (L.chest) { const c = along(0.6, half - 4); grid(L.chest, Math.round(c[0]) - 3, Math.round(c[1]) + 4); }
  const tie = extra('tie');
  if (tie) seg(along(0.97, half - 2), along(0.4, half - 2), 2, col(tie.color));
  const chain = extra('chain');
  if (chain) { const a = along(0.97, half - 5), b = along(0.78, half - 2), c = along(0.97, half); seg(a, b, 1, col(chain.color)); seg(b, c, 1, col(chain.color)); }
  const pack = extra('backpack');
  if (pack) { const p = along(0.6, -half - 2); orect(p[0] - 3, p[1] - 6, p[0] + 1, p[1] + 5, col(pack.color)); rect(p[0] - 3, p[1] - 1, p[0] + 1, p[1] - 1, shade(col(pack.color), 0.7)); }

  // ---- head ----
  const [hx, hy] = sk.head.map(Math.round);
  const H = (x1, y1, x2, y2, c) => rect(hx + x1, hy + y1, hx + x2, hy + y2, c);
  const HO = (x1, y1, x2, y2, c) => orect(hx + x1, hy + y1, hx + x2, hy + y2, c);
  const hw = L.headwear.style, hwc = col(L.headwear.color), hwd = shade(hwc, 0.75);
  // behind the head: big hair, hood
  if (hw === 'hood') HO(-9, -7, 6, 9, hwd);
  else switch (L.hair.style) {
    case 'afro': HO(-10, -3, 8, 11, hair); break;
    case 'curly': HO(-8, -1, 6, 8, hair); H(-9, 2, -9, 5, hair); H(-3, 9, 2, 9, hair); break;
    case 'long': HO(-8, -13, -2, 7, hair); H(-8, -13, -6, -13, hairD); break;
    case 'ponytail': HO(-12, -6, -8, 2, hair); HO(-8, 0, -6, 2, hairD); break;
    case 'bun': HO(-6, 6, -1, 11, hair); break;
    case 'bob': HO(-8, -7, -2, 7, hair); break;
    case 'mohawk': HO(-5, 6, 1, 11, hair); break;
    case 'spiky': HO(-7, 6, -5, 8, hair); HO(-3, 7, -1, 10, hair); HO(1, 7, 3, 9, hair); HO(4, 6, 6, 7, hair); break;
  }
  H(-7, -7, 6, 7, OUTLINE);
  H(-6, -6, 5, 6, skin);
  // hair cap on top of the head
  switch (hw === 'hood' ? 'hidden' : L.hair.style) {
    case 'bald': case 'hidden': break;
    case 'buzz': H(-6, 5, 5, 6, hairD); H(-6, 0, -5, 6, hairD); break;
    case 'mohawk': H(-5, 5, 1, 6, hair); break;
    case 'bob': H(-6, 2, 5, 6, hair); H(-6, -6, -3, 6, hair); H(2, 2, 5, 3, hair); break;
    case 'long': H(-6, 3, 5, 6, hair); H(-6, -6, -3, 6, hair); H(4, 2, 5, 3, hair); break;
    case 'sidepart': H(-6, 3, 5, 6, hair); H(-6, -2, -3, 6, hair); H(0, 6, 6, 7, hair); H(5, 3, 6, 6, hair); break;
    case 'afro': case 'curly': H(-6, 3, 5, 6, hair); H(-6, -3, -3, 6, hair); H(-4, 5, -3, 5, hairD); H(1, 5, 2, 5, hairD); break;
    default: H(-6, 3, 5, 6, hair); H(-6, -2, -3, 6, hair); H(3, 7, 5, 7, hair); break;
  }
  if (L.hair.style !== 'bald' && hw !== 'hood') H(-5, 6, 4, 6, hairD); // a darker top edge
  // face
  if (lying) {
    H(1, 0, 1, 0, OUTLINE); H(3, 0, 3, 0, OUTLINE); // dazed eyes
  } else {
    H(2, 0, 3, 2, OUTLINE); // eye
    H(1, -4, 4, -4, skinD); // mouth
    H(-2, -1, -1, 0, skinD); // ear
  }
  const fh = L.facialHair.style, fhc = col(L.facialHair.color);
  if (fh === 'stubble') { for (let yy = -6; yy <= -3; yy++) for (let xx = -2 + (yy & 1); xx <= 5; xx += 2) H(xx, yy, xx, yy, shade(fhc, 1.1)); }
  if (fh === 'moustache') H(1, -3, 5, -3, fhc);
  if (fh === 'beard' || fh === 'longBeard') { H(-3, -6, 5, -2, fhc); H(-3, -1, -2, 1, fhc); H(2, -4, 4, -4, shade(fhc, 0.6)); }
  if (fh === 'longBeard') HO(-1, -11, 5, -7, fhc);
  const mask = extra('mask');
  if (mask) { H(0, -6, 5, -2, col(mask.color)); H(-4, -1, -1, -1, col(mask.color)); }
  // headwear
  switch (hw) {
    case 'hood': H(-6, 4, 5, 6, hwc); H(-6, -6, -3, 6, hwc); H(-6, 6, 5, 7, hwd); break;
    case 'cap': HO(5, 4, 10, 5, hwd); HO(-7, 4, 6, 9, hwc); H(-1, 9, 0, 9, hwd); break;
    case 'backwardsCap': HO(-11, 4, -6, 5, hwd); HO(-7, 4, 6, 9, hwc); break;
    case 'beanie': HO(-7, 3, 6, 10, hwc); H(-7, 3, 6, 4, hwd); HO(-2, 11, 0, 12, hwd); break;
    case 'brimHat': HO(-7, 7, 6, 12, hwc); HO(-11, 5, 10, 6, hwd); H(-7, 7, 6, 8, shade(hwc, 0.55)); break;
    case 'headband': H(-6, 3, 5, 4, hwc); HO(-9, 2, -7, 4, hwc); break;
    case 'bandana': H(-6, 3, 5, 6, hwc); H(-4, 5, -4, 5, '#ffffff'); H(1, 4, 1, 4, '#ffffff'); HO(-10, 0, -7, 4, hwc); break;
    case 'crown': HO(-5, 9, -4, 10, hwc); HO(-1, 9, 0, 11, hwc); HO(3, 9, 4, 10, hwc); HO(-5, 7, 4, 8, hwc); H(-1, 7, 0, 7, '#c0283a'); break;
    case 'helmet': HO(-8, 1, 7, 9, hwc); H(-8, -5, -4, 1, hwc); H(-8, -6, -4, -6, OUTLINE); H(2, 1, 7, 2, hwd); break;
    case 'animalEars': HO(-5, 7, -3, 10, hwc); HO(1, 7, 3, 10, hwc); H(-4, 8, -4, 9, '#ff6fb5'); H(2, 8, 2, 9, '#ff6fb5'); break;
  }
  const ew = L.eyewear.style, ewc = col(L.eyewear.color);
  if (!lying && ew === 'glasses') { H(1, -1, 4, 3, ewc); H(2, 0, 3, 2, '#cfe8ff'); H(3, 0, 3, 1, OUTLINE); H(-2, 2, 0, 2, ewc); }
  if (!lying && ew === 'sunglasses') { H(0, 0, 5, 2, ewc); H(1, 2, 2, 2, '#ffffff'); H(-2, 2, -1, 2, ewc); }
  const ear = extra('earrings');
  if (ear) H(-2, -3, -2, -2, col(ear.color));
  const phones = extra('headphones');
  if (phones) { HO(-3, 7, 1, 7, col(phones.color)); HO(-4, -2, -1, 3, col(phones.color)); }
  const scarf = extra('scarf');
  if (scarf) {
    const n = along(0.98, 0);
    rect(n[0] - half - 1, n[1] - 3, n[0] + half + 1, n[1] + 1, OUTLINE);
    rect(n[0] - half, n[1] - 2, n[0] + half, n[1], col(scarf.color));
    seg(along(0.95, -half), along(0.7, -half - 2), 3, shade(col(scarf.color), 0.8));
  }
  itemAt('head');

  // ---- front leg, skirt, front arm, held item ----
  leg(sk.hip, sk.fLeg, false);
  if (dress) skirt(10, top);
  else if (L.bottom.style === 'skirt') skirt(7, bot);
  arm(shoulder, sk.fArm, false);
  itemAt('hand');
  ctx.restore();
}

/** A fighter standing in a box of w x h canvas px (portraits on the big screen and the phone). */
export function paintLook(canvas, look, { pose = 'idle', tick = 0, color, seed, face = 1 } = {}) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = false;
  const scale = Math.max(1, Math.floor(Math.min(canvas.width / 48, canvas.height / 66)));
  drawFighter(ctx, { x: canvas.width / 2, floorY: canvas.height - scale, face, pose, poseTick: tick, look, color, seed, scale });
}

/** A shadow on the floor under a fighter (shrinks as they jump). */
export function drawShadow(ctx, x, floorY, alt, scale = ART_SCALE) {
  const w = Math.max(6, 16 - alt / 30) * scale;
  ctx.fillStyle = 'rgba(40, 16, 30, 0.35)';
  ctx.fillRect(Math.round((x - w / 2) / scale) * scale, floorY, Math.round(w / scale) * scale, scale * 2);
}
