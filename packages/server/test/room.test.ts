import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TIMINGS, Room } from '../src/rooms/Room.ts';
import { RoomManager, randomRoomCode } from '../src/rooms/RoomManager.ts';
import { roundRobin, surveyLoop } from '../src/rooms/schedule.ts';
import { fixedKit } from '../src/abilities/library.ts';
import { fireballFor } from '../src/fight/abilities.ts';

const makeRoom = (onGameEnd = vi.fn()) =>
  new Room('BCDF', { timings: DEFAULT_TIMINGS, random: Math.random, onChange: () => {}, onGameEnd });

afterEach(() => vi.useRealTimers());

describe('schedule', () => {
  it('survey loop never assigns a player to themselves and covers everyone once', () => {
    for (let n = 2; n <= 8; n++) {
      const ids = Array.from({ length: n }, (_, i) => `p${i}`);
      const loop = surveyLoop(ids, Math.random);
      expect([...loop.keys()].sort()).toEqual([...ids].sort());
      expect(new Set(loop.values()).size).toBe(n);
      for (const [a, t] of loop) expect(a).not.toBe(t);
    }
  });

  it('round robin has everyone fight everyone exactly once', () => {
    for (let n = 2; n <= 8; n++) {
      const ids = Array.from({ length: n }, (_, i) => `p${i}`);
      const pairs = roundRobin(ids);
      expect(pairs.length).toBe((n * (n - 1)) / 2);
      const keys = new Set(pairs.map(([a, b]) => [a, b].sort().join('-')));
      expect(keys.size).toBe(pairs.length);
    }
  });
});

describe('room codes', () => {
  it('are 4 consonants', () => {
    for (let i = 0; i < 200; i++) expect(randomRoomCode()).toMatch(/^[BCDFGHJKLMNPQRSTVWXZ]{4}$/);
  });

  it('manager deletes idle rooms', () => {
    const m = new RoomManager({ timings: DEFAULT_TIMINGS, random: Math.random, onChange: () => {}, roomIdleMs: 1000 });
    const r = m.create();
    expect(m.sweep(r.lastActivity + 500)).toEqual([]);
    expect(m.sweep(r.lastActivity + 2000)).toEqual([r.code]);
    expect(m.get(r.code)).toBeUndefined();
  });
});

describe('lobby', () => {
  it('rejects duplicate names, more than 8 players and joins after start', () => {
    const room = makeRoom();
    room.addPlayer('Ana');
    expect(() => room.addPlayer('ana')).toThrow(/already has that name/);
    for (let i = 1; i < 8; i++) room.addPlayer(`P${i}`);
    expect(() => room.addPlayer('Late')).toThrow(/full/);
    const room2 = makeRoom();
    room2.addPlayer('A');
    expect(() => room2.start()).toThrow(/at least 2/);
    room2.addPlayer('B');
    room2.start();
    expect(() => room2.addPlayer('C')).toThrow(/already started/);
  });

  it('gives every player a different colour and picks the first player as VIP', () => {
    const room = makeRoom();
    const a = room.addPlayer('A');
    const b = room.addPlayer('B', a.color);
    expect(b.color).not.toBe(a.color);
    room.bindSocket(a.id, 's1');
    room.bindSocket(b.id, 's2');
    expect(room.vipId()).toBe(a.id);
    room.unbindSocket(a.id, 's1');
    expect(room.vipId()).toBe(b.id);
  });

  it('prunes lobby players who stay disconnected past the grace period', () => {
    const room = makeRoom();
    const a = room.addPlayer('A');
    room.bindSocket(a.id, 's1');
    room.unbindSocket(a.id, 's1');
    expect(room.pruneDisconnected(Date.now() + 1000)).toBe(false);
    expect(room.pruneDisconnected(Date.now() + DEFAULT_TIMINGS.lobbyDisconnectGraceMs + 1)).toBe(true);
    expect(room.players.size).toBe(0);
  });

  it('ignores a stale socket closing after the player resumed on a new one', () => {
    const room = makeRoom();
    const a = room.addPlayer('A');
    room.bindSocket(a.id, 'old');
    room.bindSocket(a.id, 'new');
    room.unbindSocket(a.id, 'old');
    expect(room.players.get(a.id)!.connected).toBe(true);
  });
});

describe('round flow with timeouts', () => {
  it('fills in defaults and steps through every round on its own', () => {
    vi.useFakeTimers();
    const onEnd = vi.fn();
    const room = makeRoom(onEnd);
    ['A', 'B', 'C'].forEach((n) => room.addPlayer(n));
    room.start();
    const seen: string[] = [room.phase];
    for (let i = 0; i < 1000 && room.phase !== 'results'; i++) {
      vi.advanceTimersByTime(5_000);
      if (seen.at(-1) !== room.phase) seen.push(room.phase);
    }
    expect(seen).toEqual(['create', 'survey', 'draft', 'tournament', 'results']);
    expect(onEnd).toHaveBeenCalledOnce();
    const standings = room.standings();
    expect(standings.reduce((s, x) => s + x.wins, 0)).toBe(3);
    // Nobody answered: every question got a made-up answer from the backup list (no AI here).
    const stories = room.hostState().surveyAnswers;
    expect(stories).toHaveLength(3 * 4);
    expect(stories.every((a) => a.invented && a.answer.length > 5)).toBe(true);
    room.restart();
    expect(room.phase).toBe('lobby');
    expect(room.players.size).toBe(3);
  });

  it('rejects bad submissions', () => {
    const room = makeRoom();
    const a = room.addPlayer('A');
    room.addPlayer('B');
    room.start();
    expect(() => room.submit(a.id, { phase: 'draft', data: { picks: [0, 1, 2] } })).toThrow(/we are in create/);
    room.skip(); // -> survey
    room.skip(); // -> draft
    expect(() => room.submit(a.id, { phase: 'draft', data: { picks: [0, 0, 1] } })).toThrow(/different/);
    expect(() => room.submit(a.id, { phase: 'draft', data: { picks: [0, 1] } } as never)).toThrow();
    room.submit(a.id, { phase: 'draft', data: { picks: [4, 1, 2] } });
    expect(() => room.submit(a.id, { phase: 'draft', data: { picks: [0, 1, 2] } })).toThrow(/locked in/);
    room.close();
  });
});

describe('fight in a room', () => {
  function fightingRoom(timings = DEFAULT_TIMINGS) {
    vi.useFakeTimers();
    const hits: { hit: { move: string; damage: number } }[] = [];
    const frames: { phase: string; a: { hp: number } }[] = [];
    const room = new Room('BCDF', {
      timings, random: () => 0.1, onChange: () => {},
      onHit: (h) => hits.push(h), onFrame: (f) => frames.push(f),
      dealKit: () => fixedKit([4, 6, 8, 10, 12].map(fireballFor)),
    });
    room.addPlayer('Ana');
    room.addPlayer('Ben');
    room.start();
    room.skip();
    room.skip();
    room.skip();
    expect(room.phase).toBe('tournament');
    const m = room.publicState('').tournament!.matches[0]!;
    room.submit(m.a, { phase: 'tournament', data: { ready: true } });
    room.submit(m.b, { phase: 'tournament', data: { ready: true } });
    expect(room.publicState('').tournament!.matches[0]!.status).toBe('fighting');
    return { room, m, hits, frames, status: () => room.publicState('').tournament!.matches[0]! };
  }

  it('counts down, runs the simulation, sends frames and ends on a KO', () => {
    const { room, m, hits, frames, status } = fightingRoom();
    // Presses during the 3-2-1 countdown do nothing.
    room.input(m.a, 'punch', true);
    room.input(m.a, 'punch', false);
    vi.advanceTimersByTime(1000);
    expect(frames.length).toBeGreaterThan(20);
    expect(frames.at(-1)!.phase).toBe('intro');
    vi.advanceTimersByTime(2100);
    expect(frames.at(-1)!.phase).toBe('fight');
    expect(hits).toHaveLength(0);

    // Ability: a fireball crosses the arena, hits, then the slot cools down and its text is revealed.
    room.input(m.a, 'ab0', true);
    room.input(m.a, 'ab0', false);
    vi.advanceTimersByTime(1000);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.hit).toMatchObject({ move: 'Fireball', damage: 12 });
    expect(room.privateState(m.b)!.fight!.hp).toBe(88);
    expect(room.privateState(m.a)!.fight!.readyAt[0]).toBeGreaterThan(Date.now());
    expect(room.kit(m.a)![0]!.description).toBeTruthy();
    expect(room.kit(m.a)![1]!.description).toBeNull();

    // Walk in and punch until the KO.
    room.input(m.a, 'right', true);
    for (let i = 0; i < 400 && status().status === 'fighting'; i++) {
      room.input(m.a, 'punch', true);
      vi.advanceTimersByTime(50);
      room.input(m.a, 'punch', false);
      vi.advanceTimersByTime(250);
    }
    const done = status();
    expect(done.status).toBe('done');
    expect(done.winnerId).toBe(m.a);
    expect(done.hpLeft).toEqual({ a: 100, b: 0 });
    room.close();
  });

  it('time up: more health wins', () => {
    const { room, m, status } = fightingRoom({ ...DEFAULT_TIMINGS, fightMs: 3000, fightIntroMs: 0 });
    room.input(m.b, 'ab1', true);
    vi.advanceTimersByTime(2000);
    expect(status().status).toBe('fighting');
    vi.advanceTimersByTime(4000); // time runs out, then the short ending plays
    const done = status();
    expect(done.status).toBe('done');
    expect(done.winnerId).toBe(m.b);
    room.close();
  });

  it('evens out lag: the closer phone\'s presses wait for the farther one', () => {
    const { room, m } = fightingRoom({ ...DEFAULT_TIMINGS, fightIntroMs: 0 });
    for (let i = 0; i < 5; i++) {
      room.notePing(m.a, 20);
      room.notePing(m.b, 160);
    }
    room.setSettings({ evenOut: 200 });
    expect(room.privateState(m.a)!.fight!.inputDelayMs).toBe(150);
    expect(room.privateState(m.b)!.fight!.inputDelayMs).toBe(80);
    expect(room.privateState(m.a)!.fight!.pingMs).toBe(20);
    expect(room.pingTargets().sort()).toEqual([m.a, m.b].sort());
    room.close();
  });

  it('the host picks how much lag evening-out to allow (default 100 ms, 0 = off)', () => {
    const { room, m } = fightingRoom({ ...DEFAULT_TIMINGS, fightIntroMs: 0 });
    for (let i = 0; i < 5; i++) {
      room.notePing(m.a, 20, 'direct');
      room.notePing(m.b, 160, 'tunnel');
    }
    expect(room.publicState('x').evenOutMs).toBe(100);
    expect(room.privateState(m.a)!.fight!.inputDelayMs).toBe(100);
    room.setSettings({ evenOut: 0 });
    expect(room.publicState('x').evenOutMs).toBe(0);
    // Off: the nearer phone's presses land as soon as they arrive (just its own trip).
    expect(room.privateState(m.a)!.fight!.inputDelayMs).toBe(10);
    expect(room.privateState(m.b)!.fight!.inputDelayMs).toBe(80);
    expect(() => room.setSettings({ evenOut: 75 as never })).toThrow();
    // The checkpoint keeps it.
    expect(room.checkpoint().evenOutMs).toBe(0);
    room.close();
  });
});
