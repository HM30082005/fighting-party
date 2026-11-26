// Live fight on the big screen (stage 4). The server sends ~30 frames a second; this draws them
// at the screen's refresh rate, a few ticks in the past so it can smooth between frames.
import { esc } from '/common.js';
import { drawFighter, drawShadow, ART_SCALE } from '/theme/fighter.js';
import { createEffectsLayer, STATUS_ICONS } from '/fight-effects.js';

export const FLOOR_Y = 822; // stage px where feet touch the sand
const TICK_MS = 1000 / 60;
/** Draw this many ticks behind the newest frame, so there is always a next frame to blend to. */
const RENDER_DELAY_TICKS = 4;
const KEY_LABEL = { left: '◀', right: '▶', up: '▲', down: '▼', punch: 'P', kick: 'K', block: 'B', ab0: '1', ab1: '2', ab2: '3' };

/**
 * @param {HTMLElement} root  element to fill (sits on the 1600x900 stage)
 * @param {{ a: {name,color,id,look}, b: {name,color,id,look}, label: string }} match
 */
export function createFightView(root, match) {
  root.innerHTML = `
    <canvas class="fight-canvas" width="1600" height="900"></canvas>
    <div class="fhud">
      ${side('a', match.a)}
      <div class="ftimer px-panel px-notch"><b id="fTime">90</b></div>
      ${side('b', match.b)}
    </div>
    <div class="fight-no px-label">${esc(match.label)}</div>
    <div class="fbanner" id="fBanner" hidden></div>`;
  const $ = (s) => root.querySelector(s);
  const canvas = $('.fight-canvas');
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  const frames = []; // newest last
  let recvAt = 0; // performance.now() when the newest frame arrived
  let latestTick = 0;
  const particles = [];
  const popups = [];
  const flashUntil = { a: 0, b: 0 };
  let shake = 0;
  let raf = 0;
  let lastHp = { a: 100, b: 100 };
  let bannerKey = '';
  const effects = createEffectsLayer(ctx, match, FLOOR_Y);

  function side(key, p) {
    return `<div class="fside ${key}" style="--pc:${esc(p.color)}">
      <div class="fname">${esc(p.name)}</div>
      <div class="px-hp fhp"><i class="trail" id="trail-${key}" style="width:100%"></i><i id="hp-${key}" style="width:100%"></i><i class="over" id="over-${key}" style="width:0%"></i></div>
      <div class="fsub"><span class="fkeys" id="keys-${key}"></span><span class="fstat" id="st-${key}"></span><span class="fnet" id="net-${key}"></span></div>
    </div>`;
  }

  function frame(f) {
    const last = frames[frames.length - 1];
    if (last && last.fightId !== f.fightId) {
      // a different fight: start over
      frames.length = 0; particles.length = 0; popups.length = 0; bannerKey = ''; effects.reset();
    } else if (last && f.tick <= last.tick) return; // stale / duplicate
    frames.push(f);
    if (frames.length > 20) frames.shift();
    recvAt = performance.now();
    latestTick = f.tick;
    for (const fx of f.fx) spawnFx(fx);
    for (const c of f.callouts ?? []) effects.callout(c, f);
    hud(f);
  }

  function hud(f) {
    for (const k of ['a', 'b']) {
      const hp = f[k].hp;
      const bar = $(`#hp-${k}`);
      bar.style.width = `${Math.min(100, hp)}%`;
      $(`#over-${k}`).style.width = `${Math.max(0, Math.min(50, hp - 100)) * 2}%`;
      const st = f[k].ex?.statuses ?? [];
      const stEl = $(`#st-${k}`);
      const stKey = st.join(',') + '|' + (f[k].ex?.shield ?? 0);
      if (stEl.dataset.k !== stKey) {
        stEl.dataset.k = stKey;
        stEl.innerHTML = st.map((x) => `<span title="${esc(x)}">${STATUS_ICONS[x] ?? '?'}</span>`).join('') + (f[k].ex?.shield ? `<span class="sh">🛡${f[k].ex.shield}</span>` : '');
      }
      bar.className = hp <= 20 ? 'crit' : hp <= 45 ? 'low' : '';
      if (hp < lastHp[k]) {
        // the pale "trail" catches up a moment later, so you can see how much a hit took
        setTimeout(() => { const t = $(`#trail-${k}`); if (t) t.style.width = `${hp}%`; }, 450);
      }
      $(`#keys-${k}`).innerHTML = f[k].held.map((b) => `<span>${KEY_LABEL[b] ?? ''}</span>`).join('');
      const ping = f[k].ping;
      const net = $(`#net-${k}`);
      net.textContent = ping == null ? '' : `${ping} ms`;
      net.className = `fnet ${ping == null ? '' : ping > 250 ? 'bad' : ping > 120 ? 'meh' : 'good'}`;
    }
    lastHp = { a: f.a.hp, b: f.b.hp };
    const secs = Math.ceil(f.timeLeftMs / 1000);
    const t = $('#fTime');
    t.textContent = String(secs);
    t.parentElement.classList.toggle('low', secs <= 10 && f.phase === 'fight');
    banner(f);
  }

  function banner(f) {
    let text = '';
    let cls = '';
    if (f.phase === 'intro') { text = String(f.countdown ?? ''); cls = 'count'; }
    else if (f.phase === 'fight' && f.countdown === 0) { text = 'FIGHT!'; cls = 'go'; }
    else if (f.phase === 'ko' || f.phase === 'timeup') {
      const head = f.phase === 'ko' ? 'K.O.!' : 'TIME!';
      const who = f.winner === 'draw' ? 'Draw!' : `${f.winner === 'a' ? match.a.name : match.b.name} wins!`;
      text = `${head}<small>${esc(who)}</small>`;
      cls = 'ko';
    }
    const key = text + cls;
    if (key === bannerKey) return;
    bannerKey = key;
    const el = $('#fBanner');
    el.hidden = !text;
    el.className = `fbanner ${cls}`;
    el.innerHTML = text;
    // restart the pop animation
    void el.offsetWidth;
    el.classList.add('pop');
  }

  function spawnFx(fx) {
    const y = FLOOR_Y - fx.alt;
    if (effects.fx(fx, particles, popups)) return;
    const color = fx.kind === 'block' ? '#9ad8ff' : fx.kind === 'trip' ? '#ffe060' : '#fff3a0';
    const n = fx.kind === 'hit' ? 14 : 9;
    for (let i = 0; i < n; i++) {
      const a = (Math.PI * 2 * i) / n + Math.random() * 0.4;
      const sp = 4 + Math.random() * (fx.damage > 6 ? 9 : 6);
      particles.push({ x: fx.x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 16 + Math.random() * 10, color });
    }
    if (fx.damage > 0) {
      popups.push({ x: fx.x, y: y - 30, text: fx.kind === 'block' ? `-${fx.damage} blocked` : `-${fx.damage}`, life: 50, block: fx.kind === 'block' });
    }
    if (fx.kind !== 'block') {
      flashUntil[fx.victim] = performance.now() + 90;
      shake = Math.max(shake, fx.damage >= 8 ? 9 : 5);
    }
  }

  /** Fighter state at a fractional tick, blended between the two frames around it. */
  function sample(tick) {
    if (!frames.length) return null;
    let i = frames.length - 1;
    while (i > 0 && frames[i - 1].tick > tick) i--;
    const f1 = frames[i];
    const f0 = i > 0 ? frames[i - 1] : f1;
    if (tick >= f1.tick || f0 === f1) return { f: f1, t: 1, f0: f1 };
    const span = f1.tick - f0.tick;
    return { f: f1, f0, t: span > 0 ? Math.max(0, Math.min(1, (tick - f0.tick) / span)) : 1 };
  }

  function fighterAt(s, key, tick) {
    const p1 = s.f[key];
    const p0 = s.f0[key];
    // positions blend smoothly; the pose comes from the closer frame
    const near = s.t < 0.5 ? p0 : p1;
    const extra = Math.max(0, tick - (s.t < 0.5 ? s.f0.tick : s.f.tick));
    return {
      x: p0.x + (p1.x - p0.x) * s.t,
      alt: p0.alt + (p1.alt - p0.alt) * s.t,
      face: near.face,
      pose: near.pose,
      poseTick: near.poseTick + extra,
    };
  }

  function draw() {
    raf = requestAnimationFrame(draw);
    ctx.clearRect(0, 0, 1600, 900);
    if (!frames.length) return;
    const tick = latestTick + (performance.now() - recvAt) / TICK_MS - RENDER_DELAY_TICKS;
    const s = sample(Math.min(tick, latestTick));
    if (!s) return;
    ctx.save();
    effects.beginArena(s.f);
    if (effects.shaking(s.f)) shake = Math.max(shake, 6);
    if (shake > 0.3) {
      ctx.translate(Math.round((Math.random() - 0.5) * shake), Math.round((Math.random() - 0.5) * shake));
      shake *= 0.85;
    }
    const now = performance.now();
    const fa = fighterAt(s, 'a', tick);
    const fb = fighterAt(s, 'b', tick);
    effects.drawBehind(s.f, now);
    drawShadow(ctx, fa.x, FLOOR_Y, fa.alt);
    drawShadow(ctx, fb.x, FLOOR_Y, fb.alt);
    // the one attacking is drawn on top
    const order = isAttack(fb.pose) && !isAttack(fa.pose) ? [['a', fa], ['b', fb]] : [['b', fb], ['a', fa]];
    for (const [k, f] of order) {
      const p = match[k];
      const ex = s.f[k].ex ?? { scale: 1, alpha: 1, statuses: [], glow: null, shield: 0, charge: null };
      effects.drawAura(k, f, ex, now);
      drawFighter(ctx, {
        ...f, floorY: FLOOR_Y, color: p.color, seed: p.id, look: p.look, flash: now < flashUntil[k],
        scale: Math.max(2, Math.round(ART_SCALE * (ex.scale ?? 1))), alpha: ex.alpha ?? 1,
      });
      effects.drawOver(k, f, ex, now);
    }
    drawProjectiles(s.f.projectiles, now);
    effects.drawFront(s.f, now, { a: fa, b: fb });
    drawParticles();
    ctx.restore();
    effects.endArena(s.f, { a: fa, b: fb });
  }

  function drawProjectiles(list, now) {
    const S = ART_SCALE;
    for (const pr of list) {
      const color = pr.color || (pr.owner === 'a' ? match.a : match.b).color;
      if (pr.art && effects.drawArtShot(pr, now)) continue;
      if (pr.kind === 'drop' || (pr.size && pr.size !== 26)) { effects.drawShot(pr, color, now); continue; }
      const cx = Math.round(pr.x / S);
      const cy = Math.round((FLOOR_Y - pr.alt) / S);
      const wob = Math.floor(now / 80) % 2;
      // tail
      for (let i = 1; i <= 4; i++) {
        ctx.fillStyle = i % 2 ? color : '#ffe9a0';
        ctx.globalAlpha = 1 - i * 0.2;
        const sz = 6 - i;
        ctx.fillRect((cx - pr.dir * (i * 4 + 2) - sz / 2) * S, (cy - sz / 2 + (i % 2 ? wob : -wob)) * S, sz * S, sz * S);
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#1e1020';
      ctx.fillRect((cx - 5) * S, (cy - 5) * S, 10 * S, 10 * S);
      ctx.fillStyle = color;
      ctx.fillRect((cx - 4) * S, (cy - 4) * S, 8 * S, 8 * S);
      ctx.fillStyle = '#fff6c8';
      ctx.fillRect((cx - 2 + pr.dir) * S, (cy - 2 - wob) * S, 4 * S, 4 * S);
    }
  }

  function drawParticles() {
    const S = ART_SCALE;
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx; p.y += p.vy; p.vx *= 0.88; p.vy = p.vy * 0.88 + 0.25;
      if (--p.life <= 0) { particles.splice(i, 1); continue; }
      ctx.fillStyle = p.color;
      const sz = p.life > 12 ? 2 : 1;
      ctx.fillRect(Math.round(p.x / S) * S, Math.round(p.y / S) * S, sz * S, sz * S);
    }
    ctx.textAlign = 'center';
    ctx.font = '22px "Press Start 2P", monospace';
    for (let i = popups.length - 1; i >= 0; i--) {
      const p = popups[i];
      p.y -= 1.2;
      if (--p.life <= 0) { popups.splice(i, 1); continue; }
      ctx.globalAlpha = Math.min(1, p.life / 15);
      ctx.fillStyle = '#1e1020';
      ctx.fillText(p.text, p.x + 4, p.y + 4);
      ctx.fillStyle = p.heal ? '#7dff9a' : p.block ? '#9ad8ff' : '#fff36a';
      ctx.fillText(p.text, p.x, p.y);
      ctx.globalAlpha = 1;
    }
  }

  draw();
  return {
    frame,
    destroy() { cancelAnimationFrame(raf); root.innerHTML = ''; },
  };
}

function isAttack(pose) {
  return ['punch', 'kick', 'backKick', 'lowKick', 'airPunch', 'airKick', 'cast'].includes(pose);
}
