/**
 * Stage 11: advanced room settings (which PC controls are allowed), the PC play page's connection,
 * and the gamepad / keyboard bindings (chords, bigger chord wins, quick taps).
 */
import type { ClientToServerEvents, FightFrame, PrivateState, RoomState, ServerToClientEvents } from '@fp/shared';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AIService } from '../src/ai/AIService.ts';
import { createGameServer, type GameServer } from '../src/app.ts';
import { fixedKit } from '../src/abilities/library.ts';
import { fireballFor } from '../src/fight/abilities.ts';
import { DEFAULT_TIMINGS, Room } from '../src/rooms/Room.ts';
// The bindings model is plain browser JS with no DOM, so it runs here as is.
// @ts-expect-error -- untyped browser module
import * as B from '../public/pc/binds.js';

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;

describe('bindings', () => {
  const S = (...x: string[]) => new Set(x);

  it('defaults cover every action on both devices and survive a round trip through storage', () => {
    const d = B.defaultBinds();
    for (const dev of B.DEVICES) for (const a of B.ACTION_IDS) expect(d[dev][a][0]?.length, `${dev} ${a}`).toBeGreaterThan(0);
    expect(B.cleanBinds(JSON.parse(JSON.stringify(d)))).toEqual(d);
    // junk is repaired, reserved inputs (Start, Enter) can't be bound
    const junk = B.cleanBinds({ gamepad: { punch: [['b9'], [42]], nope: [['b1']] }, keyboard: 'x' });
    expect(junk.gamepad.punch).toEqual([null, null]);
    expect(junk.gamepad.nope).toBeUndefined();
    expect(junk.keyboard).toEqual(d.keyboard);
    expect(B.cleanBinds(null)).toEqual(d);
  });

  it('binding a chord that is used elsewhere moves it (Dota style)', () => {
    const d = B.defaultBinds();
    const { binds, movedFrom } = B.setBind(d, 'gamepad', 'block', 0, ['b7', 'b6']);
    expect(binds.gamepad.block[0]).toEqual(['b6', 'b7']);
    expect(movedFrom).toBeNull();
    const r = B.setBind(binds, 'gamepad', 'ab2', 1, ['b2']); // b2 was punch
    expect(r.movedFrom).toBe('punch');
    expect(r.binds.gamepad.punch[0]).toBeNull();
    expect(r.binds.gamepad.ab2).toEqual([['b7'], ['b2']]);
    expect(d.gamepad.punch[0]).toEqual(['b2']); // the original is untouched
  });

  it('the bigger chord wins: L2 alone fires its ability, L2 + R2 only blocks', () => {
    let binds = B.defaultBinds().gamepad;
    binds = { ...binds, block: [['b6', 'b7'], null], ab0: [['b6'], null], ab2: [['b7'], null] };
    const resolve = B.createResolver();
    // L2 pressed: it could still become L2+R2, so it waits a moment...
    expect([...resolve(binds, S('b6'), 0).held]).toEqual([]);
    expect(resolve(binds, S('b6'), 10).waiting).toBe(true);
    // ...then R2 joins within the grace time: block only.
    expect([...resolve(binds, S('b6', 'b7'), 30).held]).toEqual(['block']);
    expect([...resolve(binds, S('b6', 'b7'), 500).held]).toEqual(['block']);
    // Let go of R2 first: L2 does not fire its ability afterwards, until it is let go too.
    expect([...resolve(binds, S('b6'), 600).held]).toEqual([]);
    expect([...resolve(binds, S('b6'), 900).held]).toEqual([]);
    expect([...resolve(binds, S(), 950).held]).toEqual([]);
    // L2 alone, held past the grace time: ability 1.
    resolve(binds, S('b6'), 1000);
    expect([...resolve(binds, S('b6'), 1000 + B.CHORD_GRACE_MS).held]).toEqual(['ab0']);
    // Adding R2 now switches to block (ability let go).
    expect([...resolve(binds, S('b6', 'b7'), 1200).held]).toEqual(['block']);
  });

  it('a quick tap of a combo key still counts once; plain keys have no delay', () => {
    const binds = { ...B.defaultBinds().keyboard, block: [['KeyJ', 'KeyK'], null] };
    const resolve = B.createResolver();
    expect([...resolve(binds, S('KeyJ'), 0).held]).toEqual([]); // J could become J+K
    const r = resolve(binds, S(), 30); // let go before the grace time
    expect([...r.taps]).toEqual(['punch']);
    expect([...resolve(binds, S(), 40).taps]).toEqual([]); // only once
    // L (block's default is replaced, so L is free) / A move: instant
    expect([...resolve(binds, S('KeyA', 'KeyW'), 100).held].sort()).toEqual(['left', 'up']);
  });

  it('both slots work, and unbound actions do nothing', () => {
    const binds = B.defaultBinds().gamepad;
    const resolve = B.createResolver();
    expect([...resolve(binds, S('a0-'), 0).held]).toEqual(['left']); // left stick
    expect([...resolve(binds, S('b14'), 1).held]).toEqual(['left']); // d-pad
    const none = { ...binds, punch: [null, null] };
    expect([...resolve(none, S('b2'), 2).held]).toEqual([]);
  });

  it('records the biggest set held together, once everything is let go', () => {
    const cap = B.createCapture('gamepad');
    expect(cap.feed(S('b3'))).toBeNull(); // still held from before the click: ignored
    expect(cap.feed(S())).toBeNull();
    expect(cap.feed(S('b6'))).toBeNull();
    expect(cap.feed(S('b6', 'b7'))).toBeNull();
    expect(cap.feed(S('b7'))).toBeNull();
    expect(cap.feed(S())).toEqual(['b6', 'b7']);
    const k = B.createCapture('keyboard');
    k.feed(S());
    k.feed(S('Enter')); // reserved for ready
    expect(k.feed(S())).toBeNull();
  });

  it('names inputs the way players know them', () => {
    expect(B.chordName('gamepad', ['b6', 'b7'])).toBe('LT / L2 + RT / R2');
    expect(B.chordName('gamepad', ['a1-'])).toBe('L-stick ↑');
    expect(B.chordName('keyboard', ['KeyJ', 'ShiftLeft', 'Digit1', 'ArrowLeft'])).toBe('J + L-Shift + 1 + ←');
  });
});

describe('advanced room settings', () => {
  it('both PC controls start on; they can change any time, the roast level only in the lobby', () => {
    const room = new Room('BCDF', { timings: DEFAULT_TIMINGS, random: Math.random, onChange: () => {} });
    expect(room.publicState('x').controls).toEqual({ gamepad: true, keyboard: true });
    room.setSettings({ keyboard: false });
    expect(room.controls).toEqual({ gamepad: true, keyboard: false });
    room.setSettings({ spice: 'pub' });
    expect(room.spice).toBe('pub');
    expect(room.controls.keyboard).toBe(false);
    room.addPlayer('A');
    room.addPlayer('B');
    room.start();
    room.setSettings({ gamepad: false, keyboard: true });
    expect(room.publicState('x').controls).toEqual({ gamepad: false, keyboard: true });
    expect(() => room.setSettings({ spice: 'family' })).toThrow(/lobby/);
    expect(() => room.setSettings({ gamepad: 'yes' as never })).toThrow();
    room.close();
  });
});

describe('PC play page', () => {
  let server: GameServer;
  const clients: Client[] = [];
  beforeAll(async () => {
    server = await createGameServer({
      port: 0, host: '127.0.0.1', pingEveryMs: 100,
      timings: { fightMs: 60_000, matchReadyMs: 60_000, fightIntroMs: 0 },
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

  it('serves the page and its scripts', async () => {
    for (const path of ['/pc', '/pc?room=BCDF', '/pc/pc.js', '/pc/binds.js', '/pc/devices.js', '/pc/controls-ui.js', '/pc/pc.css']) {
      expect((await fetch(`${server.localUrl}${path}`)).status, path).toBe(200);
    }
    expect(await (await fetch(`${server.localUrl}/pc`)).text()).toContain('/pc/pc.js');
  });

  it('plays as its player: ready, gamepad and keyboard presses, settings that switch them off, lag on the page', { timeout: 15_000 }, async () => {
    const host = await mk();
    const hs = watch(host);
    const { roomCode } = await call(host, 'host:create');
    const a = await mk();
    const b = await mk();
    const as = watch(a);
    const bs = watch(b);
    const ja = await call(a, 'player:join', { roomCode, name: 'Ana' });
    await call(b, 'player:join', { roomCode, name: 'Ben' });
    b.on('net:ping', (ack) => ack());

    // The PC page needs this browser's session: a wrong one is refused.
    const pc = await mk();
    const ps = watch(pc);
    const pcHits: unknown[] = [];
    pc.on('fight:hit', (h) => pcHits.push(h));
    const pcFrames: FightFrame[] = [];
    pc.on('fight:frame', (f) => pcFrames.push(f));
    expect((await call(pc, 'pad:attach', { roomCode, sessionToken: 'x'.repeat(32) })).ok).toBe(false);
    const att = await call(pc, 'pad:attach', { roomCode, sessionToken: ja.sessionToken });
    expect(att).toMatchObject({ ok: true, playerId: ja.playerId, roomCode });
    await until(() => ps.pub?.code === roomCode && ps.priv?.playerId === ja.playerId);
    expect(ps.pub!.controls).toEqual({ gamepad: true, keyboard: true });
    // It is not the phone: the phone stays connected and in charge of the rounds.
    expect(a.connected).toBe(true);
    expect((await call(pc, 'player:submit', { phase: 'create', data: { kind: 'random' } })).ok).toBe(false);

    // Skip to the tournament; the PC page gets the same private state as the phone.
    expect((await call(host, 'host:start')).ok).toBe(true);
    for (let i = 0; i < 3; i++) await call(host, 'host:skip');
    await until(() => ps.priv?.kit?.length === 3 && ps.priv.match);
    // Presses before the fight are ignored; Start / Enter on the page = ready.
    pc.emit('pad:input', { button: 'punch', down: true, source: 'keyboard' });
    pc.emit('pad:input', { button: 'punch', down: false, source: 'keyboard' });
    expect((await call(pc, 'pad:ready')).ok).toBe(true);
    await until(() => hs.pub?.tournament?.matches[0]?.readyIds.includes(ja.playerId));
    await call(b, 'player:submit', { phase: 'tournament', data: { ready: true } });
    await until(() => ps.priv?.fight && bs.priv?.fight && as.priv?.fight);
    await until(() => pcFrames.length > 3);
    const hostFrames: FightFrame[] = [];
    host.on('fight:frame', (f) => hostFrames.push(f));
    await until(() => hostFrames.length > 1);
    const last = () => hostFrames.at(-1)!;
    const anaKey = hs.pub!.tournament!.matches[0]!.a === ja.playerId ? 'a' : 'b';
    const benKey = anaKey === 'a' ? 'b' : 'a';
    const hits: { move: string; blocked: boolean }[] = [];
    b.on('fight:hit', (h) => hits.push(h));

    // Walk up with the gamepad (same buttons as a phone), punch with the keyboard.
    const toward = anaKey === 'a' ? 'right' : 'left';
    pc.emit('pad:input', { button: toward, down: true, source: 'gamepad', t: Date.now() });
    await until(() => Math.abs(last().a.x - last().b.x) < 130);
    pc.emit('pad:input', { button: toward, down: false, source: 'gamepad', t: Date.now() });
    pc.emit('pad:input', { button: 'punch', down: true, source: 'keyboard' });
    pc.emit('pad:input', { button: 'punch', down: false, source: 'keyboard' });
    await until(() => hits.length === 1);
    expect(hits[0]!.move).toBe('punch');

    // The page answers lag pings, so Ana's lag is measured there (her phone never answers).
    pc.on('net:ping', (ack) => ack());
    await until(() => last()[anaKey].ping !== null);

    // Ben hits Ana: the PC page gets the hit too (it rumbles the gamepad).
    await until(() => last()[benKey].pose === 'idle' && last()[anaKey].pose === 'idle');
    const back = toward === 'right' ? 'left' : 'right';
    b.emit('player:input', { button: back, down: true });
    await until(() => Math.abs(last().a.x - last().b.x) < 120);
    b.emit('player:input', { button: back, down: false });
    b.emit('player:input', { button: 'punch', down: true });
    b.emit('player:input', { button: 'punch', down: false });
    await until(() => pcHits.length >= 1);

    // The host switches the keyboard off: keyboard presses are ignored, the gamepad still works.
    expect((await call(host, 'host:settings', { keyboard: false })).ok).toBe(true);
    await until(() => ps.pub?.controls.keyboard === false);
    await until(() => last()[anaKey].pose === 'idle');
    pc.emit('pad:input', { button: 'kick', down: true, source: 'keyboard' });
    await new Promise((r) => setTimeout(r, 250));
    expect(hits).toHaveLength(1);
    expect(last()[anaKey].held).not.toContain('kick');
    pc.emit('pad:input', { button: 'kick', down: true, source: 'gamepad' });
    await until(() => hits.length === 2);
    pc.emit('pad:input', { button: 'kick', down: false, source: 'gamepad' });
    // A held button lets go when its control is switched off.
    await until(() => last()[anaKey].pose === 'idle');
    pc.emit('pad:input', { button: 'block', down: true, source: 'gamepad' });
    await until(() => last()[anaKey].held.includes('block'));
    expect((await call(host, 'host:settings', { gamepad: false })).ok).toBe(true);
    await until(() => !last()[anaKey].held.includes('block'));
    // Only the host may change them; bad sources are dropped.
    expect((await call(pc, 'host:settings', { gamepad: true })).ok).toBe(false);
    expect((await call(host, 'host:settings', { gamepad: true, keyboard: true })).ok).toBe(true);
    pc.emit('pad:input', { button: 'block', down: true, source: 'mouse' as never });
    await new Promise((r) => setTimeout(r, 150));
    expect(last()[anaKey].held).not.toContain('block');

    // Ana's phone closes: she still shows as connected while the PC page is open.
    a.disconnect();
    await new Promise((r) => setTimeout(r, 100));
    expect(hs.pub!.players.find((p) => p.id === ja.playerId)!.connected).toBe(true);

    // Opening the PC page again elsewhere replaces this one.
    const pc2 = await mk();
    let replaced = false;
    pc.on('pad:replaced', () => (replaced = true));
    expect((await call(pc2, 'pad:attach', { roomCode, sessionToken: ja.sessionToken })).ok).toBe(true);
    await until(() => replaced);
    pc.emit('pad:input', { button: 'block', down: true, source: 'gamepad' });
    await new Promise((r) => setTimeout(r, 150));
    expect(last()[anaKey].held).not.toContain('block');
    pc2.emit('pad:input', { button: 'block', down: true, source: 'gamepad' });
    await until(() => last()[anaKey].held.includes('block'));
    // The PC page closes too: Ana is away, her buttons are let go.
    pc2.disconnect();
    await until(() => !last()[anaKey].held.includes('block'));
    await until(() => hs.pub!.players.find((p) => p.id === ja.playerId)!.connected === false);
  });
});
