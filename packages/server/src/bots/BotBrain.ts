/**
 * Stage 10: how a lobby bot fights. It reads the same fight state the big screen shows (its own
 * abilities, never the opponent's), decides what to hold, and its presses land after its
 * reaction time, like a person seeing the screen and moving a thumb. Bots run on the host, so
 * they have no network lag.
 *
 *            reaction   blocks           abilities                          movement
 *   easy     600 ms     ~10% of attacks  at random as soon as ready         wanders, jumps a lot
 *   normal   300 ms     ~30%             when in range                      approaches and retreats
 *   hard     150 ms     ~60%             saved for good moments, combos     keeps its range, punishes misses
 */
import type { Ability, BotLevel, FightButton } from '@fp/shared';
import { TICK_MS, type Fighter, type FightSim } from '../fight/FightSim.ts';
import { kitLinks } from '../abilities/kit.ts';

export interface BotStyle {
  reactMs: number;
  /** Chance to block an attack it sees coming. */
  block: number;
  /** Chance per decision to throw an attack when in range. */
  aggression: number;
  /** Chance per decision to jump. */
  jump: number;
  /** Random ±spread on the reaction time. */
  jitter: number;
}

export const BOT_STYLES: Record<BotLevel, BotStyle> = {
  easy: { reactMs: 600, block: 0.1, aggression: 0.45, jump: 0.12, jitter: 0.25 },
  normal: { reactMs: 300, block: 0.3, aggression: 0.6, jump: 0.04, jitter: 0.2 },
  hard: { reactMs: 150, block: 0.6, aggression: 0.75, jump: 0.02, jitter: 0.15 },
};

/** Where an ability has to be used from. */
export type AbilityRange = 'close' | 'far' | 'self';

const CLOSE = new Set(['strike', 'multiHit', 'grab', 'counter', 'groundPound']);
const FAR = new Set(['projectile', 'beam']);

export function abilityRange(a: Ability): AbilityRange {
  for (const e of a.effects) {
    const at = (e as { at?: string }).at;
    if (CLOSE.has(e.kind)) return 'close';
    if ((e.kind === 'burst' || e.kind === 'bomb') && at !== 'opponent') return 'close';
    if (FAR.has(e.kind) || e.kind === 'burst' || e.kind === 'bomb') return 'far';
  }
  if (a.target === 'self') return 'self';
  if (a.target === 'areaSelf') return 'close';
  return 'far';
}

const heals = (a: Ability) => a.effects.some((e) => e.kind === 'heal' || e.kind === 'regen' || e.kind === 'revive');

const ATTACK_POSES = new Set(['punch', 'kick', 'backKick', 'lowKick', 'airPunch', 'airKick', 'cast']);
/** About as far as a kick reaches (centre to centre). */
const STRIKE_RANGE = 150;

interface Hold {
  button: FightButton;
  untilTick: number;
}

export class BotBrain {
  readonly style: BotStyle;
  private nextThink = 0;
  private held = new Set<FightButton>();
  /** An ability button held down (charge / channel) until a tick. */
  private hold: Hold | null = null;
  private wander: 'left' | 'right' | null = null;
  private wanderUntil = 0;
  private readonly ranges: AbilityRange[];
  /** Hard: ability slot pairs where the first sets up the second. */
  private readonly combos: { a: number; b: number }[];
  /** Hard: last time the opponent was seen attacking (to punish the recovery). */
  private foeWasAttacking = false;

  constructor(
    readonly id: string,
    readonly level: BotLevel,
    private readonly kit: Ability[],
    private readonly random: () => number,
  ) {
    this.style = BOT_STYLES[level];
    this.ranges = kit.map(abilityRange);
    this.combos = kitLinks(kit).synergy.map(({ a, b }) => ({ a, b }));
  }

  private get reactTicks(): number {
    const s = this.style;
    return Math.max(1, Math.round((s.reactMs * (1 + (this.random() * 2 - 1) * s.jitter)) / TICK_MS));
  }

  /** Called once per simulation tick, before the sim steps. */
  think(sim: FightSim): void {
    if (!sim.live || sim.tick < this.nextThink) return;
    const me = sim.side(this.id);
    if (!me) return;
    const foe = sim.foe(me);
    const want = this.decide(sim, me, foe);
    const at = sim.tick + this.reactTicks;
    for (const b of [...this.held]) {
      if (!want.has(b)) {
        sim.queueInput(this.id, b, false, at);
        this.held.delete(b);
      }
    }
    for (const b of want) {
      if (!this.held.has(b)) {
        sim.queueInput(this.id, b, true, at);
        this.held.add(b);
      }
    }
    // Decide a few times per reaction time, so a slow bot is late but not jerky.
    this.nextThink = sim.tick + Math.max(4, Math.round(this.style.reactMs / TICK_MS / 3));
  }

  private decide(sim: FightSim, me: Fighter, foe: Fighter): Set<FightButton> {
    const r = this.random;
    const s = this.style;
    const want = new Set<FightButton>();
    const dist = Math.abs(foe.x - me.x);
    const toward: FightButton = foe.x > me.x ? 'right' : 'left';
    const away: FightButton = toward === 'right' ? 'left' : 'right';

    // Keep holding a charge / channel ability until its time is up.
    if (this.hold) {
      if (sim.tick < this.hold.untilTick) {
        want.add(this.hold.button);
        return want;
      }
      this.hold = null;
    }

    // 1. Defend: an attack or a shot coming at it.
    const foeAttacking = foe.state === 'attack' && ATTACK_POSES.has(foe.pose) && dist < 230;
    const shotIncoming = sim.projectileFrames().some((p) => p.owner === foe.key && Math.abs(p.x - me.x) < 260 && Math.sign(me.x - p.x) === p.dir);
    if ((foeAttacking || shotIncoming) && r() < s.block) {
      want.add('block');
      if (this.level === 'hard' && foe.move === 'lowKick') want.add('down');
      this.foeWasAttacking = foeAttacking;
      return want;
    }

    // 2. Abilities.
    const slot = this.pickAbility(sim, me, foe, dist);
    if (slot !== null) {
      const a = this.kit[slot]!;
      const button = `ab${slot}` as FightButton;
      if (a.activation === 'charge' || a.activation === 'channel') {
        const secs = a.activation === 'charge' ? 0.7 + r() * 0.8 : 1 + r();
        this.hold = { button, untilTick: sim.tick + Math.round((secs * 1000) / TICK_MS) };
      }
      want.add(button);
      return want;
    }

    // 3. Move and attack.
    const inRange = dist < STRIKE_RANGE;
    const punish = this.level === 'hard' && this.foeWasAttacking && foe.state === 'attack' && !ATTACK_POSES.has(foe.pose);
    this.foeWasAttacking = foe.state === 'attack';
    if (this.level === 'easy') {
      // Wanders about, jumps a lot, swings when close.
      if (sim.tick >= this.wanderUntil) {
        this.wander = r() < 0.55 ? (toward as 'left' | 'right') : r() < 0.5 ? (away as 'left' | 'right') : null;
        this.wanderUntil = sim.tick + Math.round((400 + r() * 900) / TICK_MS);
      }
      if (inRange && r() < s.aggression) this.attack(want, r, false);
      else if (this.wander) want.add(this.wander);
      if (r() < s.jump) want.add('up');
      return want;
    }

    if (punish && inRange) {
      want.add('kick');
      return want;
    }
    const ideal = this.level === 'hard' ? 115 : 120;
    if (dist > ideal + 25) {
      want.add(toward);
      if (r() < s.jump) want.add('up');
    } else if (inRange && r() < s.aggression) {
      this.attack(want, r, this.level === 'hard');
    } else if (dist < 90 || r() < (this.level === 'hard' ? 0.15 : 0.25)) {
      // Step back out of the opponent's reach for a moment.
      want.add(away);
    }
    return want;
  }

  private attack(want: Set<FightButton>, r: () => number, smart: boolean): void {
    const roll = r();
    if (roll < 0.42) want.add('punch');
    else if (roll < (smart ? 0.8 : 0.85)) want.add('kick');
    else {
      // Low kick trips (beats a standing block).
      want.add('down');
      want.add('kick');
    }
  }

  /** Which ability to use now, if any. */
  private pickAbility(sim: FightSim, me: Fighter, foe: Fighter, dist: number): number | null {
    const r = this.random;
    const ready = this.kit
      .map((a, i) => i)
      .filter((i) => {
        const a = this.kit[i]!;
        if (a.activation === 'passive') return false;
        if (me.spent[i]) return false;
        if (a.activation === 'toggle' && me.toggleStart[i]! >= 0) return false; // already on
        return (me.abilityReadyTick[i] ?? 0) <= sim.tick;
      });
    if (!ready.length) return null;
    const inRange = (i: number) => {
      const range = this.ranges[i]!;
      if (range === 'close') return dist < 200;
      if (range === 'far') return dist < 900;
      return true;
    };

    if (this.level === 'easy') {
      // Uses them at random as soon as they're ready (a few times a second at most).
      return r() < 0.25 ? ready[Math.floor(r() * ready.length)]! : null;
    }

    const usable = ready.filter((i) => {
      const a = this.kit[i]!;
      if (a.activation === 'ultimate') return this.level === 'normal' ? r() < 0.05 : false;
      if (this.ranges[i] === 'self') return heals(a) ? me.hp < 65 : dist < 450;
      return inRange(i);
    });

    if (this.level === 'normal') {
      return usable.length && r() < 0.35 ? usable[Math.floor(r() * usable.length)]! : null;
    }

    // Hard: finish a combo first, then set one up, then the ultimate at a good moment.
    for (const c of this.combos) {
      if (usable.includes(c.b) && foe.statuses.size > 0 && r() < 0.8) return c.b;
    }
    for (const c of this.combos) {
      if (usable.includes(c.a) && ready.includes(c.b) && r() < 0.6) return c.a;
    }
    const ult = ready.find((i) => this.kit[i]!.activation === 'ultimate');
    if (ult !== undefined && inRange(ult) && (foe.hp < 40 || me.hp < 35)) return ult;
    // Heals when hurt; other abilities when they'd land, not all at once.
    const heal = usable.find((i) => heals(this.kit[i]!));
    if (heal !== undefined && me.hp < 50) return heal;
    return usable.length && r() < 0.3 ? usable[Math.floor(r() * usable.length)]! : null;
  }
}
