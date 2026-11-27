import { describe, expect, it } from 'vitest';
import type { FightButton } from '@fp/shared';
import { FightSim, MOVES, PHYS, TICK_MS } from '../src/fight/FightSim.ts';
import { LagTracker, MAX_EQUALIZE_MS } from '../src/fight/lag.ts';

const cooldowns = () => [5, 10, 15];
/** A sim with no countdown, fighters placed `gap` apart. */
function sim(gap = 300, opts: { fightTicks?: number } = {}) {
  const f = new FightSim('A', 'B', cooldowns, { introTicks: 0, ...opts });
  f.a.x = 800 - gap / 2;
  f.b.x = 800 + gap / 2;
  return f;
}
const press = (f: FightSim, id: string, b: FightButton) => f.queueInput(id, b, true, f.tick + 1);
const release = (f: FightSim, id: string, b: FightButton) => f.queueInput(id, b, false, f.tick + 1);
function run(f: FightSim, ticks: number) {
  const hits = [];
  for (let i = 0; i < ticks; i++) hits.push(...f.step().hits);
  return hits;
}

describe('fight simulation', () => {
  it('walks, faces the opponent and cannot walk through them', () => {
    const f = sim(400);
    press(f, 'A', 'right');
    run(f, 30);
    expect(f.a.x).toBeCloseTo(600 + 30 * PHYS.walk, 0);
    run(f, 60);
    expect(f.b.x - f.a.x).toBeGreaterThanOrEqual(PHYS.minGap - 0.01);
    expect(f.a.face).toBe(1);
    expect(f.b.face).toBe(-1);
  });

  it('backs off slower than it walks forward', () => {
    const f = sim(400);
    press(f, 'A', 'left');
    run(f, 11);
    expect(600 - f.a.x).toBeCloseTo(11 * PHYS.backWalk, 0);
  });

  it('jumps in an arc and lands', () => {
    const f = sim(600);
    press(f, 'A', 'up');
    run(f, 20);
    expect(f.a.alt).toBeGreaterThan(200);
    release(f, 'A', 'up');
    run(f, 30);
    expect(f.a.alt).toBe(0);
  });

  it('punch hits for 5 in range and whiffs out of range', () => {
    const near = sim(100);
    press(near, 'A', 'punch');
    const hits = run(near, 20);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ attacker: 'a', victim: 'b', move: 'punch', damage: 5, blocked: false });
    expect(near.b.hp).toBe(95);

    const far = sim(300);
    press(far, 'A', 'punch');
    expect(run(far, 20)).toHaveLength(0);
  });

  it('block cuts damage by 80% (at least 1)', () => {
    const f = sim(110);
    press(f, 'B', 'block');
    run(f, 2);
    press(f, 'A', 'kick');
    const hits = run(f, 20);
    expect(hits[0]).toMatchObject({ blocked: true, damage: 2 });
  });

  it('crouching ducks under a punch but not a kick', () => {
    const f = sim(100);
    press(f, 'B', 'down');
    run(f, 2);
    press(f, 'A', 'punch');
    expect(run(f, 20)).toHaveLength(0);
    press(f, 'A', 'kick');
    expect(run(f, 30)).toHaveLength(1);
  });

  it('down + kick trips the opponent; a jump clears it', () => {
    const f = sim(110);
    press(f, 'A', 'down');
    press(f, 'A', 'kick');
    const hits = run(f, 20);
    expect(hits[0]).toMatchObject({ move: 'low kick' });
    expect(f.b.pose).toBe('down');

    const g = sim(110);
    press(g, 'B', 'up');
    run(g, 4);
    press(g, 'A', 'down');
    press(g, 'A', 'kick');
    expect(run(g, 20)).toHaveLength(0);
  });

  it('back + kick is the longer-reaching back kick', () => {
    const f = sim(150);
    press(f, 'A', 'left');
    press(f, 'A', 'kick');
    const hits = run(f, 30);
    expect(hits[0]).toMatchObject({ move: 'back kick', damage: 8 });
    expect(MOVES.backKick.reach).toBeGreaterThan(MOVES.kick.reach);
  });

  it('remembers a press made during another move and fires it right after', () => {
    const f = sim(100);
    // Against the wall, so the kick's knockback doesn't push B out of punch range.
    f.a.x = 1420;
    f.b.x = 1520;
    press(f, 'A', 'kick');
    const hits = run(f, 18); // kick still recovering
    press(f, 'A', 'punch');
    hits.push(...run(f, 40));
    expect(hits.map((h) => h.move)).toEqual(['kick', 'punch']);
  });

  it('one press = one move: a press early in a kick still fires once the kick is over', () => {
    const f = sim(100);
    f.a.x = 1420;
    f.b.x = 1520;
    press(f, 'A', 'kick');
    run(f, 3); // just started kicking: far more than 8 ticks left
    release(f, 'A', 'kick');
    press(f, 'A', 'kick');
    release(f, 'A', 'kick');
    const hits = run(f, 60);
    expect(hits.map((h) => h.move)).toEqual(['kick', 'kick']);
    expect(f.a.pose).toBe('idle'); // back to idle afterwards, no third kick
  });

  it('holding a button does not repeat the move', () => {
    const f = sim(100);
    f.a.x = 1420;
    f.b.x = 1520;
    press(f, 'A', 'punch');
    expect(run(f, 90)).toHaveLength(1);
  });

  it('abilities throw a fireball, then cool down', () => {
    const f = sim(600);
    press(f, 'A', 'ab0');
    let res = run(f, 2);
    const casts = [];
    for (let i = 0; i < 80; i++) {
      const r = f.step();
      casts.push(...r.casts);
      res = res.concat(r.hits);
    }
    expect(res.some((h) => h.move === 'Fireball' && h.damage === 12 && h.abilitySlot === 0)).toBe(true);
    expect(f.a.abilityReadyTick[0]).toBeGreaterThan(f.tick);
    release(f, 'A', 'ab0');
    press(f, 'A', 'ab0'); // still cooling down: nothing happens
    run(f, 60);
    expect(f.projectiles).toHaveLength(0);
    expect(f.b.hp).toBe(88);
  });

  it('a KO ends the fight after a short ending, with the right winner', () => {
    const f = sim(100);
    f.b.hp = 4;
    press(f, 'A', 'punch');
    run(f, 20);
    expect(f.phase).toBe('ko');
    expect(f.winner).toBe('a');
    run(f, 200);
    expect(f.over).toBe(true);
  });

  it('time up: more health left wins', () => {
    const f = sim(400, { fightTicks: 60 });
    f.a.hp = 40;
    run(f, 61);
    expect(f.phase).toBe('timeup');
    expect(f.winner).toBe('b');
  });

  it('the countdown ignores presses', () => {
    const f = new FightSim('A', 'B', cooldowns, { introTicks: 30 });
    press(f, 'A', 'right');
    run(f, 20);
    expect(f.phase).toBe('intro');
    expect(f.a.x).toBe(550);
    run(f, 20);
    expect(f.phase).toBe('fight');
    expect(f.a.x).toBeGreaterThan(550); // still holding right once it starts
  });

  it('keeps press and release order even when a later message has an earlier time', () => {
    const f = sim(100);
    f.queueInput('A', 'punch', true, 10);
    f.queueInput('A', 'punch', false, 5); // would land before the press
    run(f, 30);
    expect(f.b.hp).toBe(95);
  });
});

describe('lag evening-out', () => {
  it('gives a near and a far player equally long see-press-land loops', () => {
    const lag = new LagTracker();
    for (let i = 0; i < 10; i++) {
      lag.addSample('near', 20);
      lag.addSample('far', 140);
    }
    const pressedAt = 10_000;
    // Each player's view is late by their one-way trip, so add that to when the press lands.
    const nearLoop = lag.applyAt('near', 'far', pressedAt + 10) - pressedAt + 10;
    const farLoop = lag.applyAt('far', 'near', pressedAt + 70) - pressedAt + 70;
    expect(nearLoop).toBe(140);
    expect(farLoop).toBe(140);
    expect(lag.inputDelay('far', 'near')).toBe(70);
  });

  it('caps the extra delay', () => {
    const lag = new LagTracker();
    lag.addSample('near', 10);
    lag.addSample('awful', 900);
    expect(lag.inputDelay('near', 'awful')).toBe(MAX_EQUALIZE_MS);
    // The awful connection's presses still land as soon as they arrive.
    expect(lag.applyAt('awful', 'near', 5000)).toBe(5000);
  });

  it('takes a lower cap from the room setting, and 0 turns evening-out off', () => {
    const lag = new LagTracker();
    lag.addSample('near', 20);
    lag.addSample('far', 200);
    expect(lag.extraDelay('near', 'far', 200)).toBe(180);
    expect(lag.extraDelay('near', 'far', 50)).toBe(40);
    expect(lag.extraDelay('far', 'near', 200)).toBe(0);
    expect(lag.applyAt('near', 'far', 1000, undefined, 0)).toBe(1000);
    expect(lag.applyAt('near', 'far', 1010, 1000, 50)).toBe(1050);
  });

  it('uses the phone timestamp when believable and ignores a wild one', () => {
    const lag = new LagTracker();
    lag.addSample('p', 100);
    expect(lag.pressTime('p', 1000, 960)).toBe(960);
    expect(lag.pressTime('p', 1000, 200)).toBe(950);
    expect(lag.pressTime('p', 1000, 5000)).toBe(950);
  });
});

/**
 * Fairness check: two identical bots fight many times. One plays from 10 ms away, the other
 * from 200 ms away (another country). Both watch a live view that is as late as their own
 * connection. With the lag evening-out, the far bot should win about as often as the near one.
 */
describe('fairness between a near and a far player', () => {
  function rng(seed: number) {
    return () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
  }

  function playMatch(seed: number, rtt: { a: number; b: number }, equalize: boolean) {
    const r = rng(seed);
    const f = new FightSim('A', 'B', () => [4, 6, 8], { introTicks: 0, fightTicks: 60 * 40 });
    const lag = new LagTracker();
    if (equalize) for (let i = 0; i < 5; i++) { lag.addSample('A', rtt.a); lag.addSample('B', rtt.b); }
    const history: { a: { x: number; pose: string; alt: number }; b: { x: number; pose: string; alt: number } }[] = [];
    type Pending = { arrive: number; pressed: number; id: string; button: FightButton; down: boolean };
    const inflight: Pending[] = [];
    const bots = ['A', 'B'].map((id) => ({ id, nextThink: 0, held: new Set<FightButton>() }));
    const now = () => f.tick * TICK_MS;
    while (!f.decided && f.tick < 60 * 45) {
      const t = now();
      // Deliver messages that have arrived.
      for (const p of inflight.filter((p) => p.arrive <= t)) {
        const other = p.id === 'A' ? 'B' : 'A';
        const at = equalize ? lag.applyAt(p.id, other, p.arrive, p.pressed) : p.arrive;
        f.queueInput(p.id, p.button, p.down, at / TICK_MS);
      }
      for (let i = inflight.length - 1; i >= 0; i--) if (inflight[i]!.arrive <= t) inflight.splice(i, 1);

      for (const bot of bots) {
        if (t < bot.nextThink) continue;
        const one = (bot.id === 'A' ? rtt.a : rtt.b) / 2;
        // What this bot can see: the state from `one` ms ago (the live view travels too).
        const seen = history[Math.max(0, history.length - 1 - Math.round(one / TICK_MS))];
        if (!seen) continue;
        const me = bot.id === 'A' ? seen.a : seen.b;
        const foe = bot.id === 'A' ? seen.b : seen.a;
        const dist = Math.abs(foe.x - me.x);
        const toward: FightButton = foe.x > me.x ? 'right' : 'left';
        const want = new Set<FightButton>();
        const attacking = ['punch', 'kick', 'backKick', 'lowKick', 'cast'].includes(foe.pose);
        const roll = r();
        if (attacking && dist < 200 && roll < 0.6) want.add('block');
        else if (dist > 140) {
          want.add(toward);
          if (roll < 0.05) want.add('up');
        } else if (roll < 0.45) want.add('punch');
        else if (roll < 0.75) want.add('kick');
        else if (roll < 0.85) { want.add('down'); want.add('kick'); }
        else if (roll < 0.9) want.add('ab0');
        const send = (button: FightButton, down: boolean) =>
          inflight.push({ arrive: t + one, pressed: t, id: bot.id, button, down });
        for (const b of [...bot.held]) if (!want.has(b)) { send(b, false); bot.held.delete(b); }
        for (const b of want) if (!bot.held.has(b)) { send(b, true); bot.held.add(b); }
        // Human-ish reaction time between decisions.
        bot.nextThink = t + 180 + r() * 120;
      }
      f.step();
      history.push({ a: { x: f.a.x, pose: f.a.pose, alt: f.a.alt }, b: { x: f.b.x, pose: f.b.pose, alt: f.b.alt } });
    }
    return f.winner === 'draw' || !f.winner ? (f.a.hp >= f.b.hp ? 'a' : 'b') : f.winner;
  }

  function farWinRate(equalize: boolean) {
    let farWins = 0;
    const N = Number(process.env.FAIR_N ?? 120);
    for (let i = 0; i < N; i++) {
      // Swap sides every other match so left/right doesn't matter.
      const farIsA = i % 2 === 0;
      const far = Number(process.env.FAR_RTT ?? 200);
      const w = playMatch(1000 + i, farIsA ? { a: far, b: 10 } : { a: 10, b: far }, equalize);
      if ((w === 'a') === farIsA) farWins++;
    }
    return farWins / N;
  }

  it('the far player wins about as often as the near one', () => {
    const fair = farWinRate(true);
    const unfair = farWinRate(false);
    process.stderr.write(`far player win rate: ${(fair * 100).toFixed(0)}% evened out, ${(unfair * 100).toFixed(0)}% without\n`);
    // The bots are seeded, so this is the same every run. Identical bots on equal connections
    // split about 50/50; at 200 ms the far one wins ~40% (vs ~5% without the evening-out).
    expect(fair).toBeGreaterThan(0.35);
    expect(fair).toBeLessThan(0.65);
    expect(fair - unfair).toBeGreaterThan(0.2);
  });
});
