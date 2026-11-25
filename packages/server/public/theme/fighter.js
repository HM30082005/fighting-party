// The placeholder fighter for real fights (stage 4): one pixel body, posed from a little skeleton.
// Stage 6 swaps in each player's AI-made sprite; until then everyone shares this body,
// dressed in their player colour with hair and skin picked from their id (like sprites.js).
//
// Art pixels are drawn straight onto the canvas as scale x scale squares, so it stays crisp.
// Coordinates in a pose: x forward (towards where the fighter faces), y up from the feet.

const SKIN = ['#f4d0a8', '#e0a878', '#c08050', '#8a5530', '#f8dcc0'];
const HAIR = ['#2a1a12', '#5a3418', '#a0522d', '#e8c060', '#1a1a1a', '#c04a2a', '#6a6a7a'];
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

function palette(color, seed) {
  const h = hash(seed);
  const skin = SKIN[(h >>> 3) % SKIN.length];
  return {
    skin, skinDark: shade(skin, 0.78), hair: HAIR[h % HAIR.length],
    shirt: color, shirtDark: shade(color, 0.72), pants: '#3a3456', pantsDark: '#2a2440', shoe: '#2a1a14', belt: '#3a2a1a',
  };
}

/**
 * Draw a fighter. x = centre (canvas px), floorY = canvas y of the floor, alt = height above it (px).
 * face: 1 right, -1 left. flash: draw all white (just got hit).
 */
export function drawFighter(ctx, { x, floorY, alt = 0, face = 1, pose = 'idle', poseTick = 0, color, seed, scale = ART_SCALE, flash = false, alpha = 1 }) {
  const pal = palette(color, seed ?? color);
  const sk = skeleton(pose, poseTick);
  const S = scale;
  // art px -> canvas px (snap to the art grid so it stays pixel-crisp)
  const ox = Math.round(x / S);
  const oy = Math.round((floorY - alt) / S);
  const px = (ax) => (ox + Math.round(ax * face)) * S;
  const py = (ay) => (oy - Math.round(ay)) * S;
  ctx.save();
  ctx.globalAlpha = alpha;

  const dot = (ax, ay, size, fill) => {
    ctx.fillStyle = flash ? '#ffffff' : fill;
    const h = Math.floor(size / 2);
    const cx = Math.round(ax) - h, cy = Math.round(ay) + h;
    ctx.fillRect(face === 1 ? px(cx) : px(cx + size - 1), py(cy), size * S, size * S);
  };
  const seg = (a, b, size, fill) => {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]))));
    for (let i = 0; i <= n; i++) dot(lerp(a[0], b[0], i / n), lerp(a[1], b[1], i / n), size, fill);
  };
  const limb = (from, [mid, end], size, upper, lower, tip, tipSize) => {
    seg(from, mid, size + 2, OUTLINE); seg(mid, end, size + 2, OUTLINE); dot(end[0], end[1], tipSize + 2, OUTLINE);
    seg(from, mid, size, upper); seg(mid, end, size, lower); dot(end[0], end[1], tipSize, tip);
  };
  /** Filled rectangle in art coords (x1..x2, y1..y2 inclusive, y up). */
  const rect = (x1, y1, x2, y2, fill) => {
    ctx.fillStyle = flash ? '#ffffff' : fill;
    const a = Math.round(face === 1 ? x1 : -x2), b = Math.round(face === 1 ? x2 : -x1);
    ctx.fillRect((ox + a) * S, (oy - Math.round(y2)) * S, (b - a + 1) * S, (Math.round(y2) - Math.round(y1) + 1) * S);
  };
  const shoulder = lerpP(sk.neck, sk.hip, 0.15);

  // back limbs (darker), torso, head, front limbs
  limb(sk.hip, sk.bLeg, 5, pal.pantsDark, pal.pantsDark, pal.shoe, 5);
  limb(shoulder, sk.bArm, 4, pal.shirtDark, pal.skinDark, pal.skinDark, 4);
  seg(sk.hip, sk.neck, 15, OUTLINE);
  seg(sk.hip, sk.neck, 13, pal.shirt);
  // shirt shading on the back side, belt at the hips
  seg(lerpP(sk.hip, sk.neck, 0.2), lerpP(sk.hip, sk.neck, 0.95), 4, pal.shirtDark);
  seg(lerpP(sk.hip, sk.neck, 0.03), lerpP(sk.hip, sk.neck, 0.07), 13, pal.belt);
  // head: outline, skin, hair cap at the back and top, eye and mouth at the front
  const [hx, hy] = sk.head.map(Math.round);
  const lying = pose === 'ko' || pose === 'down';
  rect(hx - 7, hy - 7, hx + 6, hy + 7, OUTLINE);
  rect(hx - 6, hy - 6, hx + 5, hy + 6, pal.skin);
  rect(hx - 6, hy + 3, hx + 5, hy + 6, pal.hair);
  rect(hx - 6, hy - 2, hx - 3, hy + 6, pal.hair);
  rect(hx + 3, hy + 7, hx + 5, hy + 7, pal.hair); // a little fringe tuft
  if (lying) {
    rect(hx + 1, hy, hx + 1, hy, OUTLINE); rect(hx + 3, hy, hx + 3, hy, OUTLINE); // dazed eyes
  } else {
    rect(hx + 2, hy, hx + 3, hy + 2, OUTLINE); // eye
    rect(hx + 1, hy - 4, hx + 4, hy - 4, pal.skinDark); // mouth
    rect(hx - 2, hy - 1, hx - 1, hy, pal.skinDark); // ear
  }
  limb(sk.hip, sk.fLeg, 5, pal.pants, pal.pants, pal.shoe, 5);
  limb(shoulder, sk.fArm, 4, pal.shirt, pal.skin, pal.skin, 5);
  ctx.restore();
}

/** A shadow on the floor under a fighter (shrinks as they jump). */
export function drawShadow(ctx, x, floorY, alt, scale = ART_SCALE) {
  const w = Math.max(6, 16 - alt / 30) * scale;
  ctx.fillStyle = 'rgba(40, 16, 30, 0.35)';
  ctx.fillRect(Math.round((x - w / 2) / scale) * scale, floorY, Math.round(w / scale) * scale, scale * 2);
}
