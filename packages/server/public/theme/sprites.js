// Little pixel people for nameplates, the podium and the VS screen.
// Since stage 6 these screens draw each player's real fighter (theme/fighter.js paintLook);
// these figures are only used for players who don't have a fighter yet (e.g. in the lobby).

const BODY = [
  '....oooo....',
  '...ohhhho...',
  '..ohhhhhho..',
  '..ohssssho..',
  '..osesseso..',
  '..osssssso..',
  '...ossmso...',
  '..occcccco..',
  '.osccddccso.',
  '.osccddccso.',
  '.oscckkccso.',
  '..oppppppo..',
  '..oppooppo..',
  '..opo..opo..',
  '..obo..obo..',
  '..ooo..ooo..',
];

const SKIN = ['#f4d0a8', '#e0a878', '#c08050', '#8a5530', '#f8dcc0'];
const HAIR = ['#2a1a12', '#5a3418', '#a0522d', '#e8c060', '#1a1a1a', '#c04a2a', '#6a6a7a'];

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

export const FIGURE_W = 12;
export const FIGURE_H = 16;

/**
 * Draw one figure at (x, y) in canvas pixels, `scale` canvas pixels per art pixel.
 * pose: 'idle' | 'cheer' | 'sad'. frame: 0/1 for a little bob.
 */
export function drawFigure(ctx, x, y, scale, { color, seed = color, pose = 'idle', frame = 0, flip = false }) {
  const h = hash(seed);
  const pal = {
    o: '#1e1020', h: HAIR[h % HAIR.length], s: SKIN[(h >>> 3) % SKIN.length], e: '#1e1020', m: shade(SKIN[(h >>> 3) % SKIN.length], 0.7),
    c: color, d: shade(color, 0.72), k: '#3a2a1a', p: '#3a3456', b: '#2a1a14',
  };
  const bob = frame && pose !== 'sad' ? 1 : 0;
  BODY.forEach((row, ry) => {
    for (let rx = 0; rx < row.length; rx++) {
      const ch = row[rx];
      if (ch === '.') continue;
      // the upper body bobs (or slumps when sad); legs stay planted
      const yy = ry < 11 ? ry - bob + (pose === 'sad' ? 1 : 0) : ry;
      ctx.fillStyle = pal[ch] ?? '#f0f';
      const cx = flip ? FIGURE_W - 1 - rx : rx;
      ctx.fillRect(x + cx * scale, y + yy * scale, scale, scale);
    }
  });
  if (pose === 'cheer') { // both arms up
    ctx.fillStyle = pal.s;
    ctx.fillRect(x + 0 * scale, y + (4 - bob) * scale, scale, 4 * scale);
    ctx.fillRect(x + 11 * scale, y + (4 - bob) * scale, scale, 4 * scale);
    ctx.fillStyle = pal.c;
    ctx.fillRect(x + 0 * scale, y + (8 - bob) * scale, scale, scale);
    ctx.fillRect(x + 11 * scale, y + (8 - bob) * scale, scale, scale);
  }
}

/** A canvas holding one figure, sized `scale` screen pixels per art pixel. */
export function figureCanvas(opts, scale = 4) {
  const c = document.createElement('canvas');
  c.width = FIGURE_W * scale;
  c.height = (FIGURE_H + 1) * scale;
  c.className = 'px-figure';
  paintFigure(c, opts, scale);
  return c;
}

export function paintFigure(c, opts, scale = 4) {
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  drawFigure(ctx, 0, scale, scale, opts);
}
