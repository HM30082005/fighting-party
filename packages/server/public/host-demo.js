// Made-up rooms for previewing the big screen without phones: open /host?demo
// QR code of the made-up join link below (made with the same qrcode package the server uses).
const DEMO_QR = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAzNSAzNSIgc2hhcGUtcmVuZGVyaW5nPSJjcmlzcEVkZ2VzIj48cGF0aCBmaWxsPSIjZmZmZmZmIiBkPSJNMCAwaDM1djM1SDB6Ii8+PHBhdGggc3Ryb2tlPSIjMDAwMDAwIiBkPSJNMSAxLjVoN20zIDBoMW0zIDBoMW0xIDBoMW0yIDBoMm0xIDBoMm0yIDBoN00xIDIuNWgxbTUgMGgxbTIgMGgxbTEgMGgxbTMgMGgxbTEgMGgybTEgMGgxbTEgMGgxbTMgMGgxbTUgMGgxTTEgMy41aDFtMSAwaDNtMSAwaDFtMSAwaDRtMiAwaDFtMyAwaDFtMSAwaDNtMyAwaDFtMSAwaDNtMSAwaDFNMSA0LjVoMW0xIDBoM20xIDBoMW0xIDBoM20xIDBoMW0yIDBoMW0zIDBoMm0zIDBoMW0xIDBoMW0xIDBoM20xIDBoMU0xIDUuNWgxbTEgMGgzbTEgMGgxbTEgMGgxbTEgMGg3bTEgMGgxbTEgMGg1bTEgMGgxbTEgMGgzbTEgMGgxTTEgNi41aDFtNSAwaDFtMSAwaDNtNyAwaDFtMiAwaDJtMyAwaDFtNSAwaDFNMSA3LjVoN20xIDBoMW0xIDBoMW0xIDBoMW0xIDBoMW0xIDBoMW0xIDBoMW0xIDBoMW0xIDBoMW0xIDBoMW0xIDBoN005IDguNWgxbTMgMGgxbTEgMGgxbTEgMGgxbTEgMGgybTEgMGgxTTEgOS41aDFtMSAwaDVtMiAwaDNtMSAwaDJtMSAwaDJtNSAwaDJtMSAwaDVNMSAxMC41aDJtMSAwaDNtMyAwaDJtMSAwaDJtMiAwaDRtMyAwaDFtMiAwaDJtMSAwaDRNNiAxMS41aDVtMSAwaDVtMSAwaDJtMSAwaDFtMSAwaDFtNSAwaDFtMSAwaDJNMyAxMi41aDFtMSAwaDJtMSAwaDFtMSAwaDJtMSAwaDJtMSAwaDJtNCAwaDRtMSAwaDFtMSAwaDVNMSAxMy41aDNtMSAwaDdtMyAwaDNtNSAwaDFtMSAwaDJtMiAwaDJtMSAwaDJNMyAxNC41aDJtMyAwaDJtMiAwaDNtMSAwaDFtNCAwaDFtMSAwaDJtMiAwaDFtMiAwaDRNMSAxNS41aDFtMiAwaDFtMiAwaDNtNCAwaDRtMSAwaDFtMSAwaDNtMiAwaDJtMiAwaDNNMyAxNi41aDNtMyAwaDFtMSAwaDZtNCAwaDRtMSAwaDNtMSAwaDJNMyAxNy41aDFtMiAwaDVtMSAwaDFtMyAwaDNtMSAwaDFtMiAwaDJtMSAwaDFtMSAwaDJtMyAwaDFNNiAxOC41aDFtNyAwaDFtMiAwaDFtMiAwaDNtMSAwaDFtMSAwaDNtMSAwaDJtMSAwaDFNMSAxOS41aDJtMiAwaDFtMSAwaDFtMyAwaDRtMSAwaDFtOCAwaDJtMSAwaDJtMSAwaDJNMyAyMC41aDFtMSAwaDFtMiAwaDVtMSAwaDFtMiAwaDFtMSAwaDRtMSAwaDFtMSAwaDFtMSAwaDRNNCAyMS41aDJtMSAwaDJtMiAwaDFtMiAwaDFtNCAwaDNtMSAwaDNtMiAwaDNtMSAwaDJNMSAyMi41aDNtNCAwaDEwbTEgMGgybTEgMGgxbTEgMGgxbTIgMGgxbTIgMGgybTEgMGgxTTEgMjMuNWgxbTIgMGgybTEgMGgxbTIgMGgxbTEgMGgybTEgMGgxbTIgMGgybTEgMGgybTUgMGgxbTIgMGgyTTEgMjQuNWgxbTIgMGgybTIgMGgxbTEgMGg0bTEgMGgxbTEgMGgxbTEgMGgxbTEgMGg3bTEgMGg1TTEgMjUuNWgxbTEgMGgzbTEgMGgybTEgMGgybTEgMGgybTMgMGgxbTEgMGgxbTIgMGgxbTEgMGg1bTIgMGgxTTkgMjYuNWgxbTEgMGgxbTIgMGgybTIgMGgxbTEgMGgybTEgMGgxbTEgMGgxbTMgMGgxbTEgMGgxbTEgMGgxTTEgMjcuNWg3bTQgMGgybTIgMGgzbTIgMGgxbTEgMGgzbTEgMGgxbTEgMGgxbTEgMGgyTTEgMjguNWgxbTUgMGgxbTEgMGgxbTIgMGgxbTEgMGgxbTEgMGgxbTEgMGgybTEgMGg1bTMgMGg1TTEgMjkuNWgxbTEgMGgzbTEgMGgxbTEgMGgxbTEgMGgxbTEgMGgxbTEgMGgxbTEgMGgxbTUgMGgxbTEgMGg2TTEgMzAuNWgxbTEgMGgzbTEgMGgxbTEgMGg4bTIgMGg0bTEgMGgzbTIgMGg1TTEgMzEuNWgxbTEgMGgzbTEgMGgxbTEgMGg0bTEgMGg0bTMgMGgxbTIgMGg1TTEgMzIuNWgxbTUgMGgxbTIgMGgybTIgMGgzbTIgMGg0bTMgMGgybTEgMGgzTTEgMzMuNWg3bTEgMGgybTMgMGgxbTEgMGgzbTEgMGgxbTIgMGgzbTEgMGgybTMgMGgxIi8+PC9zdmc+Cg==';
const COLORS = ['#e74c3c', '#3498db', '#2ecc71', '#f1c40f', '#9b59b6', '#e67e22', '#1abc9c', '#ff6fb5'];
const NAMES = ['Misha', 'Dasha', 'Big Tom', 'Kolya', 'Lena', 'Sasha', 'Vova', 'Nastya'];

function players(n, doneCount = 0) {
  return NAMES.slice(0, n).map((name, i) => ({
    id: `p${i}`, name, color: COLORS[i], connected: i !== 4, isVip: i === 0, done: i < doneCount,
  }));
}

function room(phase, extra = {}) {
  return {
    code: 'BRKT', phase, serverNow: Date.now(), deadline: null, hostConnected: true,
    joinUrl: 'https://sunset-arena-party.trycloudflare.com/?room=BRKT', qrSrc: DEMO_QR, tournament: null, ...extra,
  };
}

function tournament(status) {
  const ps = players(5);
  const pairs = [[0, 1], [2, 3], [4, 0], [1, 2], [3, 4], [0, 2], [1, 3], [2, 4], [3, 0], [4, 1]];
  const current = 3;
  const matches = pairs.map(([a, b], index) => {
    const done = index < current;
    const m = { index, a: `p${a}`, b: `p${b}`, status: done ? 'done' : 'waiting', readyIds: [], winnerId: null, hpLeft: null, hp: null, held: null };
    if (done) { m.winnerId = index % 2 ? m.b : m.a; m.hpLeft = index % 2 ? { a: 0, b: 38 } : { a: 61, b: 0 }; }
    return m;
  });
  const m = matches[current];
  if (status === 'waiting') m.readyIds = ['p1'];
  if (status === 'fighting') { m.status = 'fighting'; m.hp = { a: 64, b: 18 }; m.held = { a: ['right', 'punch'], b: ['block'] }; }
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
  survey: () => room('survey', { players: players(5, 3), deadline: Date.now() + 8000 }),
  draft: () => room('draft', { players: players(5, 4), deadline: Date.now() + 33000 }),
  'fight-ready': () => tournament('waiting'),
  fight: () => tournament('fighting'),
  'fight-over': () => tournament('done'),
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

/** Adds a small picker over the big screen and plays fake emoji reactions. */
export function runDemo(view, initial = 'lobby') {
  const bar = document.createElement('div');
  bar.id = 'demoBar';
  bar.innerHTML = Object.keys(DEMOS).map((k) => `<button data-demo="${k}">${k}</button>`).join('');
  document.body.appendChild(bar);
  const show = (k) => {
    view.render(DEMOS[k]());
    bar.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.demo === k));
  };
  bar.onclick = (e) => { const k = e.target.dataset?.demo; if (k) show(k); };
  show(initial);
  const emojis = ['🔥', '😂', '😱', '💀', '👏', '🍿'];
  setInterval(() => view.reaction(`p${Math.floor(Math.random() * 5)}`, emojis[Math.floor(Math.random() * emojis.length)]), 2600);
  return show;
}
