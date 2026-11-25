import type { ClientToServerEvents, PrivateState, RoomState, ServerToClientEvents } from '@fp/shared';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGameServer, type GameServer } from '../src/app.ts';
import { parseTunnelUrl } from '../src/tunnel.ts';

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;

let server: GameServer;
const clients: Client[] = [];

beforeAll(async () => {
  server = await createGameServer({
    port: 0,
    host: '127.0.0.1',
    timings: { createMs: 3000, surveyPerQuestionMs: 1000, draftMs: 3000, matchReadyMs: 400, fightMs: 50, betweenMatchesMs: 50 },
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

    // Round 1
    for (const p of players) expect((await call(p.c, 'player:submit', { phase: 'create', data: { kind: 'stub' } })).ok).toBe(true);
    await until(() => hs.pub?.phase === 'survey');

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
    await until(() => players.every((p) => p.s.priv?.draft));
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
