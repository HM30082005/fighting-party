/**
 * The stage 8 fuzz test: random abilities from the catalogue (numbers at their limits) in bot
 * fights. Any crash, freeze, broken limit or stuck state fails.
 *
 *   pnpm --filter @fp/server fuzz            # 10,000 abilities
 *   pnpm --filter @fp/server fuzz 2000 42    # count, seed
 */
import { ARENA_WIDTH, FIGHT_TICK_HZ, type Ability, type FightButton } from '@fp/shared';
import { ENDING_TICKS, FightSim, LIMITS, PHYS, mulberry32, type Fighter } from '../fight/FightSim.ts';
import { randomAbility } from './random.ts';

const BUTTONS: FightButton[] = ['left', 'right', 'up', 'down', 'punch', 'kick', 'block', 'ab0', 'ab1', 'ab2'];

export interface FuzzReport {
  abilities: number;
  fights: number;
  ticks: number;
  problems: string[];
  ms: number;
}

/** Plays one bot fight; returns problems found (empty = fine). */
export function fuzzFight(kitA: Ability[], kitB: Ability[], seed: number, fightTicks = 20 * FIGHT_TICK_HZ): { problems: string[]; ticks: number } {
  const r = mulberry32(seed);
  const sim = new FightSim('A', 'B', (id) => (id === 'A' ? kitA : kitB), { introTicks: 0, fightTicks, seed });
  const problems: string[] = [];
  const held: Record<string, Set<FightButton>> = { A: new Set(), B: new Set() };
  const stuck = { a: 0, b: 0 };
  const limit = fightTicks + ENDING_TICKS + 30;
  const label = () => `${kitA.map((k) => k.name).join('/')} vs ${kitB.map((k) => k.name).join('/')} seed ${seed}`;
  const check = (f: Fighter) => {
    const max = f.maxHp * LIMITS.maxHpFactor;
    if (!Number.isFinite(f.hp) || f.hp < 0 || f.hp > max + 1e-6) problems.push(`hp out of range: ${f.hp}`);
    if (!Number.isFinite(f.x) || f.x < PHYS.wallMargin - 1e-6 || f.x > ARENA_WIDTH - PHYS.wallMargin + 1e-6) problems.push(`x out of arena: ${f.x}`);
    if (!Number.isFinite(f.alt) || f.alt < 0 || f.alt > PHYS.ceiling + 1) problems.push(`alt out of range: ${f.alt}`);
    if (!Number.isFinite(f.vx) || !Number.isFinite(f.vy)) problems.push('velocity is not a number');
    if (f.ccCount > LIMITS.ccMaxTicks + 1) problems.push(`locked out too long: ${f.ccCount} ticks in 5 s`);
    if (f.shield > 40 || f.shield < 0) problems.push(`shield ${f.shield}`);
    if (f.phoneFx && f.phoneFx.until - sim.tick > LIMITS.phoneMaxTicks) problems.push('phone trick too long');
    if (f.phoneFx?.button === ('block' as never)) problems.push('phone trick hid Block');
  };
  try {
    while (!sim.over && sim.tick < limit) {
      if (sim.tick % 6 === 0) {
        for (const id of ['A', 'B']) {
          for (const b of BUTTONS) {
            const want = r() < (b.startsWith('ab') ? 0.25 : 0.2);
            if (want !== held[id]!.has(b)) {
              sim.queueInput(id, b, want, sim.tick + 1);
              if (want) held[id]!.add(b);
              else held[id]!.delete(b);
            }
          }
        }
      }
      const res = sim.step();
      for (const h of res.hits) {
        if (h.damage > LIMITS.maxHit) problems.push(`hit of ${h.damage} > ${LIMITS.maxHit}`);
        if (!Number.isFinite(h.damage)) problems.push('hit damage is not a number');
      }
      check(sim.a);
      check(sim.b);
      const c = sim.engine.counts();
      if (c.projectiles > LIMITS.maxProjectiles) problems.push(`${c.projectiles} projectiles`);
      if (c.summons > LIMITS.maxSummons) problems.push(`${c.summons} summons`);
      if (c.zones > LIMITS.maxZones) problems.push(`${c.zones} zones`);
      if (c.scheduled > LIMITS.maxScheduled) problems.push(`${c.scheduled} scheduled effects`);
      // Stuck: one state (or unable to act) for 6 s straight during the fight.
      if (sim.live) {
        for (const k of ['a', 'b'] as const) {
          const f = sim[k];
          stuck[k] = sim.stats(f).canAct ? 0 : stuck[k] + 1;
          if (stuck[k] > 6 * FIGHT_TICK_HZ || (f.state !== 'free' && f.stateTick > 6 * FIGHT_TICK_HZ)) {
            problems.push(`fighter ${k} stuck in ${f.state} (${f.move ?? ''}) for 6 s`);
            stuck[k] = 0;
          }
        }
      }
      // Serialising a frame must always work (that's what the screens get).
      if (sim.tick % 30 === 0) {
        JSON.stringify({ a: sim.fighterFrame(sim.a, null), b: sim.fighterFrame(sim.b, null), p: sim.projectileFrames(), e: sim.engine.entityFrames(), ar: sim.engine.arenaFrame(), c: sim.engine.takeCallouts() });
      }
      if (problems.length) break;
    }
    if (!sim.over && !problems.length) problems.push(`fight did not end (tick ${sim.tick}, phase ${sim.phase})`);
  } catch (err) {
    problems.push(`crash: ${(err as Error).stack ?? err}`);
  }
  return { problems: problems.slice(0, 3).map((p) => `${p} [${label()}]`), ticks: sim.tick };
}

export function runFuzz(count: number, seed = 1, fightTicks?: number): FuzzReport {
  const t0 = performance.now();
  const r = mulberry32(seed);
  const problems: string[] = [];
  let fights = 0;
  let ticks = 0;
  for (let made = 0; made < count; made += 6) {
    const kit = Array.from({ length: 6 }, (_, i) => randomAbility(r, made + i));
    const res = fuzzFight(kit.slice(0, 3), kit.slice(3), seed * 100_003 + made, fightTicks);
    fights++;
    ticks += res.ticks;
    problems.push(...res.problems);
    if (problems.length > 20) break;
  }
  return { abilities: count, fights, ticks, problems, ms: Math.round(performance.now() - t0) };
}

// Run from the command line.
if (import.meta.url === `file://${process.argv[1]}`) {
  const count = Number(process.argv[2] ?? 10_000);
  const seed = Number(process.argv[3] ?? 1);
  const rep = runFuzz(count, seed);
  console.log(`${rep.abilities} random abilities, ${rep.fights} bot fights, ${rep.ticks} ticks in ${(rep.ms / 1000).toFixed(1)} s`);
  if (rep.problems.length) {
    console.log(`${rep.problems.length} problems:`);
    for (const p of rep.problems) console.log(' - ' + p);
    process.exit(1);
  }
  console.log('No crashes, freezes, broken limits or stuck fighters.');
}
