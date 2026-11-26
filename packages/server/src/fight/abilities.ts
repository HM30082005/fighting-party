/**
 * Stage 8 ability engine: runs abilities inside a FightSim.
 *
 * Each building block of the catalogue is a small piece of code here; an ability is just its
 * list of blocks with numbers, played in order (or later, with a delay). Everything is driven
 * by the sim's tick and seeded dice, so fights stay deterministic.
 *
 * How the blocks fit together:
 *  - delivery blocks (strike, projectile, beam, burst...) have to connect. The ability's rider
 *    blocks (debuffs, statuses, knock-ups...) are put on the opponent when the delivery first
 *    connects and isn't blocked.
 *  - with no delivery, riders reach the opponent by the ability's target (straight on, a plain
 *    projectile, an area around you, an area where they stand...).
 *  - self blocks apply to you, world blocks put something in the arena.
 */
import {
  ARENA_WIDTH,
  EFFECT_SPECS,
  FIGHT_TICK_HZ,
  GOOD_STATUSES,
  STATUSES,
  type Ability,
  type ArenaFx,
  type CastCallout,
  type Condition,
  type Effect,
  type EntityFrame,
  type EntityKind,
  type PhoneFx,
  type ProjectileFrame,
  type StatusName,
  type TriggerKind,
} from '@fp/shared';
import { LIMITS, MOVES, PHYS, type Fighter, type FightSim, type ModKey } from './FightSim.ts';

const HZ = FIGHT_TICK_HZ;
const sec = (s: number) => Math.max(1, Math.round(s * HZ));

/** The stage 4 placeholder fireball, used when a test only gives a cooldown. */
export function fireballFor(cooldown: number): Ability {
  return {
    name: 'Fireball',
    hint: { type: 'projectile', vague: 'Something flies' },
    activation: 'tap',
    target: 'projectile',
    cooldown,
    effects: [{ kind: 'projectile', damage: 12, speed: 7, path: 'straight', size: 26 }],
  };
}

export interface Projectile {
  id: number;
  owner: 'a' | 'b';
  x: number;
  alt: number;
  vx: number;
  valt: number;
  size: number;
  damage: number;
  path: string;
  kind: 'shot' | 'drop';
  riders: Effect[];
  ability: Ability | null;
  slot: number | null;
  power: number;
  born: number;
  bounces: number;
  returning: boolean;
  done: boolean;
  color: string;
  name: string;
}

interface Entity {
  id: number;
  kind: EntityKind;
  owner: 'a' | 'b';
  x: number;
  alt: number;
  w: number;
  h: number;
  dir: 1 | -1;
  born: number;
  until: number;
  color: string;
  status?: StatusName;
  damage: number;
  /** Per second, for zones and clouds. */
  dps: number;
  hp: number;
  /** Seconds (root time for traps, fire rate for turrets). */
  extra: number;
  next: number;
  riders: Effect[];
  ability: Ability | null;
  slot: number | null;
  power: number;
  landed: boolean;
  /** Wall: which side of it the opponent must stay on. */
  side: 1 | -1;
  /** Last attack (move start tick) that hit this summon, so one swing hits it once. */
  lastHitBy: number;
  /** AI art key of the ability that made it (stage 9). */
  art?: string;
}

interface Scheduled {
  at: number;
  run: () => void;
}

const SUMMONS: EntityKind[] = ['minion', 'turret', 'decoy'];
const ZONES: EntityKind[] = ['hazard', 'healZone', 'trap', 'wall', 'bomb', 'cloud'];

/** Debuff-type mods (cleanse removes them; everything else is a buff). */
const BAD_MODS: ModKey[] = ['heavy', 'disarm', 'cooldownUp', 'shrinkFoe', 'slippery', 'sleep', 'fear', 'taunt', 'timeStop', 'gravityFlip', 'scrambled', 'flipDpad'];
const HARD_MODS: ModKey[] = ['sleep', 'timeStop'];

/** Which status each simple debuff block gives, and which number is its strength. */
const DEBUFF_STATUS: Partial<Record<string, [StatusName, string | null]>> = {
  slow: ['Slowed', 'pct'], weaken: ['Weakened', 'pct'], vulnerable: ['Vulnerable', 'pct'],
  silence: ['Silenced', null], root: ['Rooted', null], mark: ['Marked', 'bonus'], confuse: ['Confused', null],
  drunk: ['Drunk', null], stinky: ['Stinky', 'dps'], stun: ['Stunned', null], freeze: ['Frozen', null],
};
const DEBUFF_MOD: Partial<Record<string, [ModKey, string | null]>> = {
  heavy: ['heavy', null], disarm: ['disarm', null], cooldownUp: ['cooldownUp', 'pct'], shrinkFoe: ['shrinkFoe', 'pct'],
  slippery: ['slippery', null], sleep: ['sleep', null], fear: ['fear', null], taunt: ['taunt', null],
  timeStop: ['timeStop', null], gravityFlip: ['gravityFlip', null],
};
const BUFF_MOD: Partial<Record<string, [ModKey, string | null]>> = {
  damageUp: ['damageUp', 'pct'], attackSpeed: ['attackSpeed', 'pct'], moveSpeed: ['moveSpeed', 'pct'],
  jumpUp: ['jumpUp', 'pct'], grow: ['grow', 'pct'], shrink: ['shrink', 'pct'], cooldownDown: ['cooldownDown', 'pct'],
  crit: ['crit', 'chance'], nextHitDouble: ['nextHitDouble', null], rage: ['rage', 'pct'], stealth: ['stealth', null],
  knockbackImmune: ['knockbackImmune', null], blockBoost: ['blockBoost', 'pct'], invulnerable: ['invulnerable', null],
  reflect: ['reflect', null], dodge: ['dodge', 'chance'], armor: ['armor', null], thorns: ['thorns', 'pct'],
  regen: ['regen', 'hps'], lifesteal: ['lifesteal', 'pct'], intangible: ['intangible', null],
  speedBurst: ['moveSpeed', 'pct'], hover: ['hover', null],
};
/** Default strength of a status put on by applyStatus. */
const STATUS_POWER: Partial<Record<StatusName, number>> = {
  Burning: 2, Poisoned: 2, Stinky: 2, Shocked: 1, Slowed: 30, Weakened: 30, Vulnerable: 30, Marked: 8, Hyped: 20, Enraged: 25,
};

export class AbilityEngine {
  projectiles: Projectile[] = [];
  entities: Entity[] = [];
  arena: { kind: ArenaFx['kind']; until: number; dir: 1 | -1 } | null = null;
  private scheduled: Scheduled[] = [];
  private callouts: CastCallout[] = [];
  private nextId = 1;
  private depth = 0;
  /** Art key of the ability running now, so what it puts in the arena carries its AI art. */
  private curArt: string | undefined = undefined;
  private phoneId = 0;

  constructor(private readonly sim: FightSim) {}

  private get tick() {
    return this.sim.tick;
  }

  // ------------------------------------------------------------- buttons

  /** Can this slot's button do something right now? */
  canPress(f: Fighter, slot: number): boolean {
    const a = f.kit[slot];
    if (!a || a.activation === 'passive' || f.hold) return false;
    if (a.activation === 'toggle' && f.toggleStart[slot]! >= 0) return true;
    if (a.activation === 'ultimate' && f.spent[slot]) return false;
    return f.abilityReadyTick[slot]! <= this.tick;
  }

  /**
   * The button was pressed and the fighter is free. Returns true if the ability plays the cast
   * pose (tap, charge, ultimate), false for toggles and channels, which don't lock you.
   */
  press(f: Fighter, slot: number): boolean {
    const a = f.kit[slot]!;
    f.castExtra = 0;
    this.sim.tickCasts.push({ side: f.key, slot });
    switch (a.activation) {
      case 'toggle':
        if (f.toggleStart[slot]! >= 0) {
          this.toggleOff(f, slot);
          return false;
        }
        f.toggleStart[slot] = this.tick;
        this.run(f, a, 0.3, slot, {});
        return false;
      case 'channel':
        f.hold = { slot, kind: 'channel', start: this.tick, nextPulse: this.tick };
        return false;
      case 'charge':
        f.hold = { slot, kind: 'charge', start: this.tick, nextPulse: 0 };
        this.startCooldown(f, slot);
        f.pendingCast = null;
        return true;
      default:
        if (a.activation === 'ultimate') f.spent[slot] = true;
        this.startCooldown(f, slot);
        f.pendingCast = { slot, power: 1 };
        return true;
    }
  }

  /** Wind-up over: the ability goes off. */
  fireSlot(f: Fighter, slot: number, power: number): void {
    const a = f.kit[slot];
    if (a) this.run(f, a, power, slot, {});
  }

  startCooldown(f: Fighter, slot: number): void {
    const a = f.kit[slot];
    if (!a) return;
    if (a.activation === 'ultimate') {
      f.abilityReadyTick[slot] = Number.MAX_SAFE_INTEGER;
      return;
    }
    f.abilityReadyTick[slot] = this.tick + Math.round(a.cooldown * this.sim.stats(f).cdMul * HZ);
  }

  private toggleOff(f: Fighter, slot: number): void {
    f.toggleStart[slot] = -1;
    this.startCooldown(f, slot);
  }

  /** Let go of a charge or channel (interrupted or finished). */
  endHold(f: Fighter): void {
    const h = f.hold;
    if (!h) return;
    f.hold = null;
    if (h.kind === 'channel') this.startCooldown(f, h.slot);
  }

  // ---------------------------------------------------------------- tick

  /** Once per tick before fighters move: statuses, burns, zones, summons, passives. */
  preTick(): void {
    const t = this.tick;
    const { a, b } = this.sim;
    for (const f of [a, b]) this.tickFighter(f);

    // Delayed effects.
    if (this.scheduled.length) {
      const due = this.scheduled.filter((s) => s.at <= t);
      if (due.length) {
        this.scheduled = this.scheduled.filter((s) => s.at > t);
        for (const s of due) if (this.sim.live) s.run();
      }
    }
    this.tickEntities();
    if (this.arena && this.arena.until <= t) this.arena = null;
  }

  private tickFighter(f: Fighter): void {
    const t = this.tick;
    const sim = this.sim;
    // Statuses and mods wear off.
    for (const [s, st] of f.statuses) {
      if (st.until <= t) {
        f.statuses.delete(s);
        if (s === 'Stunned') f.ccImmuneUntil = Math.max(f.ccImmuneUntil, t + LIMITS.ccImmuneTicks);
        if (s === 'Shielded') f.shield = 0;
      }
    }
    if (f.mods.length) f.mods = f.mods.filter((m) => m.until > t);
    if (f.phoneFx && f.phoneFx.until <= t) f.phoneFx = null;
    if (f.counter && f.counter.until < t) f.counter = null;

    // The control cap: nobody is locked out more than 2 s in any 5 s.
    const st = sim.stats(f);
    const locked = f.hp > 0 && (!st.canAct || (f.state === 'hitstun' && f.abilityStun));
    const i = t % LIMITS.ccWindowTicks;
    f.ccCount -= f.ccWindow[i]!;
    f.ccWindow[i] = locked ? 1 : 0;
    f.ccCount += f.ccWindow[i]!;
    if (locked && f.ccCount >= LIMITS.ccMaxTicks) this.breakControl(f);

    // Once a second: burns, poison, stink, regen.
    if ((t - sim.fightStartTick) % HZ === 0 && f.hp > 0) {
      for (const s of ['Burning', 'Poisoned', 'Shocked', 'Stinky'] as StatusName[]) {
        const st2 = f.statuses.get(s);
        if (!st2) continue;
        const by = st2.from === 'a' ? sim.a : sim.b;
        sim.hit(by, f, { damage: Math.max(1, Math.round(st2.power || STATUS_POWER[s] || 1)), name: s.toLowerCase(), kind: 'pure', raw: true, ability: true });
        if (s === 'Stinky') {
          const other = sim.foe(f);
          if (Math.abs(other.x - f.x) < 170 && other.hp > 0) sim.hit(f, other, { damage: Math.max(1, Math.round((st2.power || 2) / 2)), name: 'stink', kind: 'pure', raw: true, ability: true });
        }
      }
      const regen = sim.modValue(f, 'regen');
      if (regen > 0) sim.heal(f, regen);
    }

    // Channels keep pulsing while held.
    if (f.hold?.kind === 'channel') {
      const h = f.hold;
      const held = f.held.has(`ab${h.slot}` as 'ab0');
      if (!held || t - h.start >= 3 * HZ || !st.canCast || f.state !== 'free') this.endHold(f);
      else if (t >= h.nextPulse) {
        this.run(f, f.kit[h.slot]!, 0.35, h.slot, { pulse: t !== h.start });
        h.nextPulse = t + 30;
      }
    }
    // Toggles pulse every second and drain 1 HP a second.
    for (let s = 0; s < f.kit.length; s++) {
      const start = f.toggleStart[s]!;
      if (start < 0) continue;
      if (!st.canCast || t - start >= 8 * HZ || f.hp <= 1) {
        this.toggleOff(f, s);
        continue;
      }
      if ((t - start) % HZ === 0 && t > start) {
        f.hp = Math.max(1, f.hp - 1);
        this.run(f, f.kit[s]!, 0.3, s, { pulse: true });
      }
    }
    // "Every N seconds" passives.
    f.kit.forEach((k, s) => {
      if (k.activation !== 'passive' || k.trigger?.on !== 'every') return;
      if (t - sim.fightStartTick >= f.everyNext[s]!) {
        f.everyNext[s] = t - sim.fightStartTick + sec(k.trigger.value ?? 8);
        if (st.canCast && f.hp > 0) this.firePassive(f, s);
      }
    });
  }

  /** Hit the control cap: every lock comes off, and a short immunity follows. */
  private breakControl(f: Fighter): void {
    for (const s of ['Stunned', 'Frozen'] as StatusName[]) f.statuses.delete(s);
    f.mods = f.mods.filter((m) => !HARD_MODS.includes(m.key));
    if (f.state === 'hitstun' && f.abilityStun) {
      f.stun = 0;
      f.abilityStun = false;
      if (f.alt === 0) this.sim.setState(f, 'free');
    }
    f.ccImmuneUntil = this.tick + LIMITS.ccImmuneTicks;
    this.sim.pushFx({ kind: 'immune', x: f.x, alt: f.alt + 230, damage: 0, move: 'break free', victim: f.key });
  }

  /** May an ability stun this fighter right now? */
  allowStun(f: Fighter, fromAbility: boolean): boolean {
    if (!fromAbility) return true;
    return f.ccImmuneUntil <= this.tick && f.ccCount < LIMITS.ccMaxTicks;
  }

  /** Ticks of hard control this fighter can still take (0 = immune now). */
  private ccBudget(f: Fighter): number {
    if (f.ccImmuneUntil > this.tick) return 0;
    return Math.max(0, LIMITS.ccMaxTicks - f.ccCount);
  }

  // --------------------------------------------------------- triggers

  trigger(f: Fighter, on: TriggerKind, status?: StatusName): void {
    if (!this.sim.live || f.hp <= 0) return;
    f.kit.forEach((k, s) => {
      if (k.activation !== 'passive' || k.trigger?.on !== on) return;
      if (on === 'onStatus' && k.trigger.status && k.trigger.status !== status) return;
      if (f.abilityReadyTick[s]! > this.tick) return;
      this.firePassive(f, s);
    });
  }

  private firePassive(f: Fighter, slot: number): void {
    if (this.depth >= LIMITS.maxPassiveDepth || !this.sim.stats(f).canCast) return;
    const a = f.kit[slot]!;
    this.startCooldown(f, slot);
    this.sim.tickCasts.push({ side: f.key, slot });
    this.run(f, a, 1, slot, { passive: true });
  }

  /** HP went down: "below X% HP" passives. */
  hpChanged(f: Fighter): void {
    f.kit.forEach((k, s) => {
      if (k.activation !== 'passive' || k.trigger?.on !== 'belowHp' || f.belowFired[s]) return;
      if ((f.hp / f.maxHp) * 100 < (k.trigger.value ?? 30) && f.hp > 0) {
        f.belowFired[s] = true;
        this.firePassive(f, s);
      }
    });
  }

  landed(f: Fighter): void {
    if (f.pound) {
      const p = f.pound;
      f.pound = null;
      this.areaHit(f, f.x, p.radius, p.damage, 'ground pound', p.ability, p.slot, this.ridersOf(p.ability), 1);
      this.addEntity({ kind: 'slam', owner: f.key, x: f.x, alt: 0, w: p.radius, h: 40, life: 20, color: p.ability.color ?? '' });
    }
    this.trigger(f, 'onLand');
  }

  doRevive(f: Fighter): void {
    const hp = f.revive;
    f.revive = 0;
    f.hp = hp;
    for (const s of [...f.statuses.keys()]) if (!GOOD_STATUSES.includes(s)) f.statuses.delete(s);
    f.mods = f.mods.filter((m) => !BAD_MODS.includes(m.key));
    this.sim.pushFx({ kind: 'heal', x: f.x, alt: f.alt + 200, damage: hp, move: 'revive', victim: f.key });
    this.callouts.push({ side: f.key, name: 'Revived!', color: '', passive: true });
  }

  // ------------------------------------------------------------ running

  private ridersOf(a: Ability): Effect[] {
    return a.effects.filter((e) => EFFECT_SPECS[e.kind].role === 'rider');
  }

  /** Runs one ability for `src` at a power (1 = normal; charge goes 0.5-1.5; pulses 0.3). */
  run(src: Fighter, a: Ability, power: number, slot: number | null, o: { passive?: boolean; pulse?: boolean; copy?: boolean }): void {
    const sim = this.sim;
    if (!sim.live || src.hp <= 0 || this.depth > LIMITS.maxPassiveDepth) return;
    const foe = sim.foe(src);
    this.depth++;
    const prevArt = this.curArt;
    this.curArt = a.art;
    try {
      let note: string | undefined;
      if (!o.copy) src.lastAbility = a;
      if (!o.pulse && a.cost) {
        if (a.cost.hp) src.hp = Math.max(1, src.hp - a.cost.hp);
        if (a.cost.status) this.applyStatus(src, a.cost.status, sec(a.cost.duration ?? 3), STATUS_POWER[a.cost.status] ?? 0, src);
      }
      // Roulette and gamble pick now; copycat runs the opponent's last ability.
      const list: { e: Effect; backfire: boolean }[] = [];
      for (const e of a.effects) {
        if (e.kind === 'roulette' && e.options?.length) {
          const pick = e.options[Math.floor(sim.rng() * e.options.length)]!;
          list.push({ e: { ...pick, delay: e.delay ?? pick.delay, if: e.if ?? pick.if }, backfire: false });
          note = 'roulette!';
        } else if (e.kind === 'gamble' && e.options?.[0]) {
          const win = sim.rng() < 0.5;
          list.push({ e: { ...e.options[0], delay: e.delay, if: e.if ?? e.options[0].if }, backfire: !win });
          note = win ? 'jackpot!' : 'backfired!';
        } else if (e.kind === 'copycat') {
          const last = foe.lastAbility;
          if (last && !last.effects.some((x) => x.kind === 'copycat')) {
            note = `copies ${last.name}`;
            this.later(e.delay, () => this.run(src, last, power * 0.8, slot, { copy: true }));
          } else note = 'nothing to copy';
        } else list.push({ e, backfire: false });
      }
      if (!o.pulse || o.passive) {
        this.callouts.push({ side: src.key, name: a.name, color: a.color ?? '', passive: !!o.passive, ...(note ? { note } : {}), ...(a.art ? { art: a.art } : {}) });
        if (!o.copy) this.trigger(foe, 'onFoeAbility');
      }

      const live = list.filter((x) => !x.backfire);
      const delivery = live.find((x) => EFFECT_SPECS[x.e.kind].role === 'delivery')?.e ?? null;
      const riders = live.filter((x) => EFFECT_SPECS[x.e.kind].role === 'rider').map((x) => x.e);
      // Riders with no delivery travel together by their delay.
      const riderGroups = new Map<number, Effect[]>();
      if (!delivery) for (const r of riders) riderGroups.set(r.delay ?? 0, [...(riderGroups.get(r.delay ?? 0) ?? []), r]);

      for (const { e, backfire } of list) {
        const role = EFFECT_SPECS[e.kind].role;
        if (backfire) {
          this.later(e.delay, () => this.backfire(src, e, power, a));
          continue;
        }
        if (role === 'rider') continue;
        this.later(e.delay, () => {
          if (!this.check(src, e.if)) return;
          if (role === 'self') this.applySelf(src, e, power, a);
          else if (role === 'world') this.spawnWorld(src, e, power, a, slot);
          else if (role === 'delivery') this.deliver(src, e, e === delivery ? riders : [], power, a, slot);
        });
      }
      for (const [delay, group] of riderGroups) this.later(delay, () => this.reach(src, group, power, a, slot));
    } finally {
      this.depth--;
      this.curArt = prevArt;
    }
  }

  /** Run now, or after `delay` seconds. */
  private later(delay: number | undefined, fn: () => void): void {
    if (!delay || delay <= 0) return fn();
    if (this.scheduled.length >= LIMITS.maxScheduled) return; // engine limit: drop it
    const depth = this.depth;
    const art = this.curArt;
    this.scheduled.push({
      at: this.tick + sec(delay),
      run: () => {
        this.depth = depth;
        this.curArt = art;
        try { fn(); } finally { this.depth = 0; this.curArt = undefined; }
      },
    });
  }

  /** Is the effect's condition true (seen from `src`)? */
  private check(src: Fighter, c: Condition | undefined, dst?: Fighter): boolean {
    if (!c) return true;
    const sim = this.sim;
    const foe = dst ?? sim.foe(src);
    switch (c.kind) {
      case 'foeHas': return !!c.status && sim.has(foe, c.status);
      case 'selfHas': return !!c.status && sim.has(src, c.status);
      case 'selfHpBelow': return (src.hp / src.maxHp) * 100 < (c.value ?? 30);
      case 'foeHpBelow': return (foe.hp / foe.maxHp) * 100 < (c.value ?? 30);
      case 'selfAirborne': return src.alt > 0;
      case 'foeAirborne': return foe.alt > 0;
      case 'chance': return sim.rng() * 100 < (c.value ?? 50);
    }
    return true;
  }

  /** A number from an effect, times power for "power" numbers (durations never past their limit). */
  private n(e: Effect, key: string, power = 1): number {
    const raw = Number(e[key] ?? 0);
    const p = EFFECT_SPECS[e.kind].params[key];
    if (!p || p.type !== 'num' || !p.power || power === 1) return raw;
    const v = raw * power;
    return p.unit === 's' ? Math.min(p.max, v) : v;
  }

  private dur(e: Effect, power: number, key = 'duration'): number {
    return sec(this.n(e, key, power));
  }

  // ----------------------------------------------------------- statuses

  applyStatus(dst: Fighter, s: StatusName, ticks: number, power: number, src: Fighter): void {
    const sim = this.sim;
    if (dst.hp <= 0 || !sim.live) return;
    const st = sim.stats(dst);
    if (src !== dst && (st.invulnerable || st.intangible) && !GOOD_STATUSES.includes(s)) return;
    const t = this.tick;
    const has = (x: StatusName) => dst.statuses.has(x);
    const fxAt = { x: dst.x, alt: dst.alt + 180, damage: 0, victim: dst.key };

    // Interactions between statuses.
    if ((s === 'Shocked' && has('Soaked')) || (s === 'Soaked' && has('Shocked'))) {
      dst.statuses.delete('Shocked');
      this.applyStatus(dst, 'Stunned', HZ, 0, src);
      sim.pushFx({ ...fxAt, kind: 'boom', move: 'zap!' });
      if (s === 'Shocked') return;
    }
    if ((s === 'Burning' && has('Soaked')) || (s === 'Soaked' && has('Burning'))) {
      dst.statuses.delete('Burning');
      dst.statuses.delete('Soaked');
      this.addEntity({ kind: 'steam', owner: dst.key, x: dst.x, alt: 0, w: 160, h: 260, life: 2 * HZ, color: '' });
      return;
    }
    if (s === 'Frozen' && has('Soaked')) ticks *= 2;
    if (s === 'Soaked' && has('Frozen')) {
      const fr = dst.statuses.get('Frozen')!;
      fr.until = Math.min(t + LIMITS.ccMaxTicks, fr.until + (fr.until - t));
    }
    if ((s === 'Burning' && has('Stinky')) || (s === 'Stinky' && has('Burning'))) {
      dst.statuses.delete('Burning');
      dst.statuses.delete('Stinky');
      sim.pushFx({ ...fxAt, kind: 'boom', move: 'kaboom!' });
      const other = sim.foe(dst);
      sim.hit(src, dst, { damage: 10, name: 'stink explosion', kind: 'pure', raw: true, ability: true });
      sim.hit(dst, other, { damage: 10, name: 'stink explosion', kind: 'pure', raw: true, ability: true });
      return;
    }
    if ((s === 'Confused' && has('Drunk')) || (s === 'Drunk' && has('Confused'))) {
      this.addMod(dst, 'scrambled', 1, HZ);
    }
    if ((s === 'Weakened' && has('Enraged')) || (s === 'Enraged' && has('Weakened'))) {
      dst.statuses.delete('Weakened');
      dst.statuses.delete('Enraged');
      return;
    }

    // Hard control goes through the cap.
    if (s === 'Stunned' || s === 'Frozen') {
      const budget = this.ccBudget(dst);
      if (budget < 6) {
        sim.pushFx({ ...fxAt, kind: 'immune', move: 'immune' });
        return;
      }
      ticks = Math.min(ticks, budget);
    }
    if (s === 'Silenced') {
      this.endHold(dst);
      dst.toggleStart.forEach((v, i) => v >= 0 && this.toggleOff(dst, i));
    }
    const old = dst.statuses.get(s);
    dst.statuses.set(s, {
      until: Math.max(old?.until ?? 0, t + ticks),
      power: Math.max(old?.power ?? 0, power || STATUS_POWER[s] || 0),
      from: src.key,
    });
    this.trigger(dst, 'onStatus', s);
  }

  addMod(f: Fighter, key: ModKey, value: number, ticks: number): void {
    if (HARD_MODS.includes(key)) {
      const budget = this.ccBudget(f);
      if (budget < 6) {
        this.sim.pushFx({ kind: 'immune', x: f.x, alt: f.alt + 180, damage: 0, move: 'immune', victim: f.key });
        return;
      }
      ticks = Math.min(ticks, budget);
      this.endHold(f);
    }
    const until = this.tick + ticks;
    f.mods = f.mods.filter((m) => m.key !== key || m.until > until || m.value > value);
    if (f.mods.length >= 40) f.mods.shift();
    f.mods.push({ key, value, until });
  }

  // ------------------------------------------------------------- effects

  private applySelf(src: Fighter, e: Effect, power: number, a: Ability): void {
    const sim = this.sim;
    const foe = sim.foe(src);
    const d = this.dur(e, power);
    const buff = BUFF_MOD[e.kind];
    if (buff) {
      this.addMod(src, buff[0], buff[1] ? this.n(e, buff[1], power) : 1, d);
      if (e.kind === 'hover' && src.alt === 0) { src.alt = 0.01; src.vy = 0; }
      return;
    }
    switch (e.kind) {
      case 'dash': {
        const dist = this.n(e, 'distance');
        src.slide = { vx: (src.face * dist) / 8, ticks: 8 };
        break;
      }
      case 'teleport': {
        let x: number;
        if (e.to === 'behindOpponent') x = foe.x - foe.face * 110;
        else if (e.to === 'corner') x = foe.x > ARENA_WIDTH / 2 ? PHYS.wallMargin + 20 : ARENA_WIDTH - PHYS.wallMargin - 20;
        else x = PHYS.wallMargin + sim.rng() * (ARENA_WIDTH - 2 * PHYS.wallMargin);
        if (x < PHYS.wallMargin || x > ARENA_WIDTH - PHYS.wallMargin) x = foe.x + foe.face * 110; // no room behind: in front
        src.x = Math.max(PHYS.wallMargin, Math.min(ARENA_WIDTH - PHYS.wallMargin, x));
        src.face = foe.x > src.x ? 1 : -1;
        this.addEntity({ kind: 'burst', owner: src.key, x: src.x, alt: 100, w: 70, h: 0, life: 12, color: a.color ?? '' });
        break;
      }
      case 'superJump':
        src.vy = PHYS.jumpVy * this.n(e, 'power', power) * (sim.stats(src).gravity < 0 ? -1 : 1);
        if (src.alt === 0) src.alt = 0.01;
        break;
      case 'airJump':
        this.addMod(src, 'airJump', this.n(e, 'count', power), d);
        break;
      case 'swap': {
        const x = src.x;
        src.x = foe.x;
        foe.x = x;
        src.face = foe.x > src.x ? 1 : -1;
        break;
      }
      case 'shield':
        src.shield = Math.min(40, src.shield + this.n(e, 'amount', power));
        this.applyStatus(src, 'Shielded', d, 0, src);
        break;
      case 'heal':
        sim.heal(src, this.n(e, 'amount', power));
        break;
      case 'cleanse':
        if (e.who !== 'opponent') this.cleanse(src, 'bad');
        if (e.who !== 'self') this.cleanse(foe, 'all');
        break;
      case 'revive':
        src.revive = Math.max(src.revive, Math.round(this.n(e, 'hp', power)));
        break;
      case 'hyped':
        this.applyStatus(src, 'Hyped', d, this.n(e, 'pct', power), src);
        break;
      case 'transform':
        this.addMod(src, e.form === 'giant' ? 'giant' : e.form === 'tiny' ? 'tiny' : 'alt', 1, d);
        break;
      case 'hpSwap': {
        const max = this.n(e, 'max', power);
        const pa = src.hp / src.maxHp;
        const pb = foe.hp / foe.maxHp;
        const wantA = Math.round(pb * src.maxHp);
        const wantB = Math.round(pa * foe.maxHp);
        src.hp = Math.max(1, Math.round(src.hp + Math.max(-max, Math.min(max, wantA - src.hp))));
        foe.hp = Math.max(1, Math.round(foe.hp + Math.max(-max, Math.min(max, wantB - foe.hp))));
        sim.pushFx({ kind: 'boom', x: (src.x + foe.x) / 2, alt: 200, damage: 0, move: 'swap!', victim: foe.key });
        this.hpChanged(src);
        this.hpChanged(foe);
        break;
      }
    }
  }

  private cleanse(f: Fighter, which: 'bad' | 'all'): void {
    for (const s of [...f.statuses.keys()]) if (which === 'all' || !GOOD_STATUSES.includes(s)) f.statuses.delete(s);
    if (which === 'all') {
      f.mods = [];
      f.shield = 0;
    } else f.mods = f.mods.filter((m) => !BAD_MODS.includes(m.key));
  }

  /** Puts the rider effects on `dst` (the delivery already connected, or they reached them). */
  applyRiders(src: Fighter, dst: Fighter, riders: Effect[], power: number, a: Ability | null, slot: number | null): void {
    for (const e of riders) if (this.check(src, e.if, dst)) this.applyRider(src, dst, e, power, a, slot);
  }

  private applyRider(src: Fighter, dst: Fighter, e: Effect, power: number, a: Ability | null, slot: number | null): void {
    const sim = this.sim;
    if (dst.hp <= 0) return;
    const d = this.dur(e, power);
    const name = a?.name ?? e.kind;
    const st = DEBUFF_STATUS[e.kind];
    if (st) {
      this.applyStatus(dst, st[0], d, st[1] ? this.n(e, st[1], power) : 0, src);
      return;
    }
    const md = DEBUFF_MOD[e.kind];
    if (md) {
      const dsts = sim.stats(dst);
      if (dsts.invulnerable || dsts.intangible) return;
      this.addMod(dst, md[0], md[1] ? this.n(e, md[1], power) : 1, d);
      if (e.kind === 'gravityFlip' && dst.alt === 0) { dst.alt = 0.01; dst.vy = 4; }
      if (e.kind === 'sleep') this.sim.setState(dst, dst.state === 'attack' ? 'free' : dst.state);
      return;
    }
    const away = (Math.sign(dst.x - src.x) || src.face) as 1 | -1;
    switch (e.kind) {
      case 'dot':
        this.applyStatus(dst, e.status as StatusName, d, this.n(e, 'dps', power), src);
        break;
      case 'execute': {
        let dmg = this.n(e, 'damage', power);
        if (dst.hp / dst.maxHp < 0.25) dmg *= 1 + this.n(e, 'bonus', power) / 100;
        sim.hit(src, dst, { damage: dmg, name, kind: 'pure', ability: true, slot });
        break;
      }
      case 'percentDamage':
        sim.hit(src, dst, { damage: Math.max(1, (dst.hp * this.n(e, 'pct', power)) / 100), name, kind: 'pure', raw: true, ability: true, slot });
        break;
      case 'recoil': {
        const res = sim.hit(src, dst, { damage: this.n(e, 'damage', power), name, kind: 'pure', ability: true, slot });
        if (res && res.damage > 0) sim.hit(src, src, { damage: Math.max(1, (res.damage * Number(e.selfPct)) / 100), name: 'recoil', kind: 'pure', raw: true });
        break;
      }
      case 'wallBounce':
        if (sim.stats(dst).kbImmune) break;
        dst.wallBounce = { damage: this.n(e, 'damage', power), until: this.tick + 40, by: src.key };
        dst.slide = { vx: away * 26, ticks: 16 };
        if (this.allowStun(dst, true)) { sim.setState(dst, 'hitstun'); dst.stun = 22; dst.abilityStun = true; }
        break;
      case 'pull': case 'push': {
        if (sim.stats(dst).kbImmune) break;
        let dist = this.n(e, 'strength', power);
        const dir = e.kind === 'push' ? away : (-away as 1 | -1);
        if (e.kind === 'pull') dist = Math.min(dist, Math.max(0, Math.abs(dst.x - src.x) - PHYS.minGap - 4));
        if (dist > 0) dst.slide = { vx: (dir * dist) / 10, ticks: 10 };
        break;
      }
      case 'knockUp': {
        const dmg = this.n(e, 'damage', power);
        if (dmg > 0) sim.hit(src, dst, { damage: dmg, name, kind: 'pure', ability: true, slot });
        if (dst.hp > 0 && this.allowStun(dst, true) && !sim.stats(dst).kbImmune) {
          const h = Math.min(PHYS.ceiling, this.n(e, 'height', power));
          dst.vy = Math.sqrt(2 * PHYS.gravity * h);
          dst.alt = Math.max(dst.alt, 0.01);
          sim.setState(dst, 'hitstun');
          dst.stun = 12;
          dst.abilityStun = true;
        }
        break;
      }
      case 'applyStatus': {
        const s = e.status as StatusName;
        const target = e.on === 'self' ? src : dst;
        this.applyStatus(target, s, d, STATUS_POWER[s] ?? 0, src);
        break;
      }
    }
  }

  /** Riders with no attack to carry them reach the opponent by the ability's target. */
  private reach(src: Fighter, riders: Effect[], power: number, a: Ability, slot: number | null): void {
    const sim = this.sim;
    const foe = sim.foe(src);
    const color = a.color ?? '';
    switch (a.target) {
      case 'projectile':
        this.spawnProjectile(src, { damage: 0, speed: 8, path: 'straight', size: 18, riders, ability: a, slot, power, name: a.name });
        return;
      case 'areaSelf': {
        const r = 200;
        this.addEntity({ kind: 'burst', owner: src.key, x: src.x, alt: 60, w: r, h: 0, life: 18, color });
        if (Math.abs(foe.x - src.x) <= r + sim.halfWidth(foe) && foe.alt <= r && this.reachable(foe)) this.applyRiders(src, foe, riders, power, a, slot);
        return;
      }
      case 'areaOpponent': {
        const m = this.addEntity({ kind: 'marker', owner: src.key, x: foe.x, alt: 0, w: 110, h: 0, life: 24, color });
        if (m) { m.riders = riders; m.ability = a; m.slot = slot; m.power = power; }
        return;
      }
      default:
        if (this.reachable(foe)) this.applyRiders(src, foe, riders, power, a, slot);
    }
  }

  /** Can something reach this fighter at all (not invulnerable, intangible or lying down)? */
  private reachable(f: Fighter): boolean {
    const st = this.sim.stats(f);
    if (st.invulnerable || st.intangible) {
      this.sim.pushFx({ kind: 'immune', x: f.x, alt: f.alt + 180, damage: 0, move: 'immune', victim: f.key });
      return false;
    }
    return f.hp > 0 && f.state !== 'ko';
  }

  private deliver(src: Fighter, e: Effect, riders: Effect[], power: number, a: Ability, slot: number | null): void {
    const sim = this.sim;
    const foe = sim.foe(src);
    const color = a.color ?? '';
    const sc = sim.stats(src).scale;
    switch (e.kind) {
      case 'strike': {
        const reach = this.n(e, 'reach') * sc;
        this.addEntity({ kind: 'burst', owner: src.key, x: src.x + src.face * reach * 0.6, alt: 120, w: Math.max(40, reach * 0.4), h: 0, life: 10, color });
        this.hitSummonsInBox(src, src.x + src.face * 10, src.x + src.face * reach, this.n(e, 'damage', power));
        const c = sim.boxContact(src, foe, 10, reach, 30, 210 * sc);
        if (c) this.landHit(src, foe, { damage: this.n(e, 'damage', power), name: a.name, kind: 'melee', hitstun: 20, blockstun: 12, push: 11, ability: true, slot, x: c.x, alt: c.alt }, riders, power, a, slot);
        break;
      }
      case 'projectile':
        this.spawnProjectile(src, {
          damage: this.n(e, 'damage', power), speed: Number(e.speed), path: String(e.path), size: Number(e.size),
          riders, ability: a, slot, power, name: a.name,
        });
        break;
      case 'beam': {
        const ticks = this.dur(e, power);
        src.castExtra = ticks;
        const b = this.addEntity({ kind: 'beam', owner: src.key, x: src.x, alt: 120, w: ARENA_WIDTH, h: 40 * sc, life: ticks, color });
        if (b) { b.dps = this.n(e, 'dps', power); b.riders = riders; b.ability = a; b.slot = slot; b.power = power; b.dir = src.face; }
        break;
      }
      case 'burst': {
        const r = this.n(e, 'radius', power);
        const cx = e.at === 'opponent' ? foe.x : src.x;
        this.addEntity({ kind: 'burst', owner: src.key, x: cx, alt: 40, w: r, h: 0, life: 18, color });
        this.areaHit(src, cx, r, this.n(e, 'damage', power), a.name, a, slot, riders, power);
        break;
      }
      case 'multiHit': {
        const hits = Math.round(this.n(e, 'hits', power));
        const reach = this.n(e, 'reach') * sc;
        src.castExtra = hits * 6;
        let landed = false;
        for (let i = 0; i < hits; i++) {
          const go = () => {
            if (src.state !== 'attack' || src.move !== 'cast' || !sim.live) return;
            this.addEntity({ kind: 'burst', owner: src.key, x: src.x + src.face * reach * 0.6, alt: 110 + (i % 2) * 40, w: 30, h: 0, life: 6, color });
            const c = sim.boxContact(src, foe, 10, reach, 30, 210 * sc);
            if (!c) return;
            const res = sim.hit(src, foe, { damage: this.n(e, 'damage', power), name: a.name, kind: 'melee', hitstun: 12, blockstun: 8, push: 2, ability: true, slot, x: c.x, alt: c.alt });
            if (res && !res.blocked && !landed) {
              landed = true;
              this.applyRiders(src, foe, riders, power, a, slot);
            }
          };
          if (i === 0) go();
          else this.scheduled.push({ at: this.tick + i * 6, run: go });
        }
        break;
      }
      case 'bomb': {
        const x = e.at === 'opponent' ? foe.x : src.x;
        const b = this.addEntity({ kind: 'bomb', owner: src.key, x, alt: 0, w: this.n(e, 'radius', power), h: 0, life: sec(Number(e.fuse)), color });
        if (b) { b.damage = this.n(e, 'damage', power); b.riders = riders; b.ability = a; b.slot = slot; b.power = power; }
        break;
      }
      case 'counter':
        src.counter = { until: this.tick + this.dur(e, power, 'window'), damage: this.n(e, 'damage', power), ability: { ...a, effects: riders }, slot };
        this.addEntity({ kind: 'counter', owner: src.key, x: src.x, alt: 0, w: 60, h: 0, life: this.dur(e, power, 'window'), color });
        break;
      case 'groundPound':
        src.pound = { damage: this.n(e, 'damage', power), radius: this.n(e, 'radius', power), ability: { ...a, effects: riders }, slot };
        if (src.alt > 0) src.vy = -30 * (sim.stats(src).gravity < 0 ? -1 : 1);
        else { src.alt = 0.01; src.vy = 13; }
        break;
      case 'grab': {
        const c = sim.boxContact(src, foe, 0, 125 * sc, 20, 200 * sc);
        if (c && foe.alt === 0) {
          this.landHit(src, foe, { damage: this.n(e, 'damage', power), name: a.name, kind: 'melee', unblockable: true, knockdown: true, push: Number(e.throw) / 5, ability: true, slot, x: c.x, alt: c.alt }, riders, power, a, slot);
        }
        break;
      }
    }
  }

  private landHit(src: Fighter, dst: Fighter, h: Parameters<FightSim['hit']>[2], riders: Effect[], power: number, a: Ability, slot: number | null): void {
    const res = this.sim.hit(src, dst, h);
    if (res && !res.blocked && riders.length) this.applyRiders(src, dst, riders, power, a, slot);
  }

  /** Everything within r of x (the opponent and their summons). */
  private areaHit(src: Fighter, x: number, r: number, damage: number, name: string, a: Ability | null, slot: number | null, riders: Effect[], power: number): void {
    const sim = this.sim;
    const foe = sim.foe(src);
    for (const s of this.entities) {
      if (s.owner !== src.key && SUMMONS.includes(s.kind) && Math.abs(s.x - x) <= r) this.damageSummon(s, damage);
    }
    if (Math.abs(foe.x - x) <= r + sim.halfWidth(foe) && foe.alt <= r) {
      const res = sim.hit(src, foe, { damage, name, kind: 'area', hitstun: 20, blockstun: 12, push: 12, ability: true, slot, x: foe.x, alt: foe.alt + 100 });
      if (res && !res.blocked && riders.length && a) this.applyRiders(src, foe, riders, power, a, slot);
    }
  }

  /** "Backfires on you": everything meant for the opponent lands on you and the other way round. */
  private backfire(src: Fighter, e: Effect, power: number, a: Ability): void {
    const sim = this.sim;
    const foe = sim.foe(src);
    const role = EFFECT_SPECS[e.kind].role;
    if (role === 'self') this.applySelf(foe, e, power, a);
    else if (role === 'rider') this.applyRider(foe, src, e, power, a, null);
    else if (role === 'world') this.spawnWorld(foe, e, power, a, null);
    else {
      const dmg = Number(e.damage ?? 0) || Number(e.dps ?? 0) * Number(e.duration ?? 1) || Number(e.hits ?? 1) * 3;
      sim.hit(src, src, { damage: Math.min(25, dmg), name: 'backfire', kind: 'pure', raw: true, ability: true, x: src.x, alt: src.alt + 120 });
    }
  }

  counterStrike(owner: Fighter, attacker: Fighter, c: NonNullable<Fighter['counter']>): void {
    const res = this.sim.hit(owner, attacker, { damage: c.damage, name: c.ability.name, kind: 'pure', hitstun: 22, push: 14, ability: true, slot: c.slot });
    if (res && attacker.hp > 0 && this.allowStun(attacker, true)) {
      this.sim.setState(attacker, 'hitstun');
      attacker.stun = 22;
      attacker.abilityStun = true;
      attacker.vx = (Math.sign(attacker.x - owner.x) || owner.face) * 12;
    }
    if (res) this.applyRiders(owner, attacker, c.ability.effects, 1, c.ability, c.slot);
  }

  // ------------------------------------------------------------- world

  private spawnWorld(src: Fighter, e: Effect, power: number, a: Ability, slot: number | null): void {
    const sim = this.sim;
    const foe = sim.foe(src);
    const color = a.color ?? '';
    const d = this.dur(e, power);
    switch (e.kind) {
      case 'trapZone': {
        const t = this.addEntity({ kind: 'trap', owner: src.key, x: e.at === 'self' ? src.x : foe.x, alt: 0, w: this.n(e, 'width', power), h: 0, life: d, color });
        if (t) t.extra = this.n(e, 'root', power);
        break;
      }
      case 'wall': {
        const x = Math.max(PHYS.wallMargin + 30, Math.min(ARENA_WIDTH - PHYS.wallMargin - 30, src.x + src.face * 110));
        const w = this.addEntity({ kind: 'wall', owner: src.key, x, alt: 0, w: 30, h: 260, life: d, color });
        if (w) w.side = (Math.sign(foe.x - x) || src.face) as 1 | -1;
        break;
      }
      case 'minion': {
        this.entities = this.entities.filter((x) => !(x.kind === 'minion' && x.owner === src.key));
        const m = this.addEntity({ kind: 'minion', owner: src.key, x: src.x + src.face * 70, alt: 0, w: 50, h: 110, life: d, color });
        if (m) { m.hp = this.n(e, 'hp', power); m.damage = this.n(e, 'damage', power); m.next = this.tick + 30; m.ability = a; m.slot = slot; }
        break;
      }
      case 'turret': {
        const tu = this.addEntity({ kind: 'turret', owner: src.key, x: src.x - src.face * 50, alt: 0, w: 50, h: 90, life: d, color });
        if (tu) { tu.hp = 12; tu.damage = this.n(e, 'damage', power); tu.extra = Number(e.rate); tu.next = this.tick + 20; tu.ability = a; tu.slot = slot; }
        break;
      }
      case 'decoy': {
        const dc = this.addEntity({ kind: 'decoy', owner: src.key, x: src.x, alt: 0, w: 80, h: 220, life: d, color });
        if (dc) dc.hp = 1;
        this.addMod(src, 'stealth', 1, d);
        break;
      }
      case 'hazard': {
        const z = this.addEntity({ kind: 'hazard', owner: src.key, x: e.at === 'self' ? src.x : foe.x, alt: 0, w: this.n(e, 'width', power), h: 0, life: d, color });
        if (z) { z.dps = this.n(e, 'dps', power); z.next = this.tick + 20; if (e.status !== 'none') z.status = e.status as StatusName; z.ability = a; z.slot = slot; }
        break;
      }
      case 'healZone': {
        const z = this.addEntity({ kind: 'healZone', owner: src.key, x: src.x, alt: 0, w: this.n(e, 'width', power), h: 0, life: d, color });
        if (z) { z.dps = this.n(e, 'hps', power); z.next = this.tick + 30; }
        break;
      }
      case 'rain': {
        const count = Math.round(this.n(e, 'count', power));
        const gap = Math.max(4, Math.floor(d / count));
        const dmg = this.n(e, 'damage', power);
        for (let i = 0; i < count; i++) {
          const drop = () => {
            const target = sim.foe(src);
            this.spawnProjectile(src, { damage: dmg, speed: 0, path: 'drop', size: 16, riders: [], ability: a, slot, power, name: a.name, kind: 'drop', x: target.x + (sim.rng() - 0.5) * 320, alt: 720 });
          };
          if (i === 0) drop();
          else if (this.scheduled.length < LIMITS.maxScheduled) this.scheduled.push({ at: this.tick + i * gap, run: drop });
        }
        break;
      }
      case 'cloud': {
        const c = this.addEntity({ kind: 'cloud', owner: src.key, x: foe.x, alt: 300, w: 140, h: 60, life: d, color });
        if (c) { c.dps = this.n(e, 'dps', power); c.next = this.tick + 30; if (e.status !== 'none') c.status = e.status as StatusName; c.ability = a; c.slot = slot; }
        break;
      }
      case 'arena':
        this.arena = { kind: e.mode as ArenaFx['kind'], until: this.tick + d, dir: sim.rng() < 0.5 ? -1 : 1 };
        break;
      case 'phone':
        this.phoneTrick(foe, String(e.trick), d, String(e.text ?? ''));
        break;
    }
  }

  private phoneTrick(f: Fighter, trick: string, ticks: number, text: string): void {
    const sim = this.sim;
    ticks = Math.min(ticks, LIMITS.phoneMaxTicks);
    const fx: Fighter['phoneFx'] = { kind: trick, until: this.tick + ticks, id: ++this.phoneId };
    if (trick === 'hideButton') {
      // Never the Block button, and only one button at a time.
      const options = ['punch', 'kick', 'ab0', 'ab1', 'ab2'];
      fx.button = options[Math.floor(sim.rng() * options.length)]!;
    }
    if (trick === 'shuffle') {
      const perms = [[1, 2, 0], [2, 0, 1], [0, 2, 1], [1, 0, 2], [2, 1, 0]];
      fx.order = perms[Math.floor(sim.rng() * perms.length)]!;
    }
    if (trick === 'fakeMessage') fx.text = text.slice(0, 40) || 'Low battery';
    if (trick === 'flipDpad') this.addMod(f, 'flipDpad', 1, ticks);
    f.phoneFx = fx;
  }

  private addEntity(o: { kind: EntityKind; owner: 'a' | 'b'; x: number; alt: number; w: number; h: number; life: number; color: string }): Entity | null {
    // Engine limits: oldest removed first.
    const group = SUMMONS.includes(o.kind) ? SUMMONS : ZONES.includes(o.kind) ? ZONES : null;
    const cap = group === SUMMONS ? LIMITS.maxSummons : group === ZONES ? LIMITS.maxZones : LIMITS.maxOtherEntities;
    const same = this.entities.filter((e) => (group ? group.includes(e.kind) : !SUMMONS.includes(e.kind) && !ZONES.includes(e.kind)));
    if (same.length >= cap) {
      const oldest = same[0]!;
      this.entities = this.entities.filter((e) => e !== oldest);
    }
    const e: Entity = {
      id: this.nextId++, kind: o.kind, owner: o.owner, x: o.x, alt: o.alt, w: o.w, h: o.h, dir: 1, born: this.tick,
      until: this.tick + Math.max(1, Math.round(o.life)), color: o.color, damage: 0, dps: 0, hp: 0, extra: 0, next: 0,
      riders: [], ability: null, slot: null, power: 1, landed: false, side: 1, lastHitBy: -1,
      ...(this.curArt ? { art: this.curArt } : {}),
    };
    this.entities.push(e);
    return e;
  }

  private tickEntities(): void {
    const sim = this.sim;
    const t = this.tick;
    const keep: Entity[] = [];
    const seen = [...this.entities];
    for (const e of seen) {
      if (!this.entities.includes(e)) continue; // removed by another entity this tick
      this.curArt = e.art;
      const owner = e.owner === 'a' ? sim.a : sim.b;
      const foe = sim.foe(owner);
      const inZone = (f: Fighter) => Math.abs(f.x - e.x) <= e.w / 2 + sim.halfWidth(f) * 0.5 && f.alt < 30;
      let alive = t < e.until;
      switch (e.kind) {
        case 'beam': {
          const casting = owner.state === 'attack' && owner.move === 'cast';
          if (!casting) { alive = false; break; }
          e.x = owner.x;
          e.alt = owner.alt + 120 * sim.stats(owner).scale;
          e.dir = owner.face;
          const end = this.beamEnd(e);
          e.w = Math.abs(end - e.x);
          if ((t - e.born) % 10 === 0) {
            const inFront = Math.sign(foe.x - e.x) === e.dir && Math.abs(foe.x - e.x) <= e.w + sim.halfWidth(foe);
            const vy1 = foe.alt;
            const vy2 = foe.alt + sim.height(foe);
            if (inFront && e.alt + 20 >= vy1 && e.alt - 20 <= vy2) {
              const res = sim.hit(owner, foe, { damage: e.dps / 6, name: e.ability?.name ?? 'beam', kind: 'projectile', hitstun: 12, blockstun: 10, push: 2, ability: true, slot: e.slot, x: foe.x - e.dir * 30, alt: e.alt });
              if (res && !res.blocked && !e.landed && e.riders.length) {
                e.landed = true;
                this.applyRiders(owner, foe, e.riders, e.power, e.ability, e.slot);
              }
            }
          }
          break;
        }
        case 'marker':
          if (!alive) {
            if (Math.abs(foe.x - e.x) <= e.w + sim.halfWidth(foe) && foe.alt < 160 && this.reachable(foe)) {
              this.applyRiders(owner, foe, e.riders, e.power, e.ability, e.slot);
            }
            this.addEntity({ kind: 'burst', owner: e.owner, x: e.x, alt: 30, w: e.w, h: 0, life: 14, color: e.color });
          }
          break;
        case 'bomb':
          if (!alive) {
            this.addEntity({ kind: 'burst', owner: e.owner, x: e.x, alt: 30, w: e.w, h: 0, life: 18, color: e.color });
            sim.pushFx({ kind: 'boom', x: e.x, alt: 60, damage: 0, move: 'boom', victim: foe.key });
            this.areaHit(owner, e.x, e.w, e.damage, e.ability?.name ?? 'bomb', e.ability, e.slot, e.riders, e.power);
          }
          break;
        case 'hazard':
          if (alive && t >= e.next) {
            e.next = t + HZ;
            if (inZone(foe) && foe.hp > 0) {
              if (e.dps > 0) sim.hit(owner, foe, { damage: e.dps, name: e.ability?.name ?? 'hazard', kind: 'pure', raw: true, ability: true, slot: e.slot });
              if (e.status) this.applyStatus(foe, e.status, sec(1.5), STATUS_POWER[e.status] ?? 0, owner);
            }
          }
          break;
        case 'healZone':
          if (alive && t >= e.next) {
            e.next = t + HZ;
            if (inZone(owner)) sim.heal(owner, e.dps);
          }
          break;
        case 'trap':
          if (alive && inZone(foe) && foe.hp > 0 && this.reachable(foe)) {
            this.applyStatus(foe, 'Rooted', sec(e.extra), 0, owner);
            alive = false;
          }
          break;
        case 'minion': {
          if (e.hp <= 0) { alive = false; break; }
          const dx = foe.x - e.x;
          if (Math.abs(dx) > 80) e.x += Math.sign(dx) * 3;
          e.dir = (Math.sign(dx) || 1) as 1 | -1;
          if (t >= e.next && Math.abs(dx) <= 95 && foe.alt < 150) {
            e.next = t + 45;
            sim.hit(owner, foe, { damage: e.damage, name: 'minion', kind: 'melee', hitstun: 12, blockstun: 8, push: 6, ability: true, slot: e.slot, x: e.x + e.dir * 40, alt: 80 });
          }
          break;
        }
        case 'turret':
          if (e.hp <= 0) { alive = false; break; }
          e.dir = (Math.sign(foe.x - e.x) || 1) as 1 | -1;
          if (alive && t >= e.next) {
            e.next = t + sec(e.extra);
            this.spawnProjectile(owner, { damage: e.damage, speed: 8, path: 'straight', size: 12, riders: [], ability: e.ability, slot: e.slot, power: 1, name: 'turret', x: e.x + e.dir * 30, alt: 70, dir: e.dir });
          }
          break;
        case 'decoy':
          if (e.hp <= 0) alive = false;
          break;
        case 'cloud':
          e.x += (foe.x - e.x) * 0.08;
          e.alt = foe.alt + 290;
          if (alive && t >= e.next) {
            e.next = t + HZ;
            if (foe.hp > 0) {
              if (e.dps > 0) sim.hit(owner, foe, { damage: e.dps, name: e.ability?.name ?? 'cloud', kind: 'pure', raw: true, ability: true, slot: e.slot });
              if (e.status) this.applyStatus(foe, e.status, sec(1.5), STATUS_POWER[e.status] ?? 0, owner);
            }
          }
          break;
        case 'counter':
          e.x = owner.x;
          if (!owner.counter) alive = false;
          break;
      }
      if (alive) keep.push(e);
    }
    // Keep the survivors, plus anything spawned while this loop ran (bursts from bombs...).
    this.curArt = undefined;
    this.entities = this.entities.filter((e) => keep.includes(e) || !seen.includes(e));
  }

  /** Where a beam stops: the arena edge or an enemy wall. */
  private beamEnd(b: Entity): number {
    let end = b.dir === 1 ? ARENA_WIDTH : 0;
    for (const w of this.entities) {
      if (w.kind !== 'wall' || w.owner === b.owner) continue;
      if (Math.sign(w.x - b.x) === b.dir && Math.abs(w.x - b.x) < Math.abs(end - b.x)) end = w.x;
    }
    return end;
  }

  /** Walls stop the opponent of their owner from walking through. */
  wallClamp(f: Fighter): void {
    for (const w of this.entities) {
      if (w.kind !== 'wall' || w.owner === f.key || f.alt > w.h) continue;
      const hw = this.sim.halfWidth(f);
      const limit = w.x + w.side * (w.w / 2 + hw);
      if (w.side === 1 && f.x < limit) f.x = limit;
      if (w.side === -1 && f.x > limit) f.x = limit;
    }
    f.x = Math.max(PHYS.wallMargin, Math.min(ARENA_WIDTH - PHYS.wallMargin, f.x));
  }

  private damageSummon(s: Entity, damage: number): void {
    s.hp -= Math.max(1, damage);
    this.sim.pushFx({ kind: 'hit', x: s.x, alt: 80, damage: Math.round(damage), move: s.kind, victim: s.owner });
  }

  private hitSummonsInBox(att: Fighter, x1: number, x2: number, damage: number): void {
    const lo = Math.min(x1, x2);
    const hi = Math.max(x1, x2);
    for (const s of this.entities) {
      if (s.owner === att.key || !SUMMONS.includes(s.kind)) continue;
      if (s.x + s.w / 2 >= lo && s.x - s.w / 2 <= hi) this.damageSummon(s, damage);
    }
  }

  /** Standard punches and kicks also hit the opponent's summons (once per swing). */
  meleeOnSummons(att: Fighter, spec: typeof MOVES.punch): void {
    const swing = att.poseStart;
    const lo = Math.min(att.x + att.face * spec.from, att.x + att.face * spec.reach);
    const hi = Math.max(att.x + att.face * spec.from, att.x + att.face * spec.reach);
    for (const s of this.entities) {
      if (s.owner === att.key || !SUMMONS.includes(s.kind) || s.lastHitBy === swing) continue;
      if (s.x + s.w / 2 >= lo && s.x - s.w / 2 <= hi && att.alt + spec.low <= s.h) {
        s.lastHitBy = swing;
        this.damageSummon(s, spec.damage);
      }
    }
  }

  // --------------------------------------------------------- projectiles

  private spawnProjectile(src: Fighter, o: {
    damage: number; speed: number; path: string; size: number; riders: Effect[]; ability: Ability | null; slot: number | null;
    power: number; name: string; kind?: 'shot' | 'drop'; x?: number; alt?: number; dir?: 1 | -1;
  }): void {
    if (this.projectiles.length >= LIMITS.maxProjectiles) this.projectiles.shift();
    const dir = o.dir ?? src.face;
    const v = 3 + o.speed * 1.3;
    const p: Projectile = {
      id: this.nextId++, owner: src.key, x: o.x ?? src.x + dir * 60, alt: o.alt ?? src.alt + 110 * this.sim.stats(src).scale,
      vx: o.kind === 'drop' ? 0 : dir * v, valt: o.kind === 'drop' ? -13 : o.path === 'arc' || o.path === 'bounce' ? 11 : 0,
      size: o.size, damage: o.damage, path: o.path, kind: o.kind ?? 'shot', riders: o.riders, ability: o.ability, slot: o.slot,
      power: o.power, born: this.tick, bounces: 0, returning: false, done: false, color: o.ability?.color ?? '', name: o.name,
    };
    this.projectiles.push(p);
  }

  stepProjectiles(): void {
    const sim = this.sim;
    const ts = this.arenaIs('slowmo') ? 0.6 : 1;
    const grav = this.arenaIs('lowGravity') ? 0.22 : 0.45;
    for (const p of this.projectiles) {
      const owner = p.owner === 'a' ? sim.a : sim.b;
      const foe = sim.foe(owner);
      const age = this.tick - p.born;
      switch (p.path) {
        case 'arc':
        case 'bounce':
          p.valt -= grav * ts;
          break;
        case 'homing': {
          const ty = foe.alt + sim.height(foe) / 2;
          const sp = Math.max(4, Math.hypot(p.vx, p.valt));
          const ang = Math.atan2(ty - p.alt, foe.x - p.x);
          const cur = Math.atan2(p.valt, p.vx);
          let diff = ang - cur;
          while (diff > Math.PI) diff -= 2 * Math.PI;
          while (diff < -Math.PI) diff += 2 * Math.PI;
          const turn = cur + Math.max(-0.05, Math.min(0.05, diff));
          p.vx = Math.cos(turn) * sp;
          p.valt = Math.sin(turn) * sp;
          break;
        }
        case 'boomerang':
          if (!p.returning && age >= 40) { p.returning = true; p.done = false; }
          if (p.returning) {
            const back = Math.sign(owner.x - p.x) || 1;
            p.vx += back * 1.1;
            p.vx = Math.max(-16, Math.min(16, p.vx));
            if (Math.abs(owner.x - p.x) < 40) p.x = -1e9; // caught
          }
          break;
      }
      if (p.x === -1e9) continue;
      p.x += p.vx * ts;
      p.alt += p.valt * ts;
      if (p.alt <= 0) {
        if (p.path === 'bounce' && p.bounces < 3) {
          p.alt = 0;
          p.valt = Math.abs(p.valt) * 0.75 + 2;
          p.bounces++;
        } else if (p.path === 'arc' || p.kind === 'drop' || p.path === 'bounce') {
          sim.pushFx({ kind: 'block', x: p.x, alt: 4, damage: 0, move: 'splash', victim: foe.key });
          p.x = -1e9;
          continue;
        } else p.alt = 0;
      }
      if (p.path === 'bounce' && (p.x < PHYS.wallMargin || p.x > ARENA_WIDTH - PHYS.wallMargin) && p.bounces < 3) {
        p.vx = -p.vx;
        p.bounces++;
      }
      if (age > 4 * HZ) p.x = -1e9;
    }
    // Two shots that meet cancel out; walls stop shots from the other side.
    const live = this.projectiles.filter((p) => p.x !== -1e9);
    for (const p of live) {
      if (p.kind === 'drop') continue;
      for (const q of live) {
        if (p !== q && q.kind !== 'drop' && p.owner !== q.owner && p.x !== -1e9 && q.x !== -1e9 && Math.abs(p.x - q.x) < p.size + q.size && Math.abs(p.alt - q.alt) < p.size + q.size) {
          sim.pushFx({ kind: 'block', x: (p.x + q.x) / 2, alt: p.alt, damage: 0, move: 'clash', victim: p.owner });
          p.x = q.x = -1e9;
        }
      }
      for (const w of this.entities) {
        if (p.x === -1e9) break;
        if (w.kind === 'wall' && w.owner !== p.owner && Math.abs(p.x - w.x) < p.size + w.w / 2 && p.alt < w.h) {
          sim.pushFx({ kind: 'block', x: w.x, alt: p.alt, damage: 0, move: 'wall', victim: p.owner });
          p.x = -1e9;
        }
        if (p.x !== -1e9 && w.owner !== p.owner && SUMMONS.includes(w.kind) && Math.abs(p.x - w.x) < p.size + w.w / 2 && p.alt < w.h) {
          this.damageSummon(w, p.damage);
          p.x = -1e9;
        }
      }
    }
    for (const p of this.projectiles) {
      if (p.x === -1e9 || p.done) continue;
      const att = p.owner === 'a' ? sim.a : sim.b;
      const vic = sim.foe(att);
      if (sim.untouchable(vic)) continue;
      const r = p.size;
      const hw = sim.halfWidth(vic);
      const hit = p.x + r > vic.x - hw && p.x - r < vic.x + hw && p.alt + r > vic.alt && p.alt - r < vic.alt + sim.height(vic);
      if (!hit) continue;
      if (sim.hasMod(vic, 'reflect')) {
        p.owner = vic.key;
        p.vx = -p.vx || vic.face * 10;
        p.valt = Math.abs(p.valt) * 0.3;
        p.born = this.tick;
        p.returning = false;
        sim.pushFx({ kind: 'block', x: p.x, alt: p.alt, damage: 0, move: 'reflect', victim: att.key });
        continue;
      }
      const res = sim.hit(att, vic, {
        damage: p.damage, name: p.name, kind: 'projectile', hitstun: p.damage > 0 ? 18 : 0, blockstun: 12, push: p.damage > 0 ? 9 : 0,
        ability: true, slot: p.slot, x: p.x, alt: p.alt,
      });
      if (res && !res.blocked && p.riders.length) this.applyRiders(att, vic, p.riders, p.power, p.ability, p.slot);
      if (p.path === 'boomerang' && !p.returning) {
        p.done = true;
        p.returning = true;
      } else p.x = -1e9;
    }
    this.projectiles = this.projectiles.filter((p) => p.x > -100 && p.x < ARENA_WIDTH + 100 && p.alt < 900);
  }

  // ----------------------------------------------------------------- misc

  arenaIs(kind: ArenaFx['kind']): boolean {
    return this.arena?.kind === kind;
  }

  arenaTilt(): number {
    return this.arena?.kind === 'tilt' ? this.arena.dir : 0;
  }

  clearAll(): void {
    this.projectiles = [];
    this.entities = [];
    this.scheduled = [];
    this.arena = null;
    for (const f of [this.sim.a, this.sim.b]) {
      f.phoneFx = null;
      f.counter = null;
      f.pound = null;
      f.wallBounce = null;
    }
  }

  /** Counts for tests and the fuzz run. */
  counts() {
    return {
      projectiles: this.projectiles.length,
      summons: this.entities.filter((e) => SUMMONS.includes(e.kind)).length,
      zones: this.entities.filter((e) => ZONES.includes(e.kind)).length,
      entities: this.entities.length,
      scheduled: this.scheduled.length,
    };
  }

  takeCallouts(): CastCallout[] {
    const out = this.callouts;
    this.callouts = [];
    return out;
  }

  projectileFrames(): ProjectileFrame[] {
    return this.projectiles.map((p) => ({
      id: p.id, x: Math.round(p.x), alt: Math.round(p.alt), dir: (p.vx < 0 ? -1 : 1) as 1 | -1, owner: p.owner,
      size: p.size, color: p.color, kind: p.kind, path: p.path,
      ...(p.ability?.art ? { art: p.ability.art } : {}),
    }));
  }

  entityFrames(): EntityFrame[] {
    const t = this.tick;
    return this.entities.map((e) => ({
      id: e.id, kind: e.kind, owner: e.owner, x: Math.round(e.x), alt: Math.round(e.alt), w: Math.round(e.w), h: Math.round(e.h),
      dir: e.dir, t: Math.min(1, Math.max(0, (t - e.born) / Math.max(1, e.until - e.born))), color: e.color,
      ...(e.status ? { status: e.status } : {}),
      ...(e.art ? { art: e.art } : {}),
    }));
  }

  arenaFrame(): ArenaFx | null {
    return this.arena ? { kind: this.arena.kind, left: this.arena.until - this.tick, dir: this.arena.dir } : null;
  }

  /** The phone trick on a fighter, with times in server epoch ms. */
  phoneFx(f: Fighter, toMs: (tick: number) => number): PhoneFx | null {
    const p = f.phoneFx;
    if (!p) return null;
    return {
      kind: p.kind as PhoneFx['kind'], until: toMs(p.until), id: p.id,
      ...(p.button ? { button: p.button as PhoneFx['button'] } : {}),
      ...(p.order ? { order: p.order } : {}),
      ...(p.text ? { text: p.text } : {}),
    };
  }
}

/** Every status name, for fuzzing and tests. */
export const ALL_STATUSES = STATUSES;
