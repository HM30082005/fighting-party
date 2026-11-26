import { describe, expect, it } from 'vitest';
import { EFFECT_KINDS, EFFECT_SPECS, ROLE_BANDS, STATUSES, type Ability, type FightButton } from '@fp/shared';
import { parseAbility, mustParse } from '../src/abilities/parse.ts';
import { balanceToRole, powerScore, rollKitRoles } from '../src/abilities/power.ts';
import { checkKit, kitLinks } from '../src/abilities/kit.ts';
import { describeAbility } from '../src/abilities/describe.ts';
import { LIBRARY, libraryKit } from '../src/abilities/library.ts';
import { runFuzz } from '../src/abilities/fuzz.ts';
import { FightSim, LIMITS, mulberry32 } from '../src/fight/FightSim.ts';

const tap = (effects: Record<string, unknown>[], extra: Record<string, unknown> = {}): Ability =>
  mustParse({ name: 'Test', hint: { type: 'melee', vague: '?' }, target: 'opponent', cooldown: 3, effects, ...extra });

/** Two fighters 200 px apart, no countdown. */
function duel(kitA: Ability[], kitB: Ability[] = [], seed = 1) {
  const f = new FightSim('A', 'B', (id) => (id === 'A' ? kitA : kitB), { introTicks: 0, seed });
  f.a.x = 700;
  f.b.x = 900;
  return f;
}
const press = (f: FightSim, id: string, b: FightButton) => f.queueInput(id, b, true, f.tick + 1);
const release = (f: FightSim, id: string, b: FightButton) => f.queueInput(id, b, false, f.tick + 1);
function run(f: FightSim, ticks: number) {
  for (let i = 0; i < ticks; i++) f.step();
}
function cast(f: FightSim, id = 'A', slot = 0, ticks = 40) {
  press(f, id, `ab${slot}` as FightButton);
  run(f, 2);
  release(f, id, `ab${slot}` as FightButton);
  run(f, ticks);
}

describe('ability catalogue and validation', () => {
  it('has around 80 building blocks, 18 statuses, 6 activations', () => {
    expect(EFFECT_KINDS.length).toBeGreaterThanOrEqual(80);
    expect(STATUSES).toHaveLength(18);
  });

  it('drops unknown blocks, fills defaults, clamps numbers and reads AI spellings', () => {
    const { ability, warnings } = parseAbility({
      name: 'Late Again', hint: { type: 'mobility', vague: 'Gets you somewhere... eventually', cooldown_s: 8 },
      effects: [
        { kind: 'teleport', to: 'behind_opponent', delay_ms: 1200 },
        { kind: 'damage', amount: 12 },
        { kind: 'nuke_the_planet' },
        { kind: 'stun', duration: 99 },
        { kind: 'slow' },
      ],
    });
    expect(ability).not.toBeNull();
    expect(ability!.effects.map((e) => e.kind)).toEqual(['teleport', 'strike', 'stun', 'slow']);
    expect(ability!.effects[0]).toMatchObject({ to: 'behindOpponent', delay: 1.2 });
    expect(ability!.effects[2]!.duration).toBe(1.5);
    expect(ability!.effects[3]).toMatchObject({ pct: 30, duration: 3 });
    expect(ability!.cooldown).toBe(8);
    expect(warnings.join(' ')).toMatch(/nuke_the_planet/);
    expect(warnings.join(' ')).toMatch(/clamped/);
  });

  it('keeps at most 4 effects, needs at least 1, and keeps ultimate-only blocks for ultimates', () => {
    const five = Array.from({ length: 6 }, () => ({ kind: 'heal' }));
    expect(parseAbility({ name: 'x', hint: { type: 'support', vague: '' }, effects: five }).ability!.effects).toHaveLength(4);
    expect(parseAbility({ name: 'x', hint: { type: 'support', vague: '' }, effects: [{ kind: 'bogus' }] }).ability).toBeNull();
    expect(parseAbility({ name: 'x', hint: { type: 'support', vague: '' }, effects: [{ kind: 'revive' }, { kind: 'heal' }] }).ability!.effects.map((e) => e.kind)).toEqual(['heal']);
    expect(parseAbility({ name: 'x', hint: { type: 'support', vague: '' }, activation: 'ultimate', effects: [{ kind: 'revive' }] }).ability!.effects[0]!.kind).toBe('revive');
  });

  it('roulette always ends up with 3 plain options; cooldowns stay 3-20 s', () => {
    const a = tap([{ kind: 'roulette', options: [{ kind: 'heal' }, { kind: 'roulette' }] }], { cooldown: 99 });
    expect(a.effects[0]!.options!.map((o) => o.kind)).toEqual(['heal', 'heal', 'heal']);
    expect(a.cooldown).toBe(20);
  });

  it('every library ability is valid and has a description', () => {
    expect(LIBRARY.length).toBeGreaterThanOrEqual(35);
    for (const a of LIBRARY) {
      expect(a.effects.length).toBeGreaterThan(0);
      expect(describeAbility(a).length).toBeGreaterThan(15);
    }
    // Buffs, debuffs and control are in most of them (Michael's ask).
    const fam = (a: Ability) => a.effects.flatMap((e) => [e, ...(e.options ?? [])]).map((e) => EFFECT_SPECS[e.kind].family);
    const withStatusPlay = LIBRARY.filter((a) => fam(a).some((f) => f === 'buff' || f === 'debuff' || f === 'control') || a.effects.some((e) => e.kind === 'applyStatus' || e.kind === 'dot'));
    expect(withStatusPlay.length / LIBRARY.length).toBeGreaterThan(0.75);
  });

  it('describes abilities in plain words', () => {
    const t = describeAbility(LIBRARY.find((a) => a.name === 'Karaoke Mic')!);
    expect(t).toMatch(/beam/);
    expect(t).toMatch(/if the opponent is Soaked, stuns them/);
  });
});

describe('power score and balance', () => {
  it('scores a plain fireball as roughly average', () => {
    const fireball = tap([{ kind: 'projectile', damage: 12 }], { cooldown: 8 });
    expect(powerScore(fireball)).toBeGreaterThan(60);
    expect(powerScore(fireball)).toBeLessThan(130);
  });

  it('more damage or a shorter cooldown scores higher', () => {
    const base = powerScore(tap([{ kind: 'strike', damage: 10 }], { cooldown: 8 }));
    expect(powerScore(tap([{ kind: 'strike', damage: 20 }], { cooldown: 8 }))).toBeGreaterThan(base);
    expect(powerScore(tap([{ kind: 'strike', damage: 10 }], { cooldown: 4 }))).toBeGreaterThan(base);
  });

  it('scales every library ability into each role band', () => {
    let fails = 0;
    for (const a of LIBRARY) {
      for (const role of ['normal', 'wild', 'dud', 'broken'] as const) {
        const r = balanceToRole(a, role);
        const [lo, hi] = ROLE_BANDS[role];
        if (!(r.score >= lo && r.score <= hi)) fails++;
        // Balancing never breaks the catalogue limits.
        expect(parseAbility(r.ability).warnings.filter((w) => w.includes('clamped'))).toEqual([]);
      }
    }
    // A few tiny-value abilities can't reach "broken" within the limits; nearly all do.
    expect(fails).toBeLessThanOrEqual(Math.ceil(LIBRARY.length * 4 * 0.1));
  });

  it('rolls wild and dud abilities in about 35% of kits and broken ones rarely', () => {
    const r = mulberry32(5);
    const n = 20_000;
    const count = { wild: 0, dud: 0, broken: 0 };
    for (let i = 0; i < n; i++) {
      const roles = rollKitRoles(r);
      for (const k of ['wild', 'dud', 'broken'] as const) if (roles.includes(k)) count[k]++;
      expect(roles.filter((x) => x !== 'normal').length).toBeLessThanOrEqual(3);
    }
    expect(count.wild / n).toBeCloseTo(0.35, 1);
    expect(count.dud / n).toBeCloseTo(0.35, 1);
    expect(count.broken / n).toBeGreaterThan(0.03);
    expect(count.broken / n).toBeLessThan(0.07);
  });
});

describe('kit rules', () => {
  it('finds synergy and anti-synergy pairs through statuses', () => {
    const get = (n: string) => LIBRARY.find((a) => a.name === n)!;
    const { synergy, antiSynergy } = kitLinks([get('Spilled Drink'), get('Karaoke Mic'), get('Cold Shower'), get('Rage Quit'), get('Second Wind')]);
    expect(synergy.some((s) => /Spilled Drink makes them Soaked, which Karaoke Mic needs/.test(s.why))).toBe(true);
    expect(antiSynergy.some((s) => /Rage Quit makes you Enraged, which blocks Second Wind/.test(s.why))).toBe(true);
    expect(antiSynergy.some((s) => /Cold Shower wipes/.test(s.why))).toBe(true);
  });

  it('library kits are dealt with 5 cards, at most one ultimate, and usually a legal kit', () => {
    const r = mulberry32(9);
    let legal = 0;
    for (let i = 0; i < 100; i++) {
      const kit = libraryKit(r);
      expect(kit).toHaveLength(5);
      expect(kit.filter((k) => k.ability.activation === 'ultimate').length).toBeLessThanOrEqual(1);
      for (const k of kit) {
        const [lo, hi] = ROLE_BANDS[k.role];
        expect(k.card.description.length).toBeGreaterThan(10);
        if (k.score < lo || k.score > hi) expect(k.role).not.toBe('normal');
      }
      if (checkKit(kit.map((k) => k.ability)).ok) legal++;
    }
    expect(legal).toBeGreaterThan(90);
  });
});

describe('ability engine in a fight', () => {
  it('every building block runs in a fight without breaking anything', () => {
    for (const kind of EFFECT_KINDS) {
      const effect = kind === 'roulette' || kind === 'gamble' ? { kind, options: [{ kind: 'stun' }, { kind: 'heal' }, { kind: 'burst' }] } : { kind };
      const activation = EFFECT_SPECS[kind].ultimateOnly ? 'ultimate' : 'tap';
      const a = tap([effect], { activation });
      const f = duel([a, a, a], [tap([{ kind: 'projectile' }])]);
      press(f, 'B', 'ab0');
      cast(f, 'A', 0, 300);
      for (const p of [f.a, f.b]) {
        expect(Number.isFinite(p.hp), kind).toBe(true);
        expect(p.hp).toBeLessThanOrEqual(p.maxHp * LIMITS.maxHpFactor);
      }
    }
  });

  it('debuffs and control land: stun, silence, disarm, root', () => {
    const f = duel([tap([{ kind: 'stun', duration: 1 }, { kind: 'silence', duration: 3 }, { kind: 'disarm', duration: 3 }, { kind: 'root', duration: 3 }])], [tap([{ kind: 'heal' }])]);
    cast(f, 'A', 0, 12);
    expect(f.has(f.b, 'Stunned')).toBe(true);
    expect(f.has(f.b, 'Silenced')).toBe(true);
    expect(f.stats(f.b).canAct).toBe(false);
    run(f, 60);
    // Silenced: the ability press is dropped. Disarmed: punches too. Rooted: can't walk.
    const before = f.b.x;
    press(f, 'B', 'ab0');
    press(f, 'B', 'punch');
    press(f, 'B', 'left');
    run(f, 20);
    expect(f.b.state).toBe('free');
    expect(f.b.x).toBe(before);
  });

  it('buffs change the numbers: damage up makes punches hit harder', () => {
    const f = duel([tap([{ kind: 'damageUp', pct: 60, duration: 5 }])]);
    f.b.x = 780;
    cast(f, 'A', 0, 30);
    press(f, 'A', 'punch');
    const hits: number[] = [];
    for (let i = 0; i < 20; i++) hits.push(...f.step().hits.filter((h) => h.move === 'punch').map((h) => h.damage));
    expect(hits[0]).toBe(8); // 5 * 1.6
  });

  it('status interactions: Soaked + Shocked stuns, Soaked + Burning put each other out, Burning + Stinky explodes', () => {
    const f = duel([]);
    f.engine.applyStatus(f.b, 'Soaked', 300, 0, f.a);
    f.engine.applyStatus(f.b, 'Shocked', 300, 0, f.a);
    expect(f.has(f.b, 'Stunned')).toBe(true);
    const g = duel([]);
    g.engine.applyStatus(g.b, 'Soaked', 300, 0, g.a);
    g.engine.applyStatus(g.b, 'Burning', 300, 2, g.a);
    expect(g.has(g.b, 'Soaked') || g.has(g.b, 'Burning')).toBe(false);
    const h = duel([]);
    h.engine.applyStatus(h.b, 'Stinky', 300, 2, h.a);
    h.engine.applyStatus(h.b, 'Burning', 300, 2, h.a);
    expect(h.b.hp).toBe(90);
    expect(h.a.hp).toBe(90);
  });

  it('nobody is locked out more than 2 s in any 5 s, however many stuns land', () => {
    const stunner = tap([{ kind: 'stun', duration: 1.5 }, { kind: 'freeze', duration: 3 }], { cooldown: 3 });
    const f = duel([stunner, stunner, stunner]);
    let locked = 0;
    let maxRun = 0;
    for (let i = 0; i < 600; i++) {
      for (const b of ['ab0', 'ab1', 'ab2'] as const) if (i % 3 === 0) press(f, 'A', b);
      f.step();
      if (!f.stats(f.b).canAct) maxRun = Math.max(maxRun, ++locked);
      else locked = 0;
      expect(f.b.ccCount).toBeLessThanOrEqual(LIMITS.ccMaxTicks);
    }
    expect(maxRun).toBeLessThanOrEqual(LIMITS.ccMaxTicks);
  });

  it('caps: no hit over 40, HP never above 150%, shields soak damage', () => {
    const f = duel([tap([{ kind: 'strike', damage: 35 }, { kind: 'damageUp', pct: 60, duration: 10 }]), tap([{ kind: 'heal', amount: 30 }])]);
    f.b.x = 780;
    cast(f, 'A', 0, 60); // buff lands after the hit
    cast(f, 'A', 0, 0);
    run(f, 200);
    cast(f, 'A', 0, 60);
    expect(f.b.hp).toBeGreaterThanOrEqual(100 - 35 - 40);
    for (let i = 0; i < 6; i++) {
      f.a.abilityReadyTick[1] = 0;
      cast(f, 'A', 1, 30);
    }
    expect(f.a.hp).toBeLessThanOrEqual(150);
    const g = duel([], [tap([{ kind: 'shield', amount: 20, duration: 6 }])]);
    g.b.x = 780;
    cast(g, 'B', 0, 30);
    press(g, 'A', 'kick');
    run(g, 30);
    expect(g.b.hp).toBe(100);
    expect(g.b.shield).toBe(12);
  });

  it('passives fire on their trigger', () => {
    const thorny = mustParse({ name: 'Grudge', hint: { type: 'defence', vague: '' }, activation: 'passive', trigger: { on: 'onHit' }, target: 'opponent', cooldown: 5, effects: [{ kind: 'mark', bonus: 10 }] });
    const f = duel([], [thorny]);
    f.b.x = 780;
    press(f, 'A', 'punch');
    run(f, 20);
    expect(f.has(f.a, 'Marked')).toBe(true);
  });

  it('phone tricks never hide Block and never last more than 4 s', () => {
    for (let seed = 1; seed < 40; seed++) {
      const f = duel([tap([{ kind: 'phone', trick: 'hideButton', duration: 4 }])], [], seed);
      cast(f, 'A', 0, 10);
      const fx = f.b.phoneFx!;
      expect(fx.button).not.toBe('block');
      expect(fx.until - f.tick).toBeLessThanOrEqual(LIMITS.phoneMaxTicks);
    }
  });

  it('is deterministic: same seed and inputs, same fight', () => {
    const play = () => {
      const r = mulberry32(3);
      const f = duel(LIBRARY.slice(0, 3), LIBRARY.slice(3, 6), 77);
      const buttons: FightButton[] = ['left', 'right', 'up', 'punch', 'kick', 'block', 'ab0', 'ab1', 'ab2'];
      for (let i = 0; i < 1800; i++) {
        if (i % 7 === 0) for (const id of ['A', 'B']) f.queueInput(id, buttons[Math.floor(r() * buttons.length)]!, r() < 0.6, f.tick + 1);
        f.step();
      }
      return JSON.stringify([f.a.hp, f.b.hp, f.a.x, f.b.x, [...f.a.statuses.keys()], [...f.b.statuses.keys()], f.engine.counts()]);
    };
    expect(play()).toBe(play());
  });
});

describe('fuzz', () => {
  it('10,000 random abilities at their limits run in bot fights with no crash or stuck state', () => {
    const rep = runFuzz(10_000, 2024);
    expect(rep.problems).toEqual([]);
    expect(rep.fights).toBeGreaterThan(1600);
  }, 240_000);
});
