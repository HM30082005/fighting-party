/**
 * Stage 10: lobby bots, saved fighters and the tournament's ability stats.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TIMINGS, Room, type GameSummary, type Timings } from '../src/rooms/Room.ts';
import { surveyAssign } from '../src/rooms/schedule.ts';
import { BotBrain, abilityRange } from '../src/bots/BotBrain.ts';
import { botPicks } from '../src/bots/bots.ts';
import { libraryKit, LIBRARY } from '../src/abilities/library.ts';
import { kitLinks } from '../src/abilities/kit.ts';
import { FightSim, mulberry32 } from '../src/fight/FightSim.ts';
import { memoryLibrary, readPresetText } from '../src/presets/presets.ts';
import type { BotLevel } from '@fp/shared';

afterEach(() => vi.useRealTimers());

const FAST: Timings = { ...DEFAULT_TIMINGS, fightMs: 20_000, fightIntroMs: 500, betweenMatchesMs: 500, botMatchMs: 500, createRevealMs: 0 };

describe('survey with bots and saved fighters', () => {
  it('only targets get asked about, every author writes about someone else', () => {
    for (let t = 2; t <= 6; t++) {
      const targets = Array.from({ length: t }, (_, i) => `t${i}`);
      const authors = [...targets, 's1', 's2'];
      const m = surveyAssign(authors, targets, Math.random);
      expect([...m.keys()].sort()).toEqual([...authors].sort());
      for (const [a, x] of m) {
        expect(a).not.toBe(x);
        expect(targets).toContain(x);
      }
      expect(new Set(m.values()).size).toBe(t); // everyone gets written about
    }
  });

  it('one person with a new fighter gets written about by the saved fighters; alone, nobody writes', () => {
    expect([...surveyAssign(['a', 's'], ['a'], Math.random)]).toEqual([['s', 'a']]);
    expect(surveyAssign(['a'], ['a'], Math.random).size).toBe(0);
    expect(surveyAssign(['s1', 's2'], [], Math.random).size).toBe(0);
  });
});

describe('bot drafting', () => {
  it('easy picks 3 different cards, normal the 3 strongest, hard a synergy pair plus the strongest', () => {
    const r = mulberry32(7);
    for (let i = 0; i < 40; i++) {
      const kit = libraryKit(r);
      const easy = botPicks('easy', kit, r);
      expect(new Set(easy).size).toBe(3);
      const normal = botPicks('normal', kit, r);
      const best = kit.map((k, j) => [k.score, j] as const).sort((a, b) => b[0] - a[0]).slice(0, 3).map((x) => x[1]);
      expect([...normal].sort()).toEqual([...best].sort());
      const hard = botPicks('hard', kit, r);
      expect(new Set(hard).size).toBe(3);
      const links = kitLinks(kit.map((k) => k.ability)).synergy;
      if (links.length) expect(links.some((l) => hard.includes(l.a) && hard.includes(l.b))).toBe(true);
    }
  });

  it('knows where every library ability has to be used from', () => {
    const ranges = LIBRARY.map(abilityRange);
    expect(ranges).toContain('close');
    expect(ranges).toContain('far');
    expect(ranges).toContain('self');
  });
});

/** Two bots fight to the end in the bare simulation. Returns the winner's level. */
function botFight(a: BotLevel, b: BotLevel, seed: number): { winner: BotLevel | 'draw'; casts: number; blocks: number } {
  const r = mulberry32(seed);
  const kitA = libraryKit(r).slice(0, 3).map((k) => k.ability);
  const kitB = libraryKit(r).slice(0, 3).map((k) => k.ability);
  const sim = new FightSim('A', 'B', (id) => (id === 'A' ? kitA : kitB), { introTicks: 30, fightTicks: 60 * 60, seed });
  const brains = [new BotBrain('A', a, kitA, r), new BotBrain('B', b, kitB, r)];
  let casts = 0;
  let blocks = 0;
  while (!sim.over && sim.tick < 60 * 70) {
    for (const br of brains) br.think(sim);
    const res = sim.step();
    casts += res.casts.length;
    blocks += res.hits.filter((h) => h.blocked).length;
  }
  expect(sim.over).toBe(true);
  const w = sim.winner === 'draw' || !sim.winner ? (sim.a.hp === sim.b.hp ? 'draw' : sim.a.hp > sim.b.hp ? 'a' : 'b') : sim.winner;
  return { winner: w === 'draw' ? 'draw' : w === 'a' ? a : b, casts, blocks };
}

describe('bot fighting', () => {
  it('bots fight, use abilities and block; harder bots win more', () => {
    const rate = (strong: BotLevel, weak: BotLevel, n: number) => {
      let wins = 0;
      let casts = 0;
      let blocks = 0;
      for (let i = 0; i < n; i++) {
        // Swap sides every other fight so left/right doesn't matter.
        const res = i % 2 ? botFight(strong, weak, 100 + i) : botFight(weak, strong, 100 + i);
        if (res.winner === strong) wins++;
        casts += res.casts;
        blocks += res.blocks;
      }
      return { wins: wins / n, casts, blocks };
    };
    const hardVsEasy = rate('hard', 'easy', 30);
    const normalVsEasy = rate('normal', 'easy', 30);
    const hardVsNormal = rate('hard', 'normal', 30);
    process.stderr.write(`bot win rates: hard beats easy ${(hardVsEasy.wins * 100).toFixed(0)}%, normal beats easy ${(normalVsEasy.wins * 100).toFixed(0)}%, hard beats normal ${(hardVsNormal.wins * 100).toFixed(0)}%\n`);
    expect(hardVsEasy.wins).toBeGreaterThan(0.75);
    expect(normalVsEasy.wins).toBeGreaterThan(0.6);
    expect(hardVsNormal.wins).toBeGreaterThan(0.5);
    expect(hardVsEasy.casts).toBeGreaterThan(30);
    expect(hardVsEasy.blocks).toBeGreaterThan(10);
  });
});

/** A game night in a room with no AI: one person, two bots, a saved fighter. */
function nightRoom(lib = memoryLibrary(), onGameEnd?: (g: GameSummary) => void) {
  vi.useFakeTimers();
  const room = new Room('BCDF', { timings: FAST, random: mulberry32(3), onChange: () => {}, presets: lib, onGameEnd });
  return { room, lib };
}

/** Plays the tournament: the person readies up, bot fights play themselves. */
function playTournament(room: Room, personId: string) {
  for (let i = 0; i < 4000 && room.phase === 'tournament'; i++) {
    const t = room.publicState('').tournament!;
    const m = t.matches[t.currentIndex!]!;
    if (m.status === 'waiting' && (m.a === personId || m.b === personId) && !m.readyIds.includes(personId)) {
      room.submit(personId, { phase: 'tournament', data: { ready: true } });
    }
    // The person doesn't press anything; the bot beats them up.
    vi.advanceTimersByTime(250);
  }
}

describe('a game night with bots', () => {
  it('runs from lobby to results, bots skip the survey, and a saved fighter comes back', () => {
    const games: GameSummary[] = [];
    const { room, lib } = nightRoom(undefined, (g) => games.push(g));
    const me = room.addPlayer('Misha');
    const b1 = room.addBot('easy');
    const b2 = room.addBot('hard');
    expect(room.vipId()).toBe(me.id);
    expect(room.publicState('').players.map((p) => p.bot)).toEqual([null, 'easy', 'hard']);
    expect(() => {
      for (let i = 0; i < 6; i++) room.addBot('normal');
    }).toThrow(/full/);
    for (const p of [...room.players.values()].filter((p) => p.bot && p.id !== b1.id && p.id !== b2.id)) room.removePlayer(p.id);

    room.start();
    expect(room.phase).toBe('create');
    // Bots have fighters at once (no AI and an empty library: random ones).
    expect(b1.look).toBeTruthy();
    expect(room.publicState('').players.filter((p) => p.done).length).toBe(2);
    room.submit(me.id, { phase: 'create', data: { kind: 'random' } });
    // One person and bots: nobody to write about, so the survey is skipped.
    expect(room.phase).toBe('draft');
    expect(room.privateState(b1.id)!.draft!.picks).toHaveLength(3);
    room.submit(me.id, { phase: 'draft', data: { picks: [0, 2, 4] } });
    expect(room.phase).toBe('tournament');

    playTournament(room, me.id);
    expect(room.phase).toBe('results');
    const t = room.publicState('').tournament!;
    expect(t.matches.every((m) => m.status === 'done')).toBe(true);
    expect(t.standings.reduce((s, x) => s + x.wins, 0)).toBe(3);
    // The bots fought each other with abilities.
    expect(t.abilityStats.filter((a) => a.playerId !== me.id).some((a) => a.uses > 0)).toBe(true);
    expect(games).toHaveLength(1);
    expect(games[0]!.abilities!.length).toBe(9);
    expect(games[0]!.players.filter((p) => p.bot)).toHaveLength(2);

    // Save the fighter, then export it as a file.
    expect(room.privateState(b1.id)!.save).toBeNull();
    expect(room.privateState(me.id)!.save).toEqual({ canSave: true, presetId: null });
    const saved = room.saveFighter(me.id);
    expect(lib.files.size).toBe(1);
    expect(room.privateState(me.id)!.save!.presetId).toBe(saved.presetId);
    expect(room.saveFighter(me.id).presetId).toBe(saved.presetId); // saving again updates it
    expect(lib.files.size).toBe(1);
    const text = JSON.stringify(saved.file);
    const back = readPresetText(text);
    expect(back.abilities.map((a) => a.ability.name)).toEqual(saved.file.abilities.map((a) => a.ability.name));
    expect(back.picks).toEqual([0, 2, 4]);
    const myAbilities = room.kitAbilities(me.id).map((a) => a.name);

    // Next game: the saved fighter loads with the same look and abilities, last picks pre-selected.
    room.restart();
    room.start();
    const list = room.presetList(me.id);
    expect(list).toHaveLength(1);
    // A bot never takes your own saved fighter (its name is yours).
    expect(list[0]!.taken).toBe(false);
    room.submit(me.id, { phase: 'create', data: { kind: 'preset', id: saved.presetId } });
    expect(me.look).toEqual(saved.file.look);
    expect(room.publicState('').players.find((p) => p.id === me.id)!.saved).toBe(true);
    expect(room.phase).toBe('draft');
    expect(room.kitSource(me.id)).toBe('preset');
    const draft = room.privateState(me.id)!.draft!;
    expect(draft.suggested).toEqual([0, 2, 4]);
    expect(draft.cards.map((c) => c.name)).toEqual(saved.file.abilities.map((a) => a.ability.name));
    room.submit(me.id, { phase: 'draft', data: { picks: [0, 2, 4] } });
    expect(room.kitAbilities(me.id).map((a) => a.name)).toEqual(myAbilities);
    room.close();
  });

  it('bots play saved fighters from the library when there are any', () => {
    const lib = memoryLibrary();
    // Make a saved fighter in one room...
    const { room } = nightRoom(lib);
    const me = room.addPlayer('Misha');
    room.addBot('normal');
    room.start();
    room.submit(me.id, { phase: 'create', data: { kind: 'random' } });
    room.submit(me.id, { phase: 'draft', data: { picks: [1, 2, 3] } });
    playTournament(room, me.id);
    room.saveFighter(me.id);
    room.close();

    // ...and a bot in the next room picks it up.
    const { room: next } = nightRoom(lib);
    const ana = next.addPlayer('Ana');
    next.addPlayer('Cat'); // still choosing, so round 1 stays open
    const bot = next.addBot('hard');
    next.start();
    expect(bot.name).toBe('Robo-Misha');
    expect(bot.preset?.id).toBe(1);
    expect(next.kitSource(bot.id)).toBe('preset');
    // A person can take it over: the bot gets another fighter.
    expect(next.presetList(ana.id)[0]!.taken).toBe(false);
    next.submit(ana.id, { phase: 'create', data: { kind: 'preset', id: 1 } });
    expect(ana.preset?.id).toBe(1);
    expect(bot.preset).toBeNull();
    expect(bot.name).not.toBe('Robo-Misha');
    expect(bot.look).toBeTruthy();
    // A saved file loads too, and lands in the library.
    const file = JSON.stringify({ ...lib.files.get(1)!, name: 'Copycat' });
    next.submit(ana.id, { phase: 'create', data: { kind: 'file', file } });
    expect(lib.files.size).toBe(2);
    expect(next.kitSource(ana.id)).toBe('preset');
    expect(ana.preset?.file.name).toBe('Copycat');
    expect(() => next.restart()).not.toThrow();
    next.close();
  });

  it('two people and a saved fighter: the saved fighter writes but is not written about', () => {
    const lib = memoryLibrary();
    const { room } = nightRoom(lib);
    const a = room.addPlayer('A');
    const b = room.addPlayer('B');
    room.addBot('easy');
    room.start();
    room.submit(a.id, { phase: 'create', data: { kind: 'random' } });
    room.submit(b.id, { phase: 'create', data: { kind: 'random' } });
    expect(room.phase).toBe('survey');
    room.skip(); // everything gets made up
    room.submit(a.id, { phase: 'draft', data: { picks: [0, 1, 2] } });
    room.submit(b.id, { phase: 'draft', data: { picks: [0, 1, 2] } });
    expect(room.phase).toBe('tournament');
    room.close();

    // Save A's fighter by playing it out quickly.
    const { room: r2 } = nightRoom(lib);
    const x = r2.addPlayer('X');
    const y = r2.addPlayer('Y');
    const z = r2.addPlayer('Z');
    r2.start();
    r2.submit(x.id, { phase: 'create', data: { kind: 'random' } });
    r2.submit(y.id, { phase: 'create', data: { kind: 'random' } });
    r2.submit(z.id, { phase: 'create', data: { kind: 'random' } });
    r2.skip();
    for (const p of [x, y, z]) r2.submit(p.id, { phase: 'draft', data: { picks: [0, 1, 2] } });
    for (let i = 0; i < 20 && r2.phase === 'tournament'; i++) r2.skip();
    expect(r2.phase).toBe('results');
    const { presetId } = r2.saveFighter(z.id);
    r2.restart();
    r2.start();
    r2.submit(z.id, { phase: 'create', data: { kind: 'preset', id: presetId } });
    r2.submit(x.id, { phase: 'create', data: { kind: 'random' } });
    r2.submit(y.id, { phase: 'create', data: { kind: 'random' } });
    expect(r2.phase).toBe('survey');
    const targets = [x, y, z].map((p) => r2.privateState(p.id)!.survey?.targetId);
    expect(targets[2]).toBeDefined(); // Z (saved) writes about X or Y
    expect(targets).not.toContain(z.id); // nobody writes about Z
    r2.close();
  });
});
