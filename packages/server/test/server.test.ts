import type { ClientToServerEvents, FightFrame, PrivateState, RoomState, ServerToClientEvents } from '@fp/shared';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AIService } from '../src/ai/AIService.ts';
import { createGameServer, type GameServer } from '../src/app.ts';
import { parseTunnelUrl } from '../src/tunnel.ts';
import { fixedKit } from '../src/abilities/library.ts';
import { fireballFor } from '../src/fight/abilities.ts';

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;

let server: GameServer;
const clients: Client[] = [];

beforeAll(async () => {
  server = await createGameServer({
    port: 0,
    host: '127.0.0.1',
    timings: { createMs: 3000, createRevealMs: 0, surveyPerQuestionMs: 1000, draftMs: 3000, matchReadyMs: 400, fightMs: 50, fightIntroMs: 0, betweenMatchesMs: 50 },
    // made-up AI answers: tests never call a real model
    ai: new AIService({ dataDir: null, settings: { primary: 'fake', fallbacks: [] } }),
  });
});
afterAll(async () => {
  clients.forEach((c) => c.disconnect());
  await server.close();
});

function client(): Promise<Client> {
  const c: Client = connect(server.localUrl, { transports: ['websocket'], forceNew: true, reconnection: false });
  clients.push(c);
  return new Promise((r) => c.on('connect', () => r(c)));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function call(c: Client, event: string, ...args: unknown[]): Promise<any> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (c.timeout(3000) as any).emitWithAck(event, ...args);
}

/** Track the latest state each client has seen. */
function watch(c: Client) {
  const s = { pub: null as RoomState | null, priv: null as PrivateState | null };
  c.on('room:state', (x) => (s.pub = x));
  c.on('player:private', (x) => (s.priv = x));
  return s;
}

async function until<T>(fn: () => T | null | undefined | false, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('Timed out waiting: ' + fn.toString());
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('game server', () => {
  it('parses the quick tunnel address from cloudflared output', () => {
    const line = '2026-11-25T18:00:00Z INF |  https://funny-cat-words-here.trycloudflare.com  |';
    expect(parseTunnelUrl(line)).toBe('https://funny-cat-words-here.trycloudflare.com');
    expect(parseTunnelUrl('nothing here')).toBeNull();
  });

  it('serves the pages and a QR code for the room', async () => {
    const host = await client();
    const { roomCode } = await call(host, 'host:create');
    expect((await fetch(`${server.localUrl}/`)).status).toBe(200);
    expect((await fetch(`${server.localUrl}/host`)).status).toBe(200);
    const qr = await fetch(`${server.localUrl}/api/rooms/${roomCode}/qr.svg`);
    expect(qr.headers.get('content-type')).toContain('image/svg+xml');
    expect((await fetch(`${server.localUrl}/api/rooms/ZZZZ/qr.svg`)).status).toBe(404);
    // stage 3 look: shared theme files and the bundled pixel fonts (only their CSS and font files)
    for (const path of ['/theme/theme.css', '/theme/arena.js', '/theme/sprites.js', '/host-view.js', '/host.css',
      '/fonts/press-start-2p/index.css', '/fonts/vt323/files/vt323-latin-400-normal.woff2',
      '/fonts/press-start-2p/files/press-start-2p-cyrillic-400-normal.woff2']) {
      expect((await fetch(`${server.localUrl}${path}`)).status, path).toBe(200);
    }
    expect((await fetch(`${server.localUrl}/fonts/vt323/package.json`)).status).toBe(404);
    server.setPublicUrl('https://example.trycloudflare.com');
    const s = watch(host);
    await until(() => s.pub?.joinUrl === `https://example.trycloudflare.com/?room=${roomCode}`);
    await call(host, 'host:close');
  });

  it('plays a full 4-player game with stub rounds, including a reconnect mid-game', async () => {
    const host = await client();
    const hs = watch(host);
    const { roomCode, hostToken } = await call(host, 'host:create');
    expect(roomCode).toMatch(/^[A-Z]{4}$/);

    // Bad joins are refused with a readable error.
    const stranger = await client();
    expect(await call(stranger, 'player:join', { roomCode: 'QQQQ', name: 'X' })).toMatchObject({ ok: false });
    expect(await call(stranger, 'player:join', { roomCode, name: '' })).toMatchObject({ ok: false });
    expect(await call(stranger, 'host:start')).toMatchObject({ ok: false, error: /Only the host/ });

    const names = ['Ana', 'Ben', 'Cleo', 'Dev'];
    const players: { c: Client; s: ReturnType<typeof watch>; token: string; id: string }[] = [];
    for (const name of names) {
      const c = await client();
      const s = watch(c);
      const res = await call(c, 'player:join', { roomCode: roomCode.toLowerCase(), name });
      expect(res.ok).toBe(true);
      players.push({ c, s, token: res.sessionToken, id: res.playerId });
    }
    expect(await call(stranger, 'player:join', { roomCode, name: 'ana' })).toMatchObject({ ok: false });
    await until(() => hs.pub?.players.length === 4);
    expect(hs.pub!.players[0]!.isVip).toBe(true);

    // Only the VIP can start from a phone.
    expect((await call(players[1]!.c, 'player:start')).ok).toBe(false);
    expect((await call(players[0]!.c, 'player:start')).ok).toBe(true);
    await until(() => hs.pub?.phase === 'create');

    // Round 1: Ana sends a photo (about 1.2 MB of text, like a big phone photo), the rest go random.
    const photo = 'data:image/jpeg;base64,' + Buffer.alloc(900_000, 7).toString('base64');
    expect((await call(players[0]!.c, 'player:submit', { phase: 'create', data: { kind: 'photo', image: photo } })).ok).toBe(true);
    await until(() => players[0]!.s.priv?.create?.status === 'ready');
    expect(players[0]!.s.priv!.create).toMatchObject({ submitted: true, subject: 'a person in a red T-shirt' });
    for (const p of players.slice(1)) expect((await call(p.c, 'player:submit', { phase: 'create', data: { kind: 'stub' } })).ok).toBe(true);
    await until(() => hs.pub?.phase === 'survey');
    expect(hs.pub!.players.every((p) => p.look)).toBe(true);
    expect(hs.pub!.players[0]!.look!.chest).toHaveLength(8);

    // Round 2: Dev's phone "locks" and comes back with the saved token.
    await until(() => players.every((p) => p.s.priv?.survey));
    const dev = players[3]!;
    dev.c.disconnect();
    await until(() => hs.pub?.players.find((p) => p.id === dev.id)?.connected === false);
    const devAgain = await client();
    const devState = watch(devAgain);
    const resumed = await call(devAgain, 'player:resume', { roomCode, sessionToken: dev.token });
    expect(resumed).toMatchObject({ ok: true, playerId: dev.id });
    players[3] = { ...dev, c: devAgain, s: devState };
    await until(() => devState.priv?.survey);
    await until(() => hs.pub?.players.find((p) => p.id === dev.id)?.connected);
    // A made-up token does not get in.
    expect((await call(stranger, 'player:resume', { roomCode, sessionToken: 'x'.repeat(24) })).ok).toBe(false);

    for (const p of players) {
      const sv = p.s.priv!.survey!;
      expect(sv.targetId).not.toBe(p.id);
      for (let i = 0; i < sv.questions.length; i++) {
        expect((await call(p.c, 'player:submit', { phase: 'survey', data: { questionIndex: i, answer: `story ${i}` } })).ok).toBe(true);
      }
    }
    await until(() => hs.pub?.phase === 'draft');

    // Round 3
    await until(() => players.every((p) => p.s.priv?.draft?.status === 'ready'));
    for (const p of players) {
      expect(p.s.priv!.draft!.cards).toHaveLength(5);
      expect((await call(p.c, 'player:submit', { phase: 'draft', data: { picks: [0, 2, 4] } })).ok).toBe(true);
    }
    await until(() => hs.pub?.phase === 'tournament');
    expect(hs.pub!.tournament!.matches).toHaveLength(6);

    // Round 4: fighters press ready in some matches, others time out.
    while (hs.pub?.phase === 'tournament') {
      for (const p of players) {
        if (p.s.priv?.match && !p.s.priv.match.ready && hs.pub?.tournament?.matches[p.s.priv.match.index]?.status === 'waiting') {
          await call(p.c, 'player:submit', { phase: 'tournament', data: { ready: true } });
        }
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    await until(() => hs.pub?.phase === 'results');
    const standings = hs.pub!.tournament!.standings;
    expect(standings.reduce((n, s) => n + s.wins, 0)).toBe(6);

    // The finished game is saved to SQLite.
    const games = server.storage.recentGames();
    expect(games[0]!.roomCode).toBe(roomCode);
    expect(games[0]!.players).toHaveLength(4);

    // Host refresh: resume with the host token, then play again with the same friends.
    host.disconnect();
    const host2 = await client();
    const hs2 = watch(host2);
    expect((await call(host2, 'host:resume', { roomCode, hostToken })).ok).toBe(true);
    expect((await call(host2, 'host:restart')).ok).toBe(true);
    await until(() => hs2.pub?.phase === 'lobby' && hs2.pub.players.length === 4);
  }, 20_000);

  it('phones drive a fight: inputs, hits with vibration events, block, abilities and reactions', { timeout: 15_000 }, async () => {
    const fightServer = await createGameServer({
      port: 0, host: '127.0.0.1', pingEveryMs: 100,
      timings: { fightMs: 60_000, matchReadyMs: 60_000, fightIntroMs: 0 },
      dealKit: () => fixedKit([4, 6, 8, 10, 12].map(fireballFor)),
    });
    const mk = (): Promise<Client> => {
      const c: Client = connect(fightServer.localUrl, { transports: ['websocket'], forceNew: true, reconnection: false });
      clients.push(c);
      return new Promise((r) => c.on('connect', () => r(c)));
    };
    try {
      const host = await mk();
      const hs = watch(host);
      const reactions: { playerId: string; emoji: string }[] = [];
      host.on('room:reaction', (r) => reactions.push(r));
      const { roomCode } = await call(host, 'host:create');
      const a = await mk();
      const b = await mk();
      const as = watch(a);
      const bs = watch(b);
      const ja = await call(a, 'player:join', { roomCode, name: 'Ana', color: '#3498db' });
      await call(b, 'player:join', { roomCode, name: 'Ben' });
      await until(() => hs.pub?.players.find((p) => p.id === ja.playerId)?.color === '#3498db');

      // The join screen can ask which colours are taken.
      const info = (await (await fetch(`${fightServer.localUrl}/api/rooms/${roomCode}`)).json()) as { taken: string[] };
      expect(info.taken).toContain('#3498db');
      expect((await fetch(`${fightServer.localUrl}/`)).status).toBe(200);
      expect((await fetch(`${fightServer.localUrl}/c/app.js`)).status).toBe(200);

      // Skip to the tournament (defaults fill in the rounds).
      expect((await call(host, 'host:start')).ok).toBe(true);
      for (let i = 0; i < 3; i++) await call(host, 'host:skip');
      await until(() => hs.pub?.phase === 'tournament');
      await until(() => as.priv?.kit?.length === 3);
      expect(as.priv!.kit!.every((k) => k.description === null)).toBe(true);

      // Reactions reach the big screen; junk emoji are refused.
      expect((await call(a, 'player:react', { emoji: '🔥' })).ok).toBe(true);
      expect((await call(a, 'player:react', { emoji: 'lol' })).ok).toBe(false);
      await until(() => reactions.length === 1);

      // Inputs before the fight starts are ignored.
      a.emit('player:input', { button: 'punch', down: true });
      a.emit('player:input', { button: 'punch', down: false });

      // The big screen gets live frames; Ben's phone answers the lag pings.
      const frames: FightFrame[] = [];
      host.on('fight:frame', (f) => frames.push(f));
      b.on('net:ping', (ack) => ack());

      await call(a, 'player:submit', { phase: 'tournament', data: { ready: true } });
      await call(b, 'player:submit', { phase: 'tournament', data: { ready: true } });
      await until(() => as.priv?.fight && bs.priv?.fight);
      expect(bs.priv!.fight!.hp).toBe(100);
      const anaKey = hs.pub!.tournament!.matches[0]!.a === ja.playerId ? 'a' : 'b';
      const benKey = anaKey === 'a' ? 'b' : 'a';
      const last = () => frames.at(-1)!;
      await until(() => frames.length > 3);
      expect(last().phase).toBe('fight');

      const hits: { damage: number; blocked: boolean; hp: number; move: string }[] = [];
      b.on('fight:hit', (h) => hits.push(h));

      // Ana walks up to Ben (inputs carry a timestamp on the server clock).
      const toward = anaKey === 'a' ? 'right' : 'left';
      a.emit('player:input', { button: toward, down: true, t: Date.now() });
      await until(() => Math.abs(last().a.x - last().b.x) < 130);
      a.emit('player:input', { button: toward, down: false, t: Date.now() });
      expect(last()[anaKey].held).toContain(toward);

      // Ana punches: Ben's phone gets a hit event.
      a.emit('player:input', { button: 'punch', down: true });
      a.emit('player:input', { button: 'punch', down: false });
      await until(() => hits.length === 1);
      expect(hits[0]).toMatchObject({ move: 'punch', damage: 5, blocked: false, hp: 95 });
      await until(() => frames.some((f) => f.fx.some((x) => x.kind === 'hit' && x.victim === benKey)));

      // Ben holds block: the big screen sees it, and the kick does 80% less.
      b.emit('player:input', { button: 'block', down: true });
      await until(() => last()[benKey].held.includes('block') && last()[benKey].pose === 'block');
      a.emit('player:input', { button: 'kick', down: true });
      await until(() => hits.length === 2);
      expect(hits[1]).toMatchObject({ move: 'kick', blocked: true, damage: 2 });

      // Unknown buttons are dropped silently.
      a.emit('player:input', { button: 'nuke' as never, down: true });

      // Ability (once Ana's kick has finished): hits, goes on cooldown, and its full text is revealed.
      await until(() => last()[anaKey].pose === 'idle');
      a.emit('player:input', { button: 'ab1', down: true });
      await until(() => hits.length === 3);
      expect(hits[2]!.move).toBe('Fireball');
      await until(() => (as.priv?.fight?.readyAt[1] ?? 0) > Date.now());
      await until(() => as.priv?.kit?.[1]?.description);
      a.emit('player:input', { button: 'ab1', down: false });
      a.emit('player:input', { button: 'ab1', down: true }); // still cooling down
      await new Promise((r) => setTimeout(r, 300));
      expect(hits).toHaveLength(3);

      // Ben's phone answered pings, so his lag is known; Ana's (no answer) isn't.
      await until(() => last()[benKey].ping !== null);
      expect(last()[anaKey].ping).toBeNull();
      expect(bs.priv!.fight!.pingMs).not.toBeNull();

      // A spectator page follows the room by code and gets the same live frames.
      const viewer = await mk();
      const vs = watch(viewer);
      const vFrames: FightFrame[] = [];
      viewer.on('fight:frame', (f) => vFrames.push(f));
      expect((await call(viewer, 'viewer:watch', { roomCode: 'ZZZZ' })).ok).toBe(false);
      expect((await call(viewer, 'viewer:watch', { roomCode })).ok).toBe(true);
      await until(() => vs.pub?.phase === 'tournament' && vFrames.length > 2);
      expect((await call(viewer, 'player:submit', { phase: 'tournament', data: { ready: true } })).ok).toBe(false);
      expect((await fetch(`${fightServer.localUrl}/watch?room=${roomCode}`)).status).toBe(200);

      // Ben's phone drops: everything he held is released.
      b.disconnect();
      await until(() => last()[benKey].held.length === 0);
    } finally {
      await fightServer.close();
    }
  });

  it('stage 10: a bot from "I need more friends...", a whole game, then the fighter is saved and loaded', { timeout: 20_000 }, async () => {
    const host = await client();
    const hs = watch(host);
    const { roomCode } = await call(host, 'host:create');
    const c = await client();
    const s = watch(c);
    const me = await call(c, 'player:join', { roomCode, name: 'Misha' });
    expect(await call(c, 'host:addBot', { level: 'hard' })).toMatchObject({ ok: false, error: /Only the host/ });
    expect(await call(host, 'host:addBot', { level: 'nightmare' })).toMatchObject({ ok: false });
    const bot = await call(host, 'host:addBot', { level: 'hard' });
    expect(bot.ok).toBe(true);
    await until(() => hs.pub?.players.length === 2);
    expect(hs.pub!.players[1]).toMatchObject({ bot: 'hard', connected: true, isVip: false });
    expect(hs.pub!.players[0]!.isVip).toBe(true);

    expect((await call(host, 'host:start')).ok).toBe(true);
    // The bot's fighter is invented by the (fake) AI; the person goes random.
    await until(() => hs.pub?.players[1]?.look);
    expect((await call(c, 'player:submit', { phase: 'create', data: { kind: 'random' } })).ok).toBe(true);
    // One person and a bot: no survey, straight to the draft with abilities made from the character.
    await until(() => s.priv?.phase === 'draft' && s.priv.draft?.status === 'ready', 8000);
    expect((await call(c, 'player:submit', { phase: 'draft', data: { picks: [0, 1, 2] } })).ok).toBe(true);
    await until(() => hs.pub?.phase === 'tournament');
    await until(() => s.priv?.match);
    expect((await call(c, 'player:submit', { phase: 'tournament', data: { ready: true } })).ok).toBe(true);
    await until(() => hs.pub?.phase === 'results', 8000);
    expect(hs.pub!.tournament!.abilityStats).toHaveLength(6);
    await until(() => s.priv?.save?.canSave);

    const saved = await call(c, 'player:saveFighter');
    expect(saved.ok).toBe(true);
    expect(saved.file).toMatchObject({ format: 'party-fighter', version: 1, name: 'Misha', picks: [0, 1, 2] });
    expect(server.storage.listPresets()).toHaveLength(1);
    expect(server.storage.abilityStats().length).toBeGreaterThan(0);

    // Next game: it's in the list and loads with its abilities.
    expect((await call(host, 'host:restart')).ok).toBe(true);
    expect((await call(c, 'player:start')).ok).toBe(true);
    await until(() => s.priv?.phase === 'create');
    const list = await call(c, 'player:presets');
    expect(list.presets).toHaveLength(1);
    expect(list.presets[0]).toMatchObject({ name: 'Misha', taken: false });
    expect(list.presets[0].abilities).toEqual(saved.file.abilities.map((a: { ability: { name: string } }) => a.ability.name));
    expect((await call(c, 'player:submit', { phase: 'create', data: { kind: 'preset', id: saved.presetId } })).ok).toBe(true);
    await until(() => s.priv?.phase === 'draft' && s.priv.draft?.status === 'ready', 8000);
    expect(s.priv!.draft!.suggested).toEqual([0, 1, 2]);
    expect(s.priv!.draft!.cards.map((x) => x.name)).toEqual(list.presets[0].abilities);
    expect(me.playerId).toBeTruthy();
    await call(host, 'host:close');
  });

  it('opening the same player on a second device replaces the first', async () => {
    const host = await client();
    const { roomCode } = await call(host, 'host:create');
    const a = await client();
    const { sessionToken } = await call(a, 'player:join', { roomCode, name: 'Solo' });
    let replaced = false;
    a.on('session:replaced', () => (replaced = true));
    const b = await client();
    expect((await call(b, 'player:resume', { roomCode, sessionToken })).ok).toBe(true);
    await until(() => replaced);
  });
});

describe('tunnel output', () => {
  it('ignores the api host that appears in cloudflared error messages', () => {
    expect(parseTunnelUrl('failed to request quick Tunnel: Post "https://api.trycloudflare.com/tunnel"')).toBeNull();
  });
});

it('plays a Russian room from lobby to results and keeps other rooms in English', { timeout: 12_000 }, async () => {
  const host = await client();
  const hs = watch(host);
  const room = await call(host, 'host:create');
  const englishHost = await client();
  const englishRoom = await call(englishHost, 'host:create');
  await until(() => hs.pub?.language === 'en');
  expect(await call(host, 'host:settings', { language: 'uk' })).toMatchObject({ ok: false });
  expect(await call(host, 'host:settings', { language: 'ru' })).toMatchObject({ ok: true });
  await until(() => hs.pub?.language === 'ru');
  const info = async (code: string) => (await fetch(`${server.localUrl}/api/rooms/${code}`)).json();
  expect(await info(room.roomCode)).toMatchObject({ language: 'ru' });
  expect(await info(englishRoom.roomCode)).toMatchObject({ language: 'en' });

  const watcher = await client();
  const ws = watch(watcher);
  expect(await call(watcher, 'viewer:watch', { roomCode: room.roomCode })).toMatchObject({ ok: true });
  await until(() => ws.pub?.language === 'ru');
  const players = [];
  for (const name of ['Маша', 'Кирилл']) {
    const c = await client();
    const s = watch(c);
    expect(await call(c, 'player:join', { roomCode: room.roomCode, name })).toMatchObject({ ok: true });
    players.push({ c, s });
  }
  expect(await call(host, 'host:start')).toMatchObject({ ok: true });
  expect(await call(host, 'host:settings', { language: 'en' })).toMatchObject({ ok: false });
  for (const { c } of players) {
    expect(await call(c, 'player:submit', { phase: 'create', data: { kind: 'random' } })).toMatchObject({ ok: true });
  }
  const russian = /[а-яё]/i;
  for (const { c, s } of players) {
    const survey = await until(() => s.priv?.survey);
    expect(survey.questions.every((question) => russian.test(question))).toBe(true);
    expect(await call(c, 'player:submit', { phase: 'survey', data: { questionIndex: 0, answer: '', madeUp: true } })).toMatchObject({ ok: true });
    const invented = await until(() => s.priv?.survey?.answers[0]);
    expect(invented).toMatch(russian);
    for (let i = 1; i < survey.questions.length; i++) {
      expect(await call(c, 'player:submit', { phase: 'survey', data: { questionIndex: i, answer: 'В Dota обещал одну катку, а потом до утра читал рэп в голосовом чате.' } })).toMatchObject({ ok: true });
    }
  }
  for (const { c, s } of players) {
    const draft = await until(() => s.priv?.draft?.status === 'ready' && s.priv.draft);
    expect(draft.cards).toHaveLength(5);
    for (const card of draft.cards) {
      expect(card.name).toMatch(russian);
      expect(card.hint).toMatch(russian);
      expect(card.description).toBe('');
    }
    expect(await call(c, 'player:submit', { phase: 'draft', data: { picks: [0, 1, 2] } })).toMatchObject({ ok: true });
  }
  await until(() => hs.pub?.phase === 'results');
  expect(ws.pub?.language).toBe('ru');
  expect(await call(host, 'host:restart')).toMatchObject({ ok: true });
  await until(() => hs.pub?.phase === 'lobby');
  expect(hs.pub?.language).toBe('ru');
  await call(host, 'host:close');
  await call(englishHost, 'host:close');
});
