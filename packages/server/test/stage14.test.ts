import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ClientToServerEvents, PlayerJoined, PrivateState, RoomState, ServerToClientEvents } from '@fp/shared';
import { io as connect, type Socket } from 'socket.io-client';
import { expect, it } from 'vitest';
import { AIService } from '../src/ai/AIService.ts';
import { createGameServer, type GameServer } from '../src/app.ts';

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;

it('recovers accepted survey answers, draft picks and completed matches across restarts', { timeout: 20_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'party-fighter-recovery-'));
  const dbPath = join(dir, 'party.db');
  let server: GameServer | undefined;
  const clients: Client[] = [];
  const start = () => createGameServer({
    dbPath, host: '127.0.0.1', port: 0,
    timings: { createRevealMs: 0, matchReadyMs: 60_000, fightMs: 60_000, betweenMatchesMs: 60_000 },
    ai: new AIService({ dataDir: null, settings: { primary: 'fake', fallbacks: [] } }),
  });
  const restart = async () => {
    clients.splice(0).forEach((c) => c.disconnect());
    await server?.close();
    server = await start();
  };
  async function client() {
    const socket: Client = connect(server!.localUrl, { transports: ['websocket'], forceNew: true, reconnection: false });
    clients.push(socket);
    const state = { room: null as RoomState | null, priv: null as PrivateState | null };
    socket.on('room:state', (value) => { state.room = value; });
    socket.on('player:private', (value) => { state.priv = value; });
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', reject);
    });
    return { socket, state };
  }
  const send = async (c: Awaited<ReturnType<typeof client>>, event: string, ...args: unknown[]) => {
    // Socket.IO's generic signature can't express event-dependent arguments on this test helper.
    const ack = await (c.socket.timeout(3000) as any).emitWithAck(event, ...args);
    expect(ack, event).toMatchObject({ ok: true });
    return ack;
  };
  async function until<T>(read: () => T): Promise<NonNullable<T>> {
    const end = Date.now() + 4000;
    while (Date.now() < end) {
      const state = read();
      if (state) return state;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('Timed out: ' + read);
  }

  try {
    await restart();
    let host = await client();
    const { roomCode, hostToken } = await send(host, 'host:create');
    await send(host, 'host:settings', { language: 'ru', pause: true });
    let players = await Promise.all(['Маша', 'Кирилл', 'Лена'].map(() => client()));
    const identities: PlayerJoined[] = [];
    for (const [i, name] of ['Маша', 'Кирилл', 'Лена'].entries()) {
      identities.push(await send(players[i]!, 'player:join', { roomCode, name }));
    }
    const resumePlayers = () => Promise.all(identities.map(async ({ sessionToken, playerId }) => {
      const player = await client();
      expect(await send(player, 'player:resume', { roomCode, sessionToken })).toMatchObject({ playerId });
      return player;
    }));
    const resumeHost = async () => {
      const c = await client();
      expect(await send(c, 'host:resume', { roomCode, hostToken })).toMatchObject({ recovered: true });
      return c;
    };

    await send(host, 'host:start');
    for (const p of players) await send(p, 'player:submit', { phase: 'create', data: { kind: 'random' } });
    const firstSurvey = await until(() => players[0]!.state.priv?.survey);
    await send(players[0]!, 'player:submit', { phase: 'survey', data: { questionIndex: 0, answer: 'Запомненный ответ' } });

    await restart();
    players = await resumePlayers(); // phones can reconnect before the host
    const restoredSurvey = await until(() => players[0]!.state.priv?.survey);
    expect(restoredSurvey).toMatchObject({ questions: firstSurvey.questions, answers: ['Запомненный ответ', null, null, null] });
    expect(players[0]!.state.room).toMatchObject({ phase: 'survey', deadline: null, language: 'ru', pauseEnabled: true });
    host = await resumeHost();
    await send(host, 'host:skip');
    const draft = await until(() => {
      const round = players[0]!.state.priv?.draft;
      return round?.status === 'ready' ? round : null;
    });
    const selected = [1, 2, 4];
    await send(players[0]!, 'player:submit', { phase: 'draft', data: { picks: selected } });

    await restart();
    host = await resumeHost();
    players = await resumePlayers();
    const restoredDraft = await until(() => players[0]!.state.priv?.draft);
    expect(restoredDraft.picks).toEqual(selected);
    expect(restoredDraft.cards.map((card) => card.name)).toEqual(draft.cards.map((card) => card.name));

    await send(host, 'host:skip'); // finish drafting
    await send(host, 'host:skip'); // start fight 1
    await send(host, 'host:skip'); // finish fight 1
    const firstMatch = await until(() => {
      const match = host.state.room?.tournament?.matches[0];
      return match?.status === 'done' ? match : null;
    });
    await send(host, 'host:skip'); // show fight 2
    await send(host, 'host:skip'); // start fight 2
    await until(() => host.state.room?.tournament?.matches[1]?.status === 'fighting');

    await restart();
    host = await resumeHost();
    await until(() => host.state.room?.tournament?.currentIndex === 1);
    expect(host.state.room?.tournament?.matches[0]).toEqual(firstMatch);
    expect(host.state.room?.tournament?.matches[1]).toMatchObject({ status: 'waiting', readyIds: [], winnerId: null, hp: null });
    for (let i = 0; i < 6; i++) await send(host, 'host:skip');
    await until(() => host.state.room?.phase === 'results');
    expect(server!.storage.recentGames()).toHaveLength(1);

    await restart();
    host = await resumeHost();
    await until(() => host.state.room?.phase === 'results');
    expect(server!.storage.recentGames()).toHaveLength(1);
    await send(host, 'host:close');
    await restart();
    expect(server!.manager.get(roomCode)).toBeUndefined();
  } finally {
    clients.forEach((c) => c.disconnect());
    await server?.close();
    await rm(dir, { recursive: true, force: true });
  }
});
