// "Arena at sunset": the animated pixel-art background shared by the big screen and the phones.
// Everything is drawn in code on a tiny canvas (180 pixels tall) that the browser scales up
// with crisp pixels. No image files, no image models.
//
//   const arena = startArena(canvasEl, { lite: false });
//   arena.setFlags(['#e74c3c', '#3498db']);   // flag colours on the colosseum (player colours)
//   arena.stop();

const H = 180;

const SKY = [
  [0, '#2b1b4a'], [22, '#432460'], [40, '#6a2b6a'], [56, '#94356c'], [70, '#b8406a'],
  [82, '#d8525e'], [92, '#e8705a'], [100, '#f29455'], [108, '#f8b860'],
];
const DEFAULT_FLAGS = ['#e74c3c', '#3498db', '#2ecc71', '#f1c40f', '#9b59b6', '#e67e22'];
const CROWD = ['#e74c3c', '#3498db', '#2ecc71', '#f1c40f', '#9b59b6', '#e67e22', '#1abc9c', '#ff6fb5', '#f4e1c1', '#7a4a2a'];

function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth 1D hills made from a few sine waves with random phases. */
function hills(seed, amp) {
  const r = rng(seed);
  const waves = [0.013, 0.031, 0.067, 0.14].map((f, i) => ({ f, a: amp / (i + 1.4), p: r() * 100 }));
  return (x) => waves.reduce((s, w) => s + Math.sin(x * w.f + w.p) * w.a, 0);
}

function makeCloud(r) {
  const w = 14 + Math.floor(r() * 26);
  const rows = [];
  const h = 4 + Math.floor(r() * 4);
  for (let i = 0; i < h; i++) {
    const t = i / (h - 1);
    const width = Math.round(w * (0.45 + 0.55 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.12))));
    const off = Math.round((w - width) / 2 + (r() - 0.5) * 3);
    rows.push([off, width]);
  }
  return { w, rows };
}

export function startArena(canvas, opts = {}) {
  const lite = !!opts.lite;
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ctx = canvas.getContext('2d');
  const r = rng(20261125);
  let W = 320;
  let flags = opts.flags ?? DEFAULT_FLAGS;
  let running = true;
  let raf = 0;
  let last = 0;
  const fps = lite ? 8 : 20;
  const t0 = performance.now();

  const stars = Array.from({ length: 70 }, () => ({ x: r(), y: Math.floor(r() * 46), p: r() * 6.28, s: 0.5 + r() * 2 }));
  const clouds = Array.from({ length: lite ? 4 : 8 }, (_, i) => ({
    ...makeCloud(r), x: r(), y: 14 + Math.floor(r() * 62), speed: 1.2 + r() * 2.8 + (i % 3),
  }));
  const birds = lite ? [] : Array.from({ length: 3 }, () => ({ x: r(), y: 46 + Math.floor(r() * 30), speed: 6 + r() * 5, p: r() * 6 }));
  const far = hills(11, 9);
  const near = hills(29, 7);
  const crowdSeed = Array.from({ length: 200 }, () => ({ c: CROWD[Math.floor(r() * CROWD.length)], p: r() * 6.28, empty: r() < 0.18 }));
  const sand = Array.from({ length: 260 }, () => ({ x: r(), y: 150 + Math.floor(r() * 30), c: r() < 0.5 ? '#cf9c58' : '#efc684' }));

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const aspect = rect.width > 0 && rect.height > 0 ? rect.width / rect.height : 16 / 9;
    W = Math.max(120, Math.min(520, Math.ceil(H * aspect)));
    if (canvas.width !== W) { canvas.width = W; canvas.height = H; }
  }

  const px = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), w, h); };

  function drawSky(t) {
    for (let i = 0; i < SKY.length; i++) {
      const [y0, c] = SKY[i];
      const y1 = SKY[i + 1]?.[0] ?? 130;
      px(0, y0, W, y1 - y0, c);
      if (i > 0) { // dithered edge into the band above
        ctx.fillStyle = c;
        for (let x = (i % 2) * 2; x < W; x += 4) ctx.fillRect(x, y0 - 1, 1, 1);
      }
    }
    for (const s of stars) {
      const tw = Math.sin(t * s.s + s.p);
      if (tw < -0.3) continue;
      px(s.x * W, s.y, 1, 1, tw > 0.75 ? '#fff6d8' : s.y < 22 ? '#8a78b8' : '#b48ac0');
    }
  }

  function drawSun(cx) {
    const cy = 108, rad = 28;
    for (let dy = -rad; dy <= 6; dy++) {
      const hw = Math.floor(Math.sqrt(rad * rad - dy * dy));
      const y = cy + dy;
      // retro stripes across the lower half of the sun
      if (dy > -12 && ((dy + 30) % 6 < (dy > -4 ? 3 : 2))) continue;
      px(cx - hw, y, hw * 2, 1, dy < -18 ? '#fff0b8' : dy < -6 ? '#ffe08a' : '#ffc860');
    }
  }

  function drawHills(t) {
    const offFar = t * 1.6, offNear = t * 4.2;
    for (let x = 0; x < W; x++) {
      const hf = Math.round(112 - 6 - far(x + offFar));
      px(x, hf, 1, 150 - hf, '#8c3a6a');
      const hn = Math.round(124 - 4 - near(x + offNear));
      px(x, hn, 1, 150 - hn, '#56244f');
    }
  }

  function drawClouds(t) {
    for (const c of clouds) {
      const span = W + c.w + 20;
      const x = ((c.x * span - t * c.speed) % span + span) % span - c.w - 10;
      c.rows.forEach(([off, w], i) => {
        const color = i === 0 ? '#ffd8a8' : i === c.rows.length - 1 ? '#c86a7a' : '#f6a08a';
        px(x + off, c.y + i, w, 1, color);
      });
    }
  }

  function drawBirds(t) {
    for (const b of birds) {
      const span = W + 40;
      const x = span - (((b.x * span + t * b.speed) % span) + span) % span - 20;
      const y = b.y + Math.round(Math.sin(t * 0.7 + b.p) * 3);
      const up = Math.sin(t * 9 + b.p) > 0;
      const c = '#3a1f44';
      px(x, y, 1, 1, c);
      if (up) { px(x - 2, y - 1, 2, 1, c); px(x + 1, y - 1, 2, 1, c); }
      else { px(x - 2, y, 2, 1, c); px(x + 1, y, 2, 1, c); }
    }
  }

  function drawColosseum(t, cx) {
    const module = 14;
    const n = Math.max(5, Math.min(19, Math.floor((W - 40) / module)));
    const cw = n * module + 4;
    const x0 = Math.round(cx - cw / 2);
    // lower tier
    px(x0, 111, cw, 36, '#b87a4e');
    px(x0, 111, cw, 2, '#e8b07a');
    px(x0, 144, cw, 3, '#8a5236');
    for (let i = 0; i < n; i++) {
      const ax = x0 + 4 + i * module;
      px(ax - 2, 113, 1, 31, '#9a6040'); // pillar edge
      px(ax + 1, 118, 8, 24, '#4a2230');
      px(ax + 2, 117, 6, 1, '#4a2230');
      px(ax + 3, 116, 4, 1, '#4a2230');
      px(ax + 1, 142, 8, 2, '#6a3a34');
    }
    // upper tier with the crowd
    const ux = x0 + 8, uw = cw - 16;
    px(ux, 97, uw, 14, '#c98e5c');
    px(ux, 96, uw, 2, '#f0c088');
    px(ux, 109, uw, 2, '#9a6040');
    const m = Math.floor((uw - 4) / 8);
    for (let i = 0; i < m; i++) {
      const ax = ux + 4 + i * 8;
      px(ax, 100, 4, 8, '#4a2230');
      px(ax + 1, 99, 2, 1, '#4a2230');
      const fan = crowdSeed[i % crowdSeed.length];
      if (!fan.empty) {
        const bob = Math.sin(t * 5 + fan.p) > 0.55 ? -1 : 0;
        px(ax + 1, 103 + bob, 2, 2, '#f4d0a8');
        px(ax, 105 + bob, 4, 3 - bob, fan.c);
        if (bob && !lite) px(ax + 3, 101, 1, 2, '#f4d0a8'); // a cheering arm
      }
    }
    // darker curved ends so it reads as a ring
    ctx.globalAlpha = 0.28;
    px(x0, 96, 10, 51, '#2a1020');
    px(x0 + cw - 10, 96, 10, 51, '#2a1020');
    ctx.globalAlpha = 1;
    // flags
    const nf = Math.min(flags.length || 1, Math.max(2, Math.floor(uw / 34)));
    for (let i = 0; i < nf; i++) {
      const fx = Math.round(ux + (uw * (i + 0.5)) / nf);
      px(fx, 82, 1, 14, '#3a2030');
      px(fx, 81, 1, 1, '#f0c088');
      const color = flags[i % flags.length] || '#e74c3c';
      for (let col = 0; col < 9; col++) {
        const wave = Math.round(Math.sin(t * 5 - col * 0.8 + i) * (col / 8) * 1.5);
        px(fx + 1 + col, 83 + wave, 1, 5 - (col > 6 ? 1 : 0), color);
        if (col % 3 === 1) px(fx + 1 + col, 83 + wave, 1, 1, 'rgba(255,255,255,0.35)');
      }
    }
    return { x0, cw };
  }

  function drawTorch(t, x, phase) {
    px(x, 124, 2, 23, '#3a2030');
    px(x - 2, 121, 6, 3, '#6a4030');
    const f = Math.abs(Math.floor(t * 10 + phase)) % 3;
    ctx.globalAlpha = 0.16 + (f === 1 ? 0.05 : 0);
    for (let dy = -10; dy <= 10; dy++) {
      const hw = Math.floor(Math.sqrt(110 - dy * dy));
      px(x + 1 - hw, 117 + dy, hw * 2, 1, '#ffb060');
    }
    ctx.globalAlpha = 1;
    const shapes = [[[0, 4, 4], [1, 3, 2], [1, 1, 2]], [[0, 4, 4], [0, 2, 3], [2, 0, 1]], [[0, 4, 4], [1, 2, 3], [1, 0, 1]]];
    const [base, mid, tip] = shapes[f];
    px(x - 1 + base[0], 117, base[2], 4, '#e04a20');
    px(x - 1 + mid[0], 116 - mid[1] + 2, mid[2], 3, '#ff8a20');
    px(x - 1 + tip[0] + 1, 114 - tip[1] + 1, tip[2], 2, '#ffd040');
  }

  function drawGround() {
    px(0, 147, W, 33, '#e3b26a');
    px(0, 147, W, 2, '#f0c888');
    px(0, 172, W, 8, '#c88a48');
    for (const s of sand) px(s.x * W, s.y, s.y > 171 ? 1 : 2, 1, s.y > 171 ? '#b07438' : s.c);
  }

  function frame(now) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    if (now - last < 1000 / fps) return;
    last = now;
    const t = reduced ? 30 : Math.max(0, now - t0) / 1000; // the first frame can be stamped just before t0
    resize();
    const cx = Math.round(W / 2);
    drawSky(t);
    drawSun(cx);
    drawClouds(t);
    drawHills(t);
    drawBirds(t);
    const { x0, cw } = drawColosseum(t, cx);
    drawGround();
    drawTorch(t, x0 - 8, 0);
    drawTorch(t, x0 + cw + 6, 1.3);
    if (reduced) running = false; // one still frame
  }
  raf = requestAnimationFrame(frame);
  const onResize = () => { last = 0; if (!running && reduced) { running = true; raf = requestAnimationFrame(frame); } };
  addEventListener('resize', onResize);

  return {
    setFlags(colors) { flags = colors && colors.length ? colors : DEFAULT_FLAGS; },
    stop() { running = false; cancelAnimationFrame(raf); removeEventListener('resize', onResize); },
  };
}
