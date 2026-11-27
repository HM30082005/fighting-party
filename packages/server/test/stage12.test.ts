/**
 * Stage 12: Settings "Too fast for you buddy? (Enable Pause)", pausing a live fight from a phone,
 * the PC play page or the big screen, the pause screen's known abilities, and the Learn pages.
 */
import {
  ACTIVATIONS, EFFECT_KINDS, STATUSES, TRIGGERS, buildLearnBook,
  type ClientToServerEvents, type FightFrame, type PrivateState, type RoomState, type ServerToClientEvents,
} from '@fp/shared';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AIService } from '../src/ai/AIService.ts';
import { createGameServer, type GameServer } from '../src/app.ts';
import { fixedKit } from '../src/abilities/library.ts';
import { fireballFor } from '../src/fight/abilities.ts';
import { DEFAULT_TIMINGS, Room } from '../src/rooms/Room.ts';

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;

describe('Learn pages', () => {
  it('cover every status, every effect, every way to use an ability and every passive trigger', () => {
    const book = buildLearnBook();
    const ids = book.sections.flatMap((s) => s.groups.flatMap((g) => g.entries.map((e) => e.id)));
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of STATUSES) expect(ids, s).toContain(`status:${s}`);
    for (const k of EFFECT_KINDS) expect(ids, k).toContain(`effect:${k}`);
    for (const a of ACTIVATIONS) expect(ids, a).toContain(`activation:${a}`);
    for (const t of TRIGGERS) expect(ids, t).toContain(`trigger:${t}`);
    // and how effects interact
    expect(ids.filter((i) => i.startsWith('combo:')).length).toBeGreaterThanOrEqual(10);
    for (const s of book.sections) for (const g of s.groups) for (const e of g.entries) {
      expect(e.name.length, e.id).toBeGreaterThan(1);
      expect(e.text.length, e.id).toBeGreaterThan(6);
    }
  });
});

describe('pause setting', () => {
  it('starts off, the host can switch it on and off any time', () => {
    const room = new Room('BCDF', { timings: DEFAULT_TIMINGS, random: Math.random, onChange: () => {} });
    expect(room.publicState('x')).toMatchObject({ pauseEnabled: false, pause: null });
    room.setSettings({ pause: true });
    expect(room.publicState('x').pauseEnabled).toBe(true);
    // The other settings stay as they were.
    expect(room.controls).toEqual({ gamepad: true, keyboard: true });
    const a = room.addPlayer('A');
    room.addPlayer('B');
    room.start();
    // Nothing to pause outside a fight.
    expect(() => room.setPause(a.id, true)).toThrow(/no fight/);
    room.setSettings({ pause: false });
    expect(() => room.setPause(a.id, true)).toThrow(/off in this room/);
    room.close();
  });
});

describe('pausing a fight', () => {
  let server: GameServer;
  const clients: Client[] = [];
  beforeAll(async () => {
    server = await createGameServer({
      port: 0, host: '127.0.0.1', pingEveryMs: 100,
      timings: { fightMs: 60_000, matchReadyMs: 60_000, fightIntroMs: 0, resumeMs: 300 },
      dealKit: () => fixedKit([4, 6, 8, 10, 12].map(fireballFor)),
      ai: new AIService({ dataDir: null, settings: { primary: 'fake', fallbacks: [] } }),
    });
  });
  afterAll(async () => {
    clients.forEach((c) => c.disconnect());
    await server.close();
  });
  const mk = (): Promise<Client> => {
    const c: Client = connect(server.localUrl, { transports: ['websocket'], forceNew: true, reconnection: false });
    clients.push(c);
    return new Promise((r) => c.on('connect', () => r(c)));
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = (c: Client, event: string, ...args: unknown[]): Promise<any> => (c.timeout(3000) as any).emitWithAck(event, ...args);
  const watch = (c: Client) => {
    const s = { pub: null as RoomState | null, priv: null as PrivateState | null };
    c.on('room:state', (x) => (s.pub = x));
    c.on('player:private', (x) => (s.priv = x));
    return s;
  };
  async function until<T>(fn: () => T | null | undefined | false, ms = 5000): Promise<T> {
    const end = Date.now() + ms;
    for (;;) {
      const v = fn();
      if (v) return v;
      if (Date.now() > end) throw new Error('Timed out waiting: ' + fn.toString());
      await new Promise((r) => setTimeout(r, 10));
    }
  }
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('serves the Learn pages and their scripts', async () => {
    const res = (await (await fetch(`${server.localUrl}/api/learn`)).json()) as { ok: boolean; book: { sections: { id: string }[] } };
    expect(res.ok).toBe(true);
    expect(res.book.sections.map((s: { id: string }) => s.id)).toEqual(['basics', 'abilities', 'statuses', 'combos', 'effects', 'rules']);
    for (const path of ['/learn/learn.js', '/learn/pause.js', '/learn/learn.css']) {
      expect((await fetch(`${server.localUrl}${path}`)).status, path).toBe(200);
    }
  });

  it('anyone pauses, only they or the host unpause, the clock skips the pause, known abilities show', { timeout: 20_000 }, async () => {
    const host = await mk();
    const hs = watch(host);
    const { roomCode } = await call(host, 'host:create');
    const [a, b, c] = await Promise.all([mk(), mk(), mk()]);
    const [as, bs, cs] = [watch(a), watch(b), watch(c)];
    const ja = await call(a, 'player:join', { roomCode, name: 'Ana' });
    const jb = await call(b, 'player:join', { roomCode, name: 'Ben' });
    const jc = await call(c, 'player:join', { roomCode, name: 'Cat' });
    const frames: FightFrame[] = [];
    host.on('fight:frame', (f) => frames.push(f));

    expect((await call(host, 'host:start')).ok).toBe(true);
    for (let i = 0; i < 3; i++) await call(host, 'host:skip');
    await until(() => hs.pub?.phase === 'tournament' && hs.pub.tournament?.currentIndex === 0);
    const m0 = hs.pub!.tournament!.matches[0]!;
    const byId: Record<string, [Client, ReturnType<typeof watch>]> = { [ja.playerId]: [a, as], [jb.playerId]: [b, bs], [jc.playerId]: [c, cs] };
    const [f1, f1s] = byId[m0.a]!;
    const [f2] = byId[m0.b]!;
    const watcherId = [ja.playerId, jb.playerId, jc.playerId].find((id) => id !== m0.a && id !== m0.b)!;
    const [w] = byId[watcherId]!;
    const nameOf = (id: string) => hs.pub!.players.find((p) => p.id === id)!.name;

    // Off by default: nobody can pause, even mid-fight.
    await call(f1, 'player:submit', { phase: 'tournament', data: { ready: true } });
    await call(f2, 'player:submit', { phase: 'tournament', data: { ready: true } });
    await until(() => f1s.priv?.fight && frames.length > 2);
    const off = await call(w, 'player:pause', { on: true });
    expect(off).toMatchObject({ ok: false });
    expect(off.error).toMatch(/Settings/);
    // Only the host changes Settings.
    expect((await call(w, 'host:settings', { pause: true })).ok).toBe(false);
    expect((await call(host, 'host:settings', { pause: true })).ok).toBe(true);
    await until(() => cs.pub?.pauseEnabled && as.pub?.pauseEnabled && bs.pub?.pauseEnabled);

    // The first fighter uses ability 1 before the pause: it becomes known to everyone.
    f1.emit('player:input', { button: 'ab0', down: true });
    f1.emit('player:input', { button: 'ab0', down: false });
    await until(() => f1s.priv?.kit?.[0]?.used);

    // The watcher (not fighting) pauses.
    f2.emit('player:input', { button: 'block', down: true });
    expect((await call(w, 'player:pause', { on: true })).ok).toBe(true);
    const p = await until(() => hs.pub?.pause);
    expect(p.byId).toBe(watcherId);
    expect(p.resumeAt).toBeNull();
    expect(hs.pub!.deadline).toBeNull();
    // Everyone is on the pause screen: the two fighters first, then the rest.
    expect(p.fighters.map((x) => x.playerId).slice(0, 2).sort()).toEqual([m0.a, m0.b].sort());
    expect(p.fighters.find((x) => x.playerId === m0.a)).toMatchObject({ fighting: true, hidden: 2 });
    const known = p.fighters.find((x) => x.playerId === m0.a)!.known;
    expect(known).toHaveLength(1);
    expect(known[0]!.description.length).toBeGreaterThan(5);
    expect(p.fighters.find((x) => x.playerId === watcherId)).toMatchObject({ fighting: false, known: [], hidden: 3 });
    // Pausing twice is fine.
    expect((await call(w, 'player:pause', { on: true })).ok).toBe(true);

    // Frozen: no frames, presses ignored, held buttons let go.
    await sleep(60);
    const frozenAt = frames.length;
    const lastBefore = frames.at(-1)!;
    f1.emit('player:input', { button: 'right', down: true });
    await sleep(300);
    f1.emit('player:input', { button: 'right', down: false });
    expect(frames.length).toBe(frozenAt);

    // A fighter can't unpause someone else's pause; the watcher can.
    const no = await call(f1, 'player:pause', { on: false });
    expect(no.ok).toBe(false);
    expect(no.error).toContain(nameOf(watcherId));
    expect((await call(w, 'player:pause', { on: false })).ok).toBe(true);
    const resuming = await until(() => hs.pub?.pause?.resumeAt);
    expect(resuming).toBeGreaterThan(Date.now() - 50);
    // Still frozen during the 3-2-1, then it runs again where it stopped.
    expect(frames.length).toBe(frozenAt);
    await until(() => hs.pub && !hs.pub.pause && frames.length > frozenAt + 2);
    const after = frames.at(-1)!;
    expect(after.timeLeftMs).toBeLessThanOrEqual(lastBefore.timeLeftMs);
    expect(lastBefore.timeLeftMs - after.timeLeftMs).toBeLessThan(400); // the ~700 ms of pause didn't count
    expect(hs.pub!.deadline).not.toBeNull();
    // The block held through the pause was let go, and the press made during the pause never counted.
    expect(after.b.held).not.toContain('block');
    expect(after.a.held).not.toContain('right');

    // The host can pause and unpause anyone's fight, and stop the 3-2-1 by pausing again.
    expect((await call(f2, 'player:pause', { on: true })).ok).toBe(true);
    await until(() => hs.pub?.pause?.byId === m0.b);
    expect((await call(host, 'host:pause', { on: false })).ok).toBe(true);
    await until(() => hs.pub?.pause?.resumeAt);
    expect((await call(f1, 'player:pause', { on: true })).ok).toBe(true);
    await until(() => hs.pub?.pause && hs.pub.pause.resumeAt === null && hs.pub.pause.byId === m0.a);
    await sleep(400);
    expect(hs.pub!.pause).not.toBeNull(); // the countdown really stopped

    // Switching the setting off lets the fight go on.
    expect((await call(host, 'host:settings', { pause: false })).ok).toBe(true);
    await until(() => hs.pub && !hs.pub.pause);

    // Skipping a paused fight ends it and forgets the pause.
    expect((await call(host, 'host:settings', { pause: true })).ok).toBe(true);
    expect((await call(host, 'host:pause', { on: true })).ok).toBe(true);
    await until(() => hs.pub?.pause?.byId === null);
    expect((await call(host, 'host:skip')).ok).toBe(true);
    await until(() => hs.pub?.tournament?.matches[0]?.status === 'done' && hs.pub.pause === null);
    expect((await call(w, 'player:pause', { on: true })).ok).toBe(false);
  });

  it('the PC play page pauses and unpauses as its player', { timeout: 15_000 }, async () => {
    const host = await mk();
    const hs = watch(host);
    const { roomCode } = await call(host, 'host:create');
    await call(host, 'host:settings', { pause: true });
    const [a, b] = await Promise.all([mk(), mk()]);
    const ja = await call(a, 'player:join', { roomCode, name: 'Ana' });
    await call(b, 'player:join', { roomCode, name: 'Ben' });
    const pc = await mk();
    expect((await call(pc, 'pad:attach', { roomCode, sessionToken: ja.sessionToken })).ok).toBe(true);
    await call(host, 'host:start');
    for (let i = 0; i < 3; i++) await call(host, 'host:skip');
    await until(() => hs.pub?.phase === 'tournament');
    await call(pc, 'pad:ready');
    await call(b, 'player:submit', { phase: 'tournament', data: { ready: true } });
    await until(() => hs.pub?.tournament?.matches[0]?.status === 'fighting');
    expect((await call(pc, 'pad:pause', { on: true })).ok).toBe(true);
    await until(() => hs.pub?.pause?.byId === ja.playerId);
    expect((await call(b, 'player:pause', { on: false })).ok).toBe(false);
    expect((await call(pc, 'pad:pause', { on: false })).ok).toBe(true);
    await until(() => hs.pub && !hs.pub.pause);
  });
});

it('localises every Learn entry while keeping the same identifiers and icons', () => {
  const english = buildLearnBook();
  const russian = buildLearnBook('ru');
  const entries = (book: typeof english) => book.sections.flatMap((section) => section.groups.flatMap((group) => group.entries));
  expect(entries(russian).map(({ id, icon }) => ({ id, icon }))).toEqual(entries(english).map(({ id, icon }) => ({ id, icon })));
  for (const entry of entries(russian)) {
    expect(entry.name, entry.id).toMatch(/[а-яё]/i);
    expect(entry.text, entry.id).toMatch(/[а-яё]/i);
  }
});
