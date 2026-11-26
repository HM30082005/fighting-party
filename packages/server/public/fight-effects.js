// Stage 8: generic pixel visuals for abilities on the big screen (zones, beams, summons, statuses,
// arena effects, "Ability name!" callouts). Stage 9 adds AI-drawn effect art on top of these.
import { drawFighter, ART_SCALE } from '/theme/fighter.js';
import { gridCanvas } from '/theme/pixel-art.js';

// -- Stage 9: the AI's ability art (icon, 16x16 thing, 32x32 impact), by art key
const ART = new Map();
let artFor = '';
/** Fetches the room's ability art when its version changes (host-view calls this on every state). */
export function loadAbilityArt(code, version) {
  const want = `${code}:${version}`;
  if (want === artFor) return;
  artFor = want;
  fetch(`/api/rooms/${encodeURIComponent(code)}/art`)
    .then((r) => (r.ok ? r.json() : null))
    .then((res) => {
      if (!res?.ok || artFor !== want) return;
      for (const [key, a] of Object.entries(res.art)) {
        ART.set(key, { icon: gridCanvas(a.icon), thing: gridCanvas(a.thing), impact: gridCanvas(a.impact) });
      }
    })
    .catch(() => { if (artFor === want) artFor = ''; });
}
const artOf = (key) => (key ? ART.get(key) : null);

export const STATUS_ICONS = {
  Burning: '🔥', Soaked: '💧', Shocked: '⚡', Frozen: '🧊', Poisoned: '☠️', Drunk: '🍺', Stinky: '🦨',
  Slowed: '🐌', Weakened: '🥀', Vulnerable: '🎯', Marked: '❌', Stunned: '💫', Rooted: '🌱',
  Silenced: '🤐', Confused: '😵‍💫', Enraged: '😡', Hyped: '🤩', Shielded: '🛡️',
};
const STATUS_TINT = {
  Burning: '#ff6a2a', Soaked: '#3fa7ff', Shocked: '#fff36a', Frozen: '#bfe9ff', Poisoned: '#8bc34a', Stinky: '#9ccc65',
  Slowed: '#9e9e9e', Rooted: '#66bb6a', Drunk: '#ffb74d', Weakened: '#a1887f', Vulnerable: '#ff5252', Stunned: '#ffe066',
};
const GLOW = { invulnerable: '#fff6a0', intangible: '#cfd8dc', counter: '#ffffff', reflect: '#e1bee7', armor: '#ffb74d', frozen: '#bfe9ff', timeStop: '#b388ff' };

export function createEffectsLayer(ctx, match, FLOOR_Y) {
  const S = ART_SCALE;
  const callouts = [];
  const sparks = [];
  const snap = (v) => Math.round(v / S) * S;
  const colorOf = (owner, c) => c || (owner === 'a' ? match.a : match.b).color;
  const y = (alt) => FLOOR_Y - alt;

  function px(x, yy, w, h, fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(snap(x), snap(yy), Math.max(S, snap(w)), Math.max(S, snap(h)));
  }
  /** A ring of pixel squares. */
  function ring(cx, cy, r, fill, thick = 1, squash = 1) {
    const n = Math.max(12, Math.round(r / 6));
    ctx.fillStyle = fill;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      for (let t = 0; t < thick; t++) ctx.fillRect(snap(cx + Math.cos(a) * (r - t * S)), snap(cy + Math.sin(a) * (r - t * S) * squash), S, S);
    }
  }

  function callout(c, frame) {
    const f = frame[c.side];
    callouts.push({ side: c.side, x: f.x, alt: f.alt + 260, text: `${c.name}!`, note: c.passive && !c.note ? 'passive' : c.note ?? '', color: colorOf(c.side, c.color), life: 75, art: c.art });
    if (callouts.length > 6) callouts.shift();
  }

  /** New kinds of effect numbers. Returns true when it handled the effect. */
  function fx(e, particles, popups) {
    const yy = y(e.alt);
    const burst = (n, colors, speed) => {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = speed * (0.4 + Math.random());
        particles.push({ x: e.x, y: yy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 18 + Math.random() * 14, color: colors[i % colors.length] });
      }
    };
    switch (e.kind) {
      case 'heal':
        popups.push({ x: e.x, y: yy, text: `+${e.damage}`, life: 50, heal: true });
        burst(8, ['#7dff9a', '#d9ffe0'], 4);
        return true;
      case 'dodge':
      case 'immune':
        popups.push({ x: e.x, y: yy - 20, text: e.kind === 'dodge' ? (e.move === 'counter!' ? 'COUNTER!' : 'dodge!') : e.move === 'break free' ? 'BREAK FREE' : 'immune', life: 40, block: true });
        return true;
      case 'shatter':
        burst(22, ['#bfe9ff', '#ffffff', '#7fd6ff'], 9);
        popups.push({ x: e.x, y: yy - 40, text: 'SHATTER!', life: 50, block: true });
        return true;
      case 'boom':
        burst(26, ['#ffb02a', '#ff5a2a', '#fff36a'], 10);
        popups.push({ x: e.x, y: yy - 40, text: e.move.toUpperCase(), life: 50 });
        return true;
    }
    return false;
  }

  // -- arena-wide effects
  function beginArena(f) {
    const ar = f.arena;
    if (ar?.kind === 'tilt') {
      ctx.translate(800, FLOOR_Y);
      ctx.rotate(ar.dir * 0.05);
      ctx.translate(-800, -FLOOR_Y);
    }
  }
  const shaking = (f) => f.arena?.kind === 'shake';
  function endArena(f, pos) {
    const ar = f.arena;
    if (!ar) return;
    if (ar.kind === 'lightsOut') {
      ctx.save();
      ctx.fillStyle = 'rgba(8, 4, 16, 0.9)';
      ctx.beginPath();
      ctx.rect(0, 0, 1600, 900);
      for (const k of ['a', 'b']) {
        const p = pos[k];
        ctx.moveTo(p.x + 150, y(p.alt + 110));
        ctx.arc(p.x, y(p.alt + 110), 150, 0, Math.PI * 2, true);
      }
      ctx.fill('evenodd');
      ctx.restore();
    }
    if (ar.kind === 'slowmo') {
      ctx.fillStyle = 'rgba(120, 160, 255, 0.12)';
      ctx.fillRect(0, 0, 1600, 900);
    }
    if (ar.kind === 'lowGravity' && Math.random() < 0.3) sparks.push({ x: Math.random() * 1600, y: FLOOR_Y, vy: -1 - Math.random() * 2, life: 120, color: '#ffffff' });
    const label = { lowGravity: 'LOW GRAVITY', lightsOut: 'LIGHTS OUT', shake: 'EARTHQUAKE', tilt: 'TILT!', slowmo: 'SLOW-MO' }[ar.kind];
    ctx.font = '20px "Press Start 2P", monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#1e1020';
    ctx.fillText(label, 803, 233);
    ctx.fillStyle = '#ffe066';
    ctx.fillText(label, 800, 230);
  }

  // -- zones, walls and summons (behind the fighters)
  /** Draws a grid canvas centred at (cx, cy), w x h stage px, optionally flipped and rotated. */
  function sprite(img, cx, cy, w, h, { flip = false, rot = 0, alpha = 1 } = {}) {
    if (!img) return;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(snap(cx), snap(cy));
    if (rot) ctx.rotate(rot);
    if (flip) ctx.scale(-1, 1);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
    ctx.restore();
  }

  /** AI art for a zone, summon or bomb, drawn over the plain look. */
  function entityArt(e, now, front) {
    const art = artOf(e.art);
    if (!art) return;
    const pulse = 1 + (Math.floor(now / 150) % 2) * 0.06;
    switch (e.kind) {
      case 'hazard': case 'healZone': case 'trap':
        if (front) return;
        // a row of impact sprites along the zone, squashed onto the floor
        for (let i = 0, n = Math.max(1, Math.round(e.w / 110)); i < n; i++) {
          sprite(art.impact, e.x - e.w / 2 + (i + 0.5) * (e.w / n), FLOOR_Y - 26, (e.w / n) * 1.05, 64 * pulse, { alpha: 0.9 });
        }
        return;
      case 'bomb': case 'turret':
        if (!front) sprite(art.thing, e.x, FLOOR_Y - 34, 64, 64, { flip: e.dir === -1 });
        return;
      case 'wall':
        if (!front) sprite(art.impact, e.x, y(e.h / 2), Math.max(80, e.w * 3), e.h, { alpha: 0.95 });
        return;
      case 'cloud':
        if (front) sprite(art.impact, e.x, y(e.alt), 190 * pulse, 150 * pulse, { alpha: 0.95 });
        return;
      case 'marker':
        if (!front) sprite(art.thing, e.x, y(160) + Math.sin(now / 120) * 8, 56, 56);
        return;
      case 'burst': case 'slam': {
        if (!front) return;
        const r = Math.max(60, e.w) * (0.5 + e.t * 0.7);
        sprite(art.impact, e.x, y(e.alt), r * 2, (e.kind === 'slam' ? r : r * 2), { alpha: 1 - e.t * 0.8 });
        return;
      }
      case 'beam': {
        if (!front) return;
        const len = Math.abs(e.w - 50);
        const size = Math.max(48, e.h * 1.6);
        for (let d = 0; d < len; d += size * 0.8) {
          sprite(art.thing, e.x + e.dir * (50 + d), y(e.alt) + Math.sin(now / 60 + d) * 4, size, size, { flip: e.dir === -1 });
        }
        sprite(art.impact, e.x + e.dir * e.w, y(e.alt), size * 2.2 * pulse, size * 2.2 * pulse, { alpha: 0.9 });
        return;
      }
    }
  }

  /** A shot or drop with AI art. Returns false when there is no art for it (yet). */
  function drawArtShot(pr, now) {
    const art = artOf(pr.art);
    if (!art?.thing) return false;
    const d = Math.max(40, (pr.size ?? 20) * 2.6);
    const spin = pr.path === 'boomerang' || pr.path === 'bounce' ? (now / 90) % (Math.PI * 2) : 0;
    const cy = y(pr.alt);
    if (pr.kind !== 'drop') {
      for (let i = 1; i <= 3; i++) sprite(art.thing, pr.x - pr.dir * i * d * 0.45, cy, d * (1 - i * 0.2), d * (1 - i * 0.2), { flip: pr.dir === -1, alpha: 0.35 - i * 0.08 });
    }
    sprite(art.thing, pr.x, cy, d, d, { flip: pr.dir === -1, rot: pr.kind === 'drop' ? Math.PI / 2 : spin });
    return true;
  }

  function drawBehind(f, now) {
    for (const e of f.entities ?? []) {
      if (artOf(e.art)) entityArt(e, now, false);
      if (artOf(e.art) && ['bomb', 'turret', 'wall', 'marker'].includes(e.kind)) continue;
      const c = colorOf(e.owner, e.color);
      const blink = Math.floor(now / 120) % 2;
      switch (e.kind) {
        case 'hazard': {
          const tint = STATUS_TINT[e.status] ?? c;
          ctx.globalAlpha = 0.55;
          px(e.x - e.w / 2, FLOOR_Y - S, e.w, S * 3, tint);
          ctx.globalAlpha = 1;
          for (let i = 0; i < e.w / 24; i++) {
            const bx = e.x - e.w / 2 + ((i * 24 + now / 20) % e.w);
            px(bx, FLOOR_Y - S * (2 + ((i + blink) % 3)), S, S, tint);
          }
          break;
        }
        case 'healZone':
          ctx.globalAlpha = 0.45;
          px(e.x - e.w / 2, FLOOR_Y - S, e.w, S * 2, '#5be07a');
          ctx.globalAlpha = 1;
          for (let i = 0; i < 5; i++) px(e.x - e.w / 2 + (i + 0.5) * (e.w / 5), FLOOR_Y - S * 4 - ((now / 15 + i * 13) % 60), S * 2, S * 2, '#b9ffc9');
          break;
        case 'trap':
          px(e.x - e.w / 2, FLOOR_Y - S, e.w, S, '#1e1020');
          for (let i = 0; i <= e.w / 16; i++) px(e.x - e.w / 2 + i * 16, FLOOR_Y - S * (blink ? 3 : 2), S, S * 2, c);
          break;
        case 'bomb': {
          const left = 1 - e.t;
          px(e.x - 12, FLOOR_Y - 28, 24, 24, '#1e1020');
          px(e.x - 8, FLOOR_Y - 24, 16, 16, left < 0.3 && blink ? '#ff5a2a' : c);
          px(e.x + 4, FLOOR_Y - 36, S, 8, '#ffe066');
          ctx.globalAlpha = 0.25;
          ring(e.x, FLOOR_Y - 4, e.w, c, 1, 0.15);
          ctx.globalAlpha = 1;
          break;
        }
        case 'marker':
          ring(e.x, FLOOR_Y - 4, e.w * (1 - e.t * 0.5), blink ? '#ff5252' : c, 2, 0.2);
          break;
        case 'wall':
          px(e.x - e.w / 2, y(e.h), e.w, e.h, '#1e1020');
          px(e.x - e.w / 2 + S, y(e.h) + S, e.w - 2 * S, e.h - S, c);
          for (let i = 0; i < e.h / 32; i++) px(e.x - e.w / 2 + S, y(e.h) + 16 + i * 32, e.w - 2 * S, S, 'rgba(0,0,0,0.3)');
          break;
        case 'minion': {
          const p = match[e.owner];
          drawFighter(ctx, { x: e.x, floorY: FLOOR_Y, alt: 0, face: e.dir, pose: 'walk', poseTick: Math.floor(now / 16), color: p.color, seed: p.id + 'm', look: p.look, scale: 2 });
          break;
        }
        case 'decoy': {
          const p = match[e.owner];
          drawFighter(ctx, { x: e.x, floorY: FLOOR_Y, alt: 0, face: e.owner === 'a' ? 1 : -1, pose: 'idle', poseTick: Math.floor(now / 16), color: p.color, seed: p.id, look: p.look, alpha: 0.85 });
          break;
        }
        case 'turret':
          px(e.x - 22, FLOOR_Y - 40, 44, 40, '#1e1020');
          px(e.x - 18, FLOOR_Y - 36, 36, 32, c);
          px(e.x + (e.dir === 1 ? 14 : -38), FLOOR_Y - 32, 24, 10, '#1e1020');
          px(e.x - 6, FLOOR_Y - 52, 12, 12, blink ? '#ff5252' : '#ffe066');
          break;
        case 'steam':
          ctx.globalAlpha = 0.6 * (1 - e.t);
          for (let i = 0; i < 9; i++) px(e.x - 80 + ((i * 37) % 160), y(40 + ((i * 53 + now / 8) % 220)), 28, 28, '#e8eef2');
          ctx.globalAlpha = 1;
          break;
      }
    }
  }

  // -- glow and charge under a fighter
  function drawAura(k, f, ex, now) {
    if (!ex.glow && !ex.charge) return;
    const h = 220 * (ex.scale ?? 1);
    const c = GLOW[ex.glow] ?? colorOf(k, '');
    ctx.globalAlpha = ex.glow === 'intangible' ? 0.35 : 0.55;
    ring(f.x, y(f.alt + h / 2), h * 0.55 + (Math.floor(now / 100) % 2) * S, c, 2, 1);
    ctx.globalAlpha = 1;
  }

  // -- statuses, shields and charge bars over a fighter
  function drawOver(k, f, ex, now) {
    const h = 220 * (ex.scale ?? 1);
    const top = y(f.alt + h + 30);
    if (ex.shield > 0) {
      ctx.globalAlpha = 0.4;
      ring(f.x, y(f.alt + h / 2), h * 0.62, '#9ad8ff', 2, 1);
      ctx.globalAlpha = 1;
    }
    if (ex.statuses?.includes('Frozen')) {
      ctx.globalAlpha = 0.45;
      px(f.x - 50, y(f.alt + h), 100, h, '#bfe9ff');
      ctx.globalAlpha = 1;
    }
    if (ex.statuses?.includes('Stunned')) {
      for (let i = 0; i < 3; i++) {
        const a = now / 200 + (i * Math.PI * 2) / 3;
        px(f.x + Math.cos(a) * 36, top + 10 + Math.sin(a) * 8, S * 2, S * 2, '#ffe066');
      }
    }
    if (ex.statuses?.length) {
      ctx.font = '26px sans-serif';
      ctx.textAlign = 'center';
      const icons = ex.statuses.slice(0, 6).map((s) => STATUS_ICONS[s] ?? '');
      const w = icons.length * 30;
      icons.forEach((ic, i) => ctx.fillText(ic, f.x - w / 2 + 15 + i * 30, top - 6));
    }
    if (ex.charge != null && ex.charge < 1) {
      px(f.x - 40, top + 4, 80, 10, '#1e1020');
      px(f.x - 38, top + 6, 76 * ex.charge, 6, '#ffe066');
    }
  }

  // -- projectiles with their own size and colour, and rain drops
  function drawShot(pr, color, now) {
    const cx = pr.x;
    const cy = y(pr.alt);
    const r = Math.max(6, pr.size ?? 20);
    if (pr.kind === 'drop') {
      px(cx - r / 2, cy - r, r, r * 1.4, '#1e1020');
      px(cx - r / 2 + S, cy - r + S, r - 2 * S, r * 1.4 - 2 * S, color);
      return;
    }
    const spin = pr.path === 'boomerang' || pr.path === 'bounce' ? Math.floor(now / 60) % 4 : 0;
    for (let i = 1; i <= 3; i++) {
      ctx.globalAlpha = 0.6 - i * 0.15;
      px(cx - pr.dir * i * r * 0.7 - r / 3, cy - r / 3, (r * 2) / 3, (r * 2) / 3, color);
    }
    ctx.globalAlpha = 1;
    px(cx - r, cy - r, r * 2, r * 2, '#1e1020');
    px(cx - r + S, cy - r + S, r * 2 - 2 * S, r * 2 - 2 * S, color);
    const hx = spin % 2 ? -r / 3 : r / 6;
    px(cx + hx * pr.dir - S, cy - r / 2 - S, r / 2, r / 2, '#fff6c8');
  }

  // -- beams, bursts, clouds and callouts (in front)
  function drawFront(f, now, pos) {
    for (const e of f.entities ?? []) {
      if (artOf(e.art)) {
        entityArt(e, now, true);
        if (['burst', 'slam', 'beam', 'cloud'].includes(e.kind)) continue;
      }
      const c = colorOf(e.owner, e.color);
      switch (e.kind) {
        case 'beam': {
          const x1 = e.x + e.dir * 50;
          const x2 = e.x + e.dir * e.w;
          const th = Math.max(16, e.h) * (0.8 + (Math.floor(now / 50) % 2) * 0.25);
          px(Math.min(x1, x2), y(e.alt) - th / 2 - S, Math.abs(x2 - x1), th + 2 * S, '#1e1020');
          px(Math.min(x1, x2), y(e.alt) - th / 2, Math.abs(x2 - x1), th, c);
          px(Math.min(x1, x2), y(e.alt) - th / 6, Math.abs(x2 - x1), th / 3, '#fff6c8');
          break;
        }
        case 'burst':
        case 'slam': {
          const r = Math.max(20, e.w) * (0.35 + e.t * 0.65);
          ctx.globalAlpha = 1 - e.t;
          ring(e.x, y(e.alt), r, c, 3, e.kind === 'slam' ? 0.25 : 1);
          ring(e.x, y(e.alt), r * 0.6, '#fff6c8', 1, e.kind === 'slam' ? 0.25 : 1);
          ctx.globalAlpha = 1;
          break;
        }
        case 'cloud': {
          const tint = STATUS_TINT[e.status] ?? '#78909c';
          for (let i = 0; i < 5; i++) px(e.x - 70 + i * 28, y(e.alt) - 20 + ((i * 7) % 3) * S, 36, 32, tint);
          if (Math.floor(now / 90) % 3 === 0) px(e.x - 60 + Math.random() * 120, y(e.alt) + 20, S, 12, tint);
          break;
        }
        case 'counter':
          ctx.globalAlpha = 0.5;
          px(e.x - 6, y(260), 12, 260, '#ffffff');
          ctx.globalAlpha = 1;
          break;
      }
    }
    // floating dust (low gravity)
    for (let i = sparks.length - 1; i >= 0; i--) {
      const sp = sparks[i];
      sp.y += sp.vy;
      if (--sp.life <= 0) { sparks.splice(i, 1); continue; }
      ctx.globalAlpha = Math.min(1, sp.life / 40);
      px(sp.x, sp.y, S, S, sp.color);
      ctx.globalAlpha = 1;
    }
    // "Ability name!" over whoever used it
    ctx.textAlign = 'center';
    for (let i = callouts.length - 1; i >= 0; i--) {
      const c = callouts[i];
      if (--c.life <= 0) { callouts.splice(i, 1); continue; }
      const p = pos[c.side];
      const rise = (75 - c.life) * 0.6;
      const yy = y(p.alt + 270) - rise;
      ctx.globalAlpha = Math.min(1, c.life / 15);
      ctx.font = '22px "Press Start 2P", monospace';
      const icon = artOf(c.art)?.icon;
      const w = ctx.measureText(c.text).width;
      const lead = icon ? 64 : 0;
      // keep the whole callout (icon + name) on screen, on a dark backing so it reads on any background
      const x = Math.min(1600 - 16 - w / 2, Math.max(16 + lead + w / 2, p.x));
      ctx.fillStyle = 'rgba(30, 16, 32, 0.78)';
      ctx.fillRect(x - w / 2 - lead - 10, yy - 34, w + lead + 20, c.note ? 74 : 46);
      ctx.fillStyle = '#1e1020';
      ctx.fillText(c.text, x + 3, yy + 3);
      ctx.fillStyle = c.color;
      ctx.fillText(c.text, x, yy);
      if (icon) sprite(icon, x - w / 2 - 34, yy - 11, 48, 48);
      if (c.note) {
        ctx.font = '14px "Press Start 2P", monospace';
        ctx.fillStyle = '#1e1020';
        ctx.fillText(c.note, x + 2, yy + 26);
        ctx.fillStyle = '#fff6c8';
        ctx.fillText(c.note, x, yy + 24);
      }
      ctx.globalAlpha = 1;
    }
  }

  return {
    reset() { callouts.length = 0; sparks.length = 0; },
    callout, fx, beginArena, endArena, shaking, drawBehind, drawAura, drawOver, drawShot, drawArtShot, drawFront,
  };
}
