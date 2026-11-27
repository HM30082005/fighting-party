// Made-up rooms for previewing the big screen without phones: open /host?demo
import { DEMO_LOOKS } from '/theme/demo-looks.js';
// QR code of the made-up join link below (made with the same qrcode package the server uses).
const DEMO_QR = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAzNSAzNSIgc2hhcGUtcmVuZGVyaW5nPSJjcmlzcEVkZ2VzIj48cGF0aCBmaWxsPSIjZmZmZmZmIiBkPSJNMCAwaDM1djM1SDB6Ii8+PHBhdGggc3Ryb2tlPSIjMDAwMDAwIiBkPSJNMSAxLjVoN20zIDBoMW0zIDBoMW0xIDBoMW0yIDBoMm0xIDBoMm0yIDBoN00xIDIuNWgxbTUgMGgxbTIgMGgxbTEgMGgxbTMgMGgxbTEgMGgybTEgMGgxbTEgMGgxbTMgMGgxbTUgMGgxTTEgMy41aDFtMSAwaDNtMSAwaDFtMSAwaDRtMiAwaDFtMyAwaDFtMSAwaDNtMyAwaDFtMSAwaDNtMSAwaDFNMSA0LjVoMW0xIDBoM20xIDBoMW0xIDBoM20xIDBoMW0yIDBoMW0zIDBoMm0zIDBoMW0xIDBoMW0xIDBoM20xIDBoMU0xIDUuNWgxbTEgMGgzbTEgMGgxbTEgMGgxbTEgMGg3bTEgMGgxbTEgMGg1bTEgMGgxbTEgMGgzbTEgMGgxTTEgNi41aDFtNSAwaDFtMSAwaDNtNyAwaDFtMiAwaDJtMyAwaDFtNSAwaDFNMSA3LjVoN20xIDBoMW0xIDBoMW0xIDBoMW0xIDBoMW0xIDBoMW0xIDBoMW0xIDBoMW0xIDBoMW0xIDBoMW0xIDBoN005IDguNWgxbTMgMGgxbTEgMGgxbTEgMGgxbTEgMGgybTEgMGgxTTEgOS41aDFtMSAwaDVtMiAwaDNtMSAwaDJtMSAwaDJtNSAwaDJtMSAwaDVNMSAxMC41aDJtMSAwaDNtMyAwaDJtMSAwaDJtMiAwaDRtMyAwaDFtMiAwaDJtMSAwaDRNNiAxMS41aDVtMSAwaDVtMSAwaDJtMSAwaDFtMSAwaDFtNSAwaDFtMSAwaDJNMyAxMi41aDFtMSAwaDJtMSAwaDFtMSAwaDJtMSAwaDJtMSAwaDJtNCAwaDRtMSAwaDFtMSAwaDVNMSAxMy41aDNtMSAwaDdtMyAwaDNtNSAwaDFtMSAwaDJtMiAwaDJtMSAwaDJNMyAxNC41aDJtMyAwaDJtMiAwaDNtMSAwaDFtNCAwaDFtMSAwaDJtMiAwaDFtMiAwaDRNMSAxNS41aDFtMiAwaDFtMiAwaDNtNCAwaDRtMSAwaDFtMSAwaDNtMiAwaDJtMiAwaDNNMyAxNi41aDNtMyAwaDFtMSAwaDZtNCAwaDRtMSAwaDNtMSAwaDJNMyAxNy41aDFtMiAwaDVtMSAwaDFtMyAwaDNtMSAwaDFtMiAwaDJtMSAwaDFtMSAwaDJtMyAwaDFNNiAxOC41aDFtNyAwaDFtMiAwaDFtMiAwaDNtMSAwaDFtMSAwaDNtMSAwaDJtMSAwaDFNMSAxOS41aDJtMiAwaDFtMSAwaDFtMyAwaDRtMSAwaDFtOCAwaDJtMSAwaDJtMSAwaDJNMyAyMC41aDFtMSAwaDFtMiAwaDVtMSAwaDFtMiAwaDFtMSAwaDRtMSAwaDFtMSAwaDFtMSAwaDRNNCAyMS41aDJtMSAwaDJtMiAwaDFtMiAwaDFtNCAwaDNtMSAwaDNtMiAwaDNtMSAwaDJNMSAyMi41aDNtNCAwaDEwbTEgMGgybTEgMGgxbTEgMGgxbTIgMGgxbTIgMGgybTEgMGgxTTEgMjMuNWgxbTIgMGgybTEgMGgxbTIgMGgxbTEgMGgybTEgMGgxbTIgMGgybTEgMGgybTUgMGgxbTIgMGgyTTEgMjQuNWgxbTIgMGgybTIgMGgxbTEgMGg0bTEgMGgxbTEgMGgxbTEgMGgxbTEgMGg3bTEgMGg1TTEgMjUuNWgxbTEgMGgzbTEgMGgybTEgMGgybTEgMGgybTMgMGgxbTEgMGgxbTIgMGgxbTEgMGg1bTIgMGgxTTkgMjYuNWgxbTEgMGgxbTIgMGgybTIgMGgxbTEgMGgybTEgMGgxbTEgMGgxbTMgMGgxbTEgMGgxbTEgMGgxTTEgMjcuNWg3bTQgMGgybTIgMGgzbTIgMGgxbTEgMGgzbTEgMGgxbTEgMGgxbTEgMGgyTTEgMjguNWgxbTUgMGgxbTEgMGgxbTIgMGgxbTEgMGgxbTEgMGgxbTEgMGgybTEgMGg1bTMgMGg1TTEgMjkuNWgxbTEgMGgzbTEgMGgxbTEgMGgxbTEgMGgxbTEgMGgxbTEgMGgxbTEgMGgxbTUgMGgxbTEgMGg2TTEgMzAuNWgxbTEgMGgzbTEgMGgxbTEgMGg4bTIgMGg0bTEgMGgzbTIgMGg1TTEgMzEuNWgxbTEgMGgzbTEgMGgxbTEgMGg0bTEgMGg0bTMgMGgxbTIgMGg1TTEgMzIuNWgxbTUgMGgxbTIgMGgybTIgMGgzbTIgMGg0bTMgMGgybTEgMGgzTTEgMzMuNWg3bTEgMGgybTMgMGgxbTEgMGgzbTEgMGgxbTIgMGgzbTEgMGgybTMgMGgxIi8+PC9zdmc+Cg==';
const COLORS = ['#e74c3c', '#3498db', '#2ecc71', '#f1c40f', '#9b59b6', '#e67e22', '#1abc9c', '#ff6fb5'];
const NAMES = ['Misha', 'Dasha', 'Big Tom', 'Kolya', 'Lena', 'Sasha', 'Vova', 'Nastya'];

function players(n, doneCount = 0) {
  return NAMES.slice(0, n).map((name, i) => ({
    id: `p${i}`, name, color: COLORS[i], connected: i !== 4, isVip: i === 0, done: i < doneCount, look: DEMO_LOOKS[i] ?? null,
  }));
}

function room(phase, extra = {}) {
  return {
    code: 'BRKT', phase, serverNow: Date.now(), deadline: null, hostConnected: true,
    joinUrl: 'https://sunset-arena-party.trycloudflare.com/?room=BRKT', qrSrc: DEMO_QR, tournament: null,
    spice: 'nolimits', surveyStatus: phase === 'survey' ? 'answering' : null, ...extra,
  };
}

function tournament(status) {
  const ps = players(5);
  const pairs = [[0, 1], [2, 3], [4, 0], [1, 2], [3, 4], [0, 2], [1, 3], [2, 4], [3, 0], [4, 1]];
  const current = 3;
  const matches = pairs.map(([a, b], index) => {
    const done = index < current;
    const m = { index, a: `p${a}`, b: `p${b}`, status: done ? 'done' : 'waiting', readyIds: [], winnerId: null, hpLeft: null, hp: null, held: null, fightId: null };
    if (done) { m.winnerId = index % 2 ? m.b : m.a; m.hpLeft = index % 2 ? { a: 0, b: 38 } : { a: 61, b: 0 }; }
    return m;
  });
  const m = matches[current];
  if (status === 'waiting') m.readyIds = ['p1'];
  if (status === 'fighting') { m.status = 'fighting'; m.fightId = 1; m.hp = { a: 64, b: 18 }; m.held = { a: ['right', 'punch'], b: ['block'] }; }
  if (status === 'done') { m.status = 'done'; m.winnerId = 'p1'; m.hpLeft = { a: 47, b: 0 }; }
  return room('tournament', {
    players: ps,
    deadline: status === 'fighting' ? Date.now() + 41000 : status === 'waiting' ? Date.now() + 25000 : null,
    tournament: {
      matches, currentIndex: current,
      standings: [
        { playerId: 'p0', wins: 2, losses: 0, hpLeft: 99 }, { playerId: 'p3', wins: 1, losses: 0, hpLeft: 38 },
        { playerId: 'p1', wins: 0, losses: 1, hpLeft: 0 }, { playerId: 'p2', wins: 0, losses: 1, hpLeft: 0 },
        { playerId: 'p4', wins: 0, losses: 1, hpLeft: 0 },
      ],
    },
  });
}

export const DEMOS = {
  start: () => null,
  lobby: () => room('lobby', { players: players(5) }),
  'lobby-empty': () => room('lobby', { players: players(1) }),
  create: () => room('create', { players: players(5, 2), deadline: Date.now() + 74000 }),
  'survey-writing': () => room('survey', { players: players(5, 0), deadline: Date.now() + 15000, surveyStatus: 'writing', spice: 'pub' }),
  survey: () => room('survey', { players: players(5, 3), deadline: Date.now() + 8000 }),
  draft: () => room('draft', { players: players(5, 4), deadline: Date.now() + 33000 }),
  'fight-ready': () => tournament('waiting'),
  fight: () => tournament('fighting'),
  'fight-over': () => tournament('done'),
  pause: () => {
    const r = tournament('fighting');
    r.pauseEnabled = true;
    r.deadline = null;
    const ab = (name, type, activation, cooldown, description) => ({ name, type, activation, cooldown, description, icon: null });
    r.pause = {
      byId: 'p2', at: Date.now(), resumeAt: null,
      fighters: [
        { playerId: 'p1', fighting: true, hidden: 1, known: [
          ab('Kebab Shop Sprint', 'movement', 'tap', 6, 'Dashes forward and leaves a greasy puddle that makes the opponent Slowed for 3 s.'),
          ab('Group Chat Silence', 'curse', 'tap', 12, 'Silences the opponent for 2 s and Marks them: the next hit does 8 bonus damage.'),
        ] },
        { playerId: 'p2', fighting: true, hidden: 2, known: [ab('3 AM Karaoke', 'zone', 'channel', 10, 'Hold: a cloud of noise follows the opponent, 2 damage a second and Confused.')] },
        { playerId: 'p0', fighting: false, hidden: 3, known: [] },
        { playerId: 'p3', fighting: false, hidden: 0, known: [
          ab('Soggy Chips', 'projectile', 'tap', 5, 'Throws chips that make the opponent Soaked for 4 s.'),
          ab('Pub Quiz Rage', 'support', 'passive', 8, 'Below 30% HP: Enraged for 5 s.'),
          ab('Taxi Home', 'ultimate', 'ultimate', 20, 'Once per fight: teleports to the far corner and heals 15 HP.'),
        ] },
        { playerId: 'p4', fighting: false, hidden: 3, known: [] },
      ],
    };
    return r;
  },
  results: () => {
    const r = tournament('done');
    r.phase = 'results';
    r.tournament.standings = [
      { playerId: 'p2', wins: 4, losses: 0, hpLeft: 212 }, { playerId: 'p0', wins: 3, losses: 1, hpLeft: 150 },
      { playerId: 'p3', wins: 2, losses: 2, hpLeft: 90 }, { playerId: 'p1', wins: 1, losses: 3, hpLeft: 31 },
      { playerId: 'p4', wins: 0, losses: 4, hpLeft: 0 },
    ];
    return r;
  },
};

// ---------------------------------------------------------------------------
// A scripted fight for /host?demo=fight, so the fight screen can be previewed without phones.
// (Real fights come from the server's simulation; this just replays a hand-made sequence.)

/** [startTick, fighter, pose, ticks, extras]. Positions are walked between in the script below. */
const SCRIPT = [
  [200, 'a', 'walk', 30], [200, 'b', 'walk', 20],
  [232, 'a', 'punch', 16, { hit: 'b', dmg: 5, at: 237 }],
  [262, 'b', 'kick', 25, { hit: 'a', dmg: 2, at: 270, block: true }], [256, 'a', 'block', 34],
  [300, 'a', 'jump', 40], [310, 'a', 'airKick', 16, { hit: 'b', dmg: 7, at: 318 }],
  [360, 'b', 'cast', 32, { fireball: true }],
  [376, 'a', 'jump', 40],
  [440, 'a', 'walk', 20], [462, 'a', 'lowKick', 27, { hit: 'b', dmg: 6, at: 469, trip: true }],
  [469, 'b', 'down', 55],
  [540, 'b', 'backKick', 34, { hit: 'a', dmg: 8, at: 552 }],
  [600, 'a', 'kick', 25, { hit: 'b', dmg: 8, at: 608 }],
  [640, 'a', 'punch', 16, { hit: 'b', dmg: 80, at: 645, ko: true }],
];
const LOOP_TICKS = 840;

function demoFrame(tick, matchIndex) {
  const t = tick % LOOP_TICKS;
  const st = {
    a: { x: 550, alt: 0, face: 1, pose: 'idle', poseTick: t, hp: 100, held: [] },
    b: { x: 1050, alt: 0, face: -1, pose: 'idle', poseTick: t, hp: 100, held: [] },
  };
  const fx = [];
  const projectiles = [];
  let ko = false;
  for (const [start, who, pose, len, ex = {}] of SCRIPT) {
    const me = st[who];
    const foe = st[who === 'a' ? 'b' : 'a'];
    if (t < start) continue;
    const k = Math.min(t, start + len) - start;
    if (pose === 'walk') me.x += me.face * 6 * k;
    if (pose === 'jump') me.x += me.face * 5 * k;
    if (t < start + len) {
      me.pose = pose === 'jump' && st[who].pose !== 'idle' && st[who].pose !== 'walk' ? me.pose : pose;
      me.poseTick = t - start;
      if (pose === 'jump') me.alt = Math.max(0, 24 * k - 0.6 * k * k);
      if (pose === 'block' || pose === 'walk') me.held = pose === 'block' ? ['block'] : [me.face === 1 ? 'right' : 'left'];
    }
    if (ex.hit && t >= ex.at) {
      const v = st[ex.hit];
      v.hp = Math.max(0, v.hp - ex.dmg);
      v.x += (ex.hit === 'a' ? -1 : 1) * Math.min(t - ex.at, 6) * (ex.block ? 4 : 7);
      if (t >= ex.at && t < ex.at + 2) fx.push({ kind: ex.block ? 'block' : ex.trip ? 'trip' : 'hit', x: (me.x + v.x) / 2, alt: ex.trip ? 20 : 110, damage: ex.dmg > 20 ? 12 : ex.dmg, move: pose, victim: ex.hit, tick: t });
      if (!ex.block && !ex.trip && t < ex.at + 18 && !ex.ko && v.pose !== 'down') { v.pose = 'hit'; v.poseTick = t - ex.at; }
      if (ex.ko) ko = true;
    }
    if (ex.fireball && t >= start + 12 && t < start + 12 + 60) {
      const x = me.x + me.face * 60 + me.face * 13 * (t - start - 12);
      if (Math.abs(x - foe.x) > 30) projectiles.push({ id: start, x, alt: 110, dir: me.face, owner: who });
    }
    void foe;
  }
  if (ko) {
    const since = t - 645;
    st.b.pose = 'ko'; st.b.poseTick = since;
    st.b.x += Math.min(since, 20) * 6;
    st.b.alt = Math.max(0, 10 * since - 0.6 * since * since);
    if (since > 12) { st.a.pose = 'win'; st.a.poseTick = since; }
  }
  if (st.b.x - st.a.x < 80 && st.b.pose !== 'ko') { const mid = (st.a.x + st.b.x) / 2; st.a.x = mid - 40; st.b.x = mid + 40; }
  const intro = t < 180;
  return {
    matchIndex, fightId: 1, tick, phase: intro ? 'intro' : ko ? 'ko' : 'fight',
    timeLeftMs: intro ? 90000 : Math.max(0, 90000 - (Math.min(t, 645) - 180) * (1000 / 60)),
    countdown: intro ? Math.ceil((180 - t) / 60) : t < 225 ? 0 : null,
    a: { ...st.a, ping: 23, delay: 92, via: 'direct' }, b: { ...st.b, ping: 148, delay: 0, via: 'tunnel' },
    projectiles, fx, winner: ko ? 'a' : null, inputDelayMs: 140, serverNow: Date.now(),
  };
}

/** Adds a small picker over the big screen and plays fake emoji reactions. */
export function runDemo(view, initial = 'lobby') {
  const bar = document.createElement('div');
  bar.id = 'demoBar';
  bar.innerHTML = Object.keys(DEMOS).map((k) => `<button data-demo="${k}">${k}</button>`).join('');
  document.body.appendChild(bar);
  let fightTimer = 0;
  const show = (k) => {
    clearInterval(fightTimer);
    view.render(DEMOS[k]());
    if (k === 'fight' || k === 'pause') {
      // 30 frames a second, two ticks per frame, like the server.
      let tick = 0;
      const idx = DEMOS.fight().tournament.currentIndex;
      fightTimer = setInterval(() => { tick += 2; view.frame(demoFrame(tick, idx)); if (k === 'pause' && tick > 300) clearInterval(fightTimer); }, 1000 / 30);
    }
    bar.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.demo === k));
  };
  bar.onclick = (e) => { const k = e.target.dataset?.demo; if (k) show(k); };
  show(initial);
  const emojis = ['🔥', '😂', '😱', '💀', '👏', '🍿'];
  setInterval(() => view.reaction(`p${Math.floor(Math.random() * 5)}`, emojis[Math.floor(Math.random() * emojis.length)]), 2600);
  return show;
}
