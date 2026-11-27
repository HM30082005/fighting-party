/**
 * Stage 4 fighting core + stage 8 ability engine: a deterministic 60 tick/s simulation of one
 * match.
 *
 * The server is the only source of truth. Inputs are queued for the tick they should
 * land on (see LagEqualizer for how that tick is chosen), so the sim itself never looks
 * at wall-clock time, and its dice are seeded: the same inputs always give the same fight.
 *
 * Abilities are run by AbilityEngine (abilities.ts next to this file); this file keeps the
 * bodies, standard moves, statuses and the one damage pipeline every hit goes through.
 *
 * Coordinates: x is a fighter's centre in big-screen pixels (0..ARENA_WIDTH), alt is the
 * height of their feet above the floor. Fighter a starts on the left, b on the right.
 */
import {
  ARENA_WIDTH,
  FIGHT_MAX_HP,
  FIGHT_TICK_HZ,
  FIGHT_TIME_S,
  type Ability,
  type FightButton,
  type FightFx,
  type FighterExtras,
  type FighterFrame,
  type FighterPose,
  type ProjectileFrame,
  type StatusName,
} from '@fp/shared';
import { AbilityEngine, fireballFor } from './abilities.ts';

export const TICK_MS = 1000 / FIGHT_TICK_HZ;
export const INTRO_TICKS = 3 * FIGHT_TICK_HZ; // 3-2-1 countdown
export const FIGHT_TICKS = FIGHT_TIME_S * FIGHT_TICK_HZ;
export const ENDING_TICKS = 150; // KO / time-up slow motion before the result

// Physics (pixels and ticks).
export const PHYS = {
  gravity: 1.2,
  jumpVy: 24, // ~240 px high, 40 ticks in the air
  jumpVx: 6.5,
  walk: 6,
  backWalk: 4.5,
  halfWidth: 40, // hurtbox half width
  standHeight: 220,
  crouchHeight: 140,
  minGap: 72, // centres can't get closer than this (bodies push each other)
  wallMargin: 60,
  startGap: 500,
  /**
   * A press during another move (or while stunned) is remembered until that move is over plus
   * this many ticks, then fires. One press = one move: holding a button never repeats it.
   */
  bufferTicks: 8,
  blockFactor: 0.2,
  /** Highest a fighter can float (gravity flip, hover). */
  ceiling: 420,
} as const;

/**
 * Engine limits during a fight, whatever the abilities say.
 */
export const LIMITS = {
  /** HP stays between 0 and this share of max. */
  maxHpFactor: 1.5,
  /** No single hit does more. */
  maxHit: 40,
  /** A fighter can't be locked out (stunned, frozen, asleep, ability hitstun...) longer than this in any window. */
  ccMaxTicks: 2 * FIGHT_TICK_HZ,
  ccWindowTicks: 5 * FIGHT_TICK_HZ,
  /** After being stunned (or hitting the cap) you are immune to hard control this long. */
  ccImmuneTicks: Math.round(1.5 * FIGHT_TICK_HZ),
  maxProjectiles: 12,
  maxSummons: 2,
  maxZones: 4,
  maxFx: 60,
  maxScheduled: 48,
  maxOtherEntities: 16,
  /** Phone tricks never last longer. */
  phoneMaxTicks: 4 * FIGHT_TICK_HZ,
  /** Stat changes are capped at ±60%. */
  statMin: 0.4,
  statMax: 1.6,
  /** Passive abilities set off by other abilities, at most this deep in one tick. */
  maxPassiveDepth: 2,
} as const;

export type MoveKey = 'punch' | 'kick' | 'backKick' | 'lowKick' | 'airPunch' | 'airKick' | 'cast';

export interface MoveSpec {
  name: string;
  startup: number;
  active: number;
  recovery: number;
  damage: number;
  /** Hitbox along the facing direction, from/to px from the attacker's centre. */
  from: number;
  reach: number;
  /** Hitbox heights above the attacker's feet. */
  low: number;
  high: number;
  hitstun: number;
  blockstun: number;
  /** Knockback speed (px/tick) given to the victim. */
  push: number;
  knockdown?: boolean;
  air?: boolean;
}

/** The standard moves every fighter shares. 'cast' is the short wind-up before an ability fires. */
export const MOVES: Record<MoveKey, MoveSpec> = {
  punch: { name: 'punch', startup: 4, active: 2, recovery: 8, damage: 5, from: 10, reach: 108, low: 145, high: 195, hitstun: 16, blockstun: 10, push: 7 },
  kick: { name: 'kick', startup: 6, active: 3, recovery: 10, damage: 8, from: 10, reach: 128, low: 65, high: 135, hitstun: 20, blockstun: 12, push: 10 },
  backKick: { name: 'back kick', startup: 9, active: 3, recovery: 14, damage: 8, from: 20, reach: 165, low: 85, high: 150, hitstun: 22, blockstun: 14, push: 14 },
  lowKick: { name: 'low kick', startup: 5, active: 3, recovery: 12, damage: 6, from: 10, reach: 135, low: 0, high: 40, hitstun: 0, blockstun: 12, push: 6, knockdown: true },
  airPunch: { name: 'air punch', startup: 3, active: 6, recovery: 6, damage: 5, from: 10, reach: 100, low: 90, high: 170, hitstun: 16, blockstun: 10, push: 7, air: true },
  airKick: { name: 'air kick', startup: 5, active: 10, recovery: 6, damage: 7, from: 10, reach: 110, low: -20, high: 80, hitstun: 18, blockstun: 10, push: 9, air: true },
  cast: { name: 'ability', startup: 8, active: 1, recovery: 12, damage: 0, from: 0, reach: 0, low: 90, high: 150, hitstun: 0, blockstun: 0, push: 0 },
};

const DOWN_TICKS = 55; // lying on the floor after a trip
const ATTACK_BUTTONS = new Set<FightButton>(['punch', 'kick', 'ab0', 'ab1', 'ab2']);

type State = 'free' | 'attack' | 'hitstun' | 'blockstun' | 'down' | 'ko' | 'win';

interface Buffered {
  button: FightButton;
  /** Directions held at the moment of the press (a back kick is "back + kick"). */
  back: boolean;
  down: boolean;
  expires: number;
}

/** Timed changes that aren't statuses (buffs, odd debuffs, transforms...). */
export type ModKey =
  | 'damageUp' | 'attackSpeed' | 'moveSpeed' | 'jumpUp' | 'grow' | 'shrink' | 'cooldownDown' | 'crit'
  | 'nextHitDouble' | 'rage' | 'stealth' | 'knockbackImmune' | 'blockBoost' | 'invulnerable' | 'reflect'
  | 'dodge' | 'armor' | 'thorns' | 'regen' | 'lifesteal' | 'intangible' | 'airJump' | 'hover' | 'heavy'
  | 'disarm' | 'cooldownUp' | 'shrinkFoe' | 'slippery' | 'sleep' | 'fear' | 'taunt' | 'timeStop'
  | 'gravityFlip' | 'giant' | 'tiny' | 'alt' | 'scrambled' | 'flipDpad';

export interface Mod {
  key: ModKey;
  value: number;
  until: number;
}

export interface StatusState {
  until: number;
  /** Strength: damage a second for Burning, % for Slowed, bonus damage for Marked... */
  power: number;
  from: 'a' | 'b';
}

export interface Fighter {
  id: string;
  key: 'a' | 'b';
  x: number;
  alt: number;
  vx: number;
  vy: number;
  face: 1 | -1;
  hp: number;
  maxHp: number;
  held: Set<FightButton>;
  state: State;
  stateTick: number;
  stun: number;
  move: MoveKey | null;
  moveHit: boolean;
  abilitySlot: number | null;
  crouch: boolean;
  blocking: boolean;
  buffered: Buffered | null;
  /** Tick when each ability slot can be used again. */
  abilityReadyTick: number[];
  pose: FighterPose;
  poseStart: number;

  // Stage 8
  kit: Ability[];
  statuses: Map<StatusName, StatusState>;
  mods: Mod[];
  shield: number;
  /** Ticks in the last 5 s when this fighter couldn't act because of an ability. */
  ccWindow: Uint8Array;
  ccCount: number;
  ccImmuneUntil: number;
  /** The current hitstun came from an ability (counts toward the control cap). */
  abilityStun: boolean;
  /** Ultimates already used this match. */
  spent: boolean[];
  /** Toggle abilities switched on: tick they started (or -1). */
  toggleStart: number[];
  /** Charge or channel ability being held. */
  hold: { slot: number; kind: 'charge' | 'channel'; start: number; nextPulse: number } | null;
  /** Ability waiting for the end of its wind-up. */
  pendingCast: { slot: number; power: number } | null;
  /** Extra ticks the cast pose is held (beams, flurries). */
  castExtra: number;
  lastAbility: Ability | null;
  /** HP to come back with after a KO (ultimate revive), 0 = none. */
  revive: number;
  airJumpsUsed: number;
  wantAirJump: boolean;
  counter: { until: number; damage: number; ability: Ability; slot: number | null } | null;
  /** Being slid (dash, push, pull): px per tick for a few ticks. */
  slide: { vx: number; ticks: number } | null;
  wallBounce: { damage: number; until: number; by: 'a' | 'b' } | null;
  pound: { damage: number; radius: number; ability: Ability; slot: number | null } | null;
  belowFired: boolean[];
  everyNext: number[];
  phoneFx: { kind: string; until: number; button?: string; order?: number[]; text?: string; id: number } | null;
}

export interface SimHit {
  attacker: 'a' | 'b';
  victim: 'a' | 'b';
  move: string;
  damage: number;
  blocked: boolean;
  hp: number;
  /** Ability slot of the attacker, if the hit came from an ability. */
  abilitySlot: number | null;
}

export interface StepResult {
  hits: SimHit[];
  /** Abilities that were set off this tick (they count as "used" even if they miss). */
  casts: { side: 'a' | 'b'; slot: number }[];
}

export type SimPhase = 'intro' | 'fight' | 'ko' | 'timeup' | 'over';

/** One hit going through the damage pipeline. */
export interface HitSpec {
  damage: number;
  name: string;
  /** melee/projectile can be blocked, dodged, countered; area can be blocked; pure (burns, zones) can't. */
  kind: 'melee' | 'projectile' | 'area' | 'pure';
  hitstun?: number;
  blockstun?: number;
  push?: number;
  knockdown?: boolean;
  unblockable?: boolean;
  slot?: number | null;
  /** From an ability (counts toward the control cap). */
  ability?: boolean;
  /** Ignore the attacker's buffs (burns, recoil, thorns). */
  raw?: boolean;
  x?: number;
  alt?: number;
}

/** Small seeded dice, so the same seed and inputs replay the same fight. */
export function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Hard control: you can't act at all. */
const HARD_CC_STATUSES: StatusName[] = ['Stunned', 'Frozen'];
const HARD_CC_MODS: ModKey[] = ['sleep', 'timeStop'];

export interface FighterStats {
  move: number;
  jump: number;
  dmgOut: number;
  dmgIn: number;
  atkSpeed: number;
  cdMul: number;
  scale: number;
  canAct: boolean;
  canMove: boolean;
  canJump: boolean;
  canStrike: boolean;
  canCast: boolean;
  /** -1/1 = forced to walk that way (fear, taunt), 0 = free. */
  forced: -1 | 0 | 1;
  swapLR: boolean;
  slippery: boolean;
  drunk: boolean;
  scrambled: boolean;
  kbImmune: boolean;
  armor: boolean;
  invulnerable: boolean;
  intangible: boolean;
  dodge: number;
  thorns: number;
  lifesteal: number;
  crit: number;
  gravity: number;
  hover: boolean;
  frozenPose: boolean;
  sleeping: boolean;
  stealth: boolean;
}

export class FightSim {
  readonly a: Fighter;
  readonly b: Fighter;
  tick = 0;
  phase: SimPhase = 'intro';
  winner: 'a' | 'b' | 'draw' | null = null;
  private queue: { tick: number; seq: number; side: 'a' | 'b'; button: FightButton; down: boolean }[] = [];
  private seq = 0;
  private endingStart = 0;
  fx: FightFx[] = [];
  readonly rng: () => number;
  readonly engine: AbilityEngine;
  /** Hits and casts of the current tick (filled by the damage pipeline and the engine). */
  tickHits: SimHit[] = [];
  tickCasts: { side: 'a' | 'b'; slot: number }[] = [];

  constructor(
    aId: string,
    bId: string,
    /**
     * Each fighter's 3 abilities. A plain number stands for a test fireball with that cooldown
     * (the stage 4 placeholder, still handy in tests).
     */
    kits: (id: string) => (Ability | number)[],
    opts: { introTicks?: number; fightTicks?: number; seed?: number } = {},
  ) {
    const mid = ARENA_WIDTH / 2;
    const kitOf = (id: string) => kits(id).slice(0, 3).map((k) => (typeof k === 'number' ? fireballFor(k) : k));
    this.a = this.newFighter(aId, 'a', mid - PHYS.startGap / 2, 1, kitOf(aId));
    this.b = this.newFighter(bId, 'b', mid + PHYS.startGap / 2, -1, kitOf(bId));
    this.fightStartTick = Math.max(0, opts.introTicks ?? INTRO_TICKS);
    this.fightTicks = Math.max(1, opts.fightTicks ?? FIGHT_TICKS);
    if (this.fightStartTick === 0) this.phase = 'fight';
    this.rng = mulberry32(opts.seed ?? 1);
    this.engine = new AbilityEngine(this);
  }

  /** Tick when the countdown ends and inputs start to count. */
  readonly fightStartTick: number;
  readonly fightTicks: number;

  private newFighter(id: string, key: 'a' | 'b', x: number, face: 1 | -1, kit: Ability[]): Fighter {
    return {
      id, key, x, alt: 0, vx: 0, vy: 0, face, hp: FIGHT_MAX_HP, maxHp: FIGHT_MAX_HP,
      held: new Set(), state: 'free', stateTick: 0, stun: 0, move: null, moveHit: false, abilitySlot: null,
      crouch: false, blocking: false, buffered: null, abilityReadyTick: [0, 0, 0], pose: 'idle', poseStart: 0,
      kit, statuses: new Map(), mods: [], shield: 0, ccWindow: new Uint8Array(LIMITS.ccWindowTicks), ccCount: 0,
      ccImmuneUntil: 0, abilityStun: false, spent: [false, false, false], toggleStart: [-1, -1, -1], hold: null,
      pendingCast: null, castExtra: 0, lastAbility: null, revive: 0, airJumpsUsed: 0, wantAirJump: false,
      counter: null, slide: null, wallBounce: null, pound: null, belowFired: [false, false, false],
      everyNext: kit.map((k) => (k.activation === 'passive' && k.trigger?.on === 'every' ? Math.round((k.trigger.value ?? 8) * FIGHT_TICK_HZ) : 0)),
      phoneFx: null,
    };
  }

  side(id: string): Fighter | null {
    return this.a.id === id ? this.a : this.b.id === id ? this.b : null;
  }

  foe(f: Fighter): Fighter {
    return f === this.a ? this.b : this.a;
  }

  get over(): boolean {
    return this.phase === 'over';
  }

  /** Has a winner been decided (KO or time up), even if the ending is still playing? */
  get decided(): boolean {
    return this.winner !== null;
  }

  get live(): boolean {
    return this.phase === 'fight';
  }

  get timeLeftTicks(): number {
    const end = this.phase === 'ko' || this.phase === 'timeup' || this.phase === 'over' ? this.endingStart : this.tick;
    return Math.max(0, this.fightStartTick + this.fightTicks - Math.max(end, this.fightStartTick));
  }

  /** Back-compat for stage 4 callers: the projectiles in flight. */
  get projectiles() {
    return this.engine.projectiles;
  }

  /**
   * Queue a press or release for a tick. Ticks in the past land on the next tick.
   * Order is kept per fighter, so a quick tap is never seen as a release before the press.
   */
  queueInput(id: string, button: FightButton, down: boolean, tick: number): void {
    const f = this.side(id);
    if (!f || this.over) return;
    let t = Math.max(Math.ceil(tick), this.tick + 1);
    // Never let a later message overtake an earlier one from the same phone.
    for (const q of this.queue) if (q.side === f.key && q.tick > t) t = q.tick;
    this.queue.push({ tick: t, seq: this.seq++, side: f.key, button, down });
  }

  releaseAll(id: string): void {
    const f = this.side(id);
    if (!f) return;
    this.queue = this.queue.filter((q) => q.side !== f.key);
    f.held.clear();
    f.buffered = null;
  }

  /** Effects since the last call (for the next frame). */
  takeFx(): FightFx[] {
    const out = this.fx;
    this.fx = [];
    return out;
  }

  pushFx(fx: Omit<FightFx, 'tick'>): void {
    if (this.fx.length >= LIMITS.maxFx) this.fx.shift();
    this.fx.push({ ...fx, tick: this.tick });
  }

  /** Advance one tick. */
  step(): StepResult {
    this.tickHits = [];
    this.tickCasts = [];
    const result: StepResult = { hits: this.tickHits, casts: this.tickCasts };
    if (this.over) return result;
    this.tick++;
    const t = this.tick;

    // 1. Inputs that are due.
    if (this.queue.length) {
      this.queue.sort((x, y) => x.tick - y.tick || x.seq - y.seq);
      while (this.queue.length && this.queue[0]!.tick <= t) {
        const q = this.queue.shift()!;
        this.applyInput(q.side === 'a' ? this.a : this.b, q.button, q.down);
      }
    }

    if (this.phase === 'intro' && t >= this.fightStartTick) this.phase = 'fight';
    const live = this.phase === 'fight';

    // 2. Statuses, zones, summons, burns and passives.
    if (live) this.engine.preTick();

    // 3. Each fighter decides what to do and moves.
    for (const f of [this.a, this.b]) this.think(f, live);
    for (const f of [this.a, this.b]) this.move(f);
    this.separate();

    // 4. Standard attacks (both fighters at once, so trades are possible), then projectiles.
    if (live) {
      const pending: { att: Fighter; vic: Fighter; spec: MoveSpec; x: number; alt: number }[] = [];
      for (const att of [this.a, this.b]) {
        const spec = att.move ? MOVES[att.move] : null;
        if (att.state !== 'attack' || !spec || att.move === 'cast' || att.moveHit) continue;
        const tm = this.timing(att, spec);
        const active = att.stateTick > tm.startup && att.stateTick <= tm.startup + tm.active;
        if (!active) continue;
        const vic = this.foe(att);
        this.engine.meleeOnSummons(att, spec);
        const contact = this.meleeContact(att, vic, spec);
        if (contact) pending.push({ att, vic, spec, x: contact.x, alt: contact.alt });
      }
      for (const p of pending) {
        p.att.moveHit = true;
        this.hit(p.att, p.vic, {
          damage: p.spec.damage, name: p.spec.name, kind: 'melee', hitstun: p.spec.hitstun, blockstun: p.spec.blockstun,
          push: p.spec.push, knockdown: p.spec.knockdown, x: p.x, alt: p.alt,
        });
      }
      this.engine.stepProjectiles();
    }

    // 5. Facing, poses, KO and the clock.
    for (const f of [this.a, this.b]) {
      if (f.state === 'free' && f.alt === 0 && this.stats(f).canAct) {
        const dx = this.foe(f).x - f.x;
        if (Math.abs(dx) > 4) f.face = dx > 0 ? 1 : -1;
      }
      this.updatePose(f);
      // Safety net: passives fired mid-tick (a swap on landing...) never leave anyone outside.
      f.x = Math.max(PHYS.wallMargin, Math.min(ARENA_WIDTH - PHYS.wallMargin, f.x));
    }
    this.checkEnd();
    return result;
  }

  // ------------------------------------------------------------------- stats

  hasMod(f: Fighter, key: ModKey): boolean {
    for (const m of f.mods) if (m.key === key) return true;
    return false;
  }

  modValue(f: Fighter, key: ModKey): number {
    let v = 0;
    for (const m of f.mods) if (m.key === key) v = Math.max(v, m.value);
    return v;
  }

  has(f: Fighter, s: StatusName): boolean {
    return f.statuses.has(s);
  }

  power(f: Fighter, s: StatusName): number {
    return f.statuses.get(s)?.power ?? 0;
  }

  /** Every multiplier and flag on a fighter right now. Stat changes stay within ±60%. */
  stats(f: Fighter): FighterStats {
    const c = (x: number) => Math.min(LIMITS.statMax, Math.max(LIMITS.statMin, x));
    const pct = (key: ModKey) => this.modValue(f, key) / 100;
    const hyped = this.has(f, 'Hyped') ? (this.power(f, 'Hyped') || 20) / 100 : 0;
    const giant = this.hasMod(f, 'giant');
    const tiny = this.hasMod(f, 'tiny');
    const alt = this.hasMod(f, 'alt');
    const grow = pct('grow');
    const shrink = pct('shrink');
    const shrunk = pct('shrinkFoe');
    let scale = 1 + grow - shrink * 0.6 - shrunk * 0.6;
    if (giant) scale *= 1.45;
    if (tiny) scale *= 0.6;
    scale = Math.min(1.6, Math.max(0.5, scale));

    const move = c(
      (1 + pct('moveSpeed') + hyped * 0.5 + shrink * 0.5 + (tiny ? 0.3 : 0) + (alt ? 0.15 : 0))
      * (1 - (this.has(f, 'Slowed') ? (this.power(f, 'Slowed') || 30) / 100 : 0))
      * (this.has(f, 'Soaked') ? 0.9 : 1) * (giant ? 0.8 : 1) * (1 - shrunk * 0.3),
    );
    const rageBonus = pct('rage') * (1 - f.hp / f.maxHp);
    const dmgOut = c(
      (1 + pct('damageUp') + hyped * 0.5 + rageBonus + grow * 0.5 + (giant ? 0.4 : 0) + (alt ? 0.25 : 0)
        + (this.has(f, 'Enraged') ? (this.power(f, 'Enraged') || 25) / 100 : 0))
      * (1 - (this.has(f, 'Weakened') ? (this.power(f, 'Weakened') || 30) / 100 : 0))
      * (1 - shrink * 0.5) * (tiny ? 0.7 : 1) * (1 - shrunk * 0.5),
    );
    const dmgIn = c(
      (1 + (this.has(f, 'Vulnerable') ? (this.power(f, 'Vulnerable') || 30) / 100 : 0) + grow * 0.3)
      * (giant ? 0.8 : 1) * (1 - hyped * 0.2),
    );
    const atkSpeed = c((1 + pct('attackSpeed') + hyped * 0.5) * (this.has(f, 'Shocked') ? 0.8 : 1));
    const cdMul = c((1 - pct('cooldownDown') - hyped * 0.3) * (1 + pct('cooldownUp')));
    const hardCc = HARD_CC_STATUSES.some((s) => this.has(f, s)) || HARD_CC_MODS.some((m) => this.hasMod(f, m));
    const rooted = this.has(f, 'Rooted');
    const forced: -1 | 0 | 1 = this.hasMod(f, 'fear')
      ? (Math.sign(f.x - this.foe(f).x) || 1) as -1 | 1
      : this.hasMod(f, 'taunt') ? ((Math.sign(this.foe(f).x - f.x) || 1) as -1 | 1) : 0;
    return {
      move,
      jump: c(1 + pct('jumpUp') + (tiny ? 0.15 : 0)),
      dmgOut,
      dmgIn,
      atkSpeed,
      cdMul,
      scale,
      canAct: !hardCc,
      canMove: !hardCc && !rooted,
      canJump: !hardCc && !rooted && !this.hasMod(f, 'heavy'),
      canStrike: !hardCc && !this.hasMod(f, 'disarm'),
      canCast: !hardCc && !this.has(f, 'Silenced'),
      forced,
      swapLR: this.has(f, 'Confused') !== this.hasMod(f, 'flipDpad'),
      slippery: this.hasMod(f, 'slippery'),
      drunk: this.has(f, 'Drunk'),
      scrambled: this.hasMod(f, 'scrambled'),
      kbImmune: this.hasMod(f, 'knockbackImmune') || giant,
      armor: this.hasMod(f, 'armor') || giant,
      invulnerable: this.hasMod(f, 'invulnerable'),
      intangible: this.hasMod(f, 'intangible'),
      dodge: Math.min(0.5, pct('dodge') + (tiny ? 0.2 : 0)),
      thorns: Math.min(0.5, pct('thorns')),
      lifesteal: Math.min(0.5, pct('lifesteal')),
      crit: Math.min(0.5, pct('crit')),
      gravity: (this.hasMod(f, 'gravityFlip') ? -1 : 1) * (this.engine.arenaIs('lowGravity') ? 0.5 : 1),
      hover: this.hasMod(f, 'hover'),
      frozenPose: this.has(f, 'Frozen') || this.hasMod(f, 'timeStop'),
      sleeping: this.hasMod(f, 'sleep'),
      stealth: this.hasMod(f, 'stealth'),
    };
  }

  /** Move timings after attack speed. */
  timing(f: Fighter, spec: MoveSpec): { startup: number; active: number; recovery: number } {
    if (spec === MOVES.cast) return { startup: spec.startup, active: spec.active, recovery: spec.recovery + f.castExtra };
    const s = this.stats(f).atkSpeed;
    if (s === 1) return spec;
    return { startup: Math.max(1, Math.round(spec.startup / s)), active: spec.active, recovery: Math.max(2, Math.round(spec.recovery / s)) };
  }

  height(f: Fighter): number {
    if (f.state === 'down' || f.state === 'ko' || this.hasMod(f, 'sleep')) return 40;
    return (f.crouch ? PHYS.crouchHeight : PHYS.standHeight) * this.stats(f).scale;
  }

  halfWidth(f: Fighter): number {
    return PHYS.halfWidth * this.stats(f).scale;
  }

  grounded(f: Fighter): boolean {
    return f.alt === 0 && f.vy === 0;
  }

  // ------------------------------------------------------------------- input

  private applyInput(f: Fighter, button: FightButton, down: boolean): void {
    if (!down) {
      f.held.delete(button);
      return;
    }
    f.held.add(button);
    if (button === 'up' && f.alt > 0) f.wantAirJump = true;
    if (ATTACK_BUTTONS.has(button)) {
      const back: FightButton = f.face === 1 ? 'left' : 'right';
      f.buffered = { button, back: f.held.has(back), down: f.held.has('down'), expires: this.tick + this.busyFor(f) + PHYS.bufferTicks };
    }
  }

  /** Ticks until this fighter can act again (0 if free now). */
  private busyFor(f: Fighter): number {
    if (f.state === 'attack' && f.move) {
      const m = this.timing(f, MOVES[f.move]);
      return Math.max(0, m.startup + m.active + m.recovery - f.stateTick);
    }
    if (f.state === 'hitstun' || f.state === 'blockstun' || f.state === 'down') return Math.max(0, f.stun);
    return 0;
  }

  /** Left/right as this fighter's body will take them (confusion, flipped phone, scrambled). */
  private walkDir(f: Fighter, st: FighterStats): number {
    if (st.forced) return st.forced;
    let right = f.held.has('right');
    let left = f.held.has('left');
    if (st.swapLR) [left, right] = [right, left];
    if (st.scrambled && (left || right)) {
      const r = this.rng() < 0.5;
      left = r;
      right = !r;
    }
    return (right ? 1 : 0) - (left ? 1 : 0);
  }

  private think(f: Fighter, live: boolean): void {
    const grounded = this.grounded(f);
    const st = this.stats(f);
    f.stateTick++;
    if (!st.canAct && live) {
      // Stunned, frozen, asleep or time-stopped: everything is put down.
      if (f.state === 'attack') this.setState(f, 'free');
      f.pendingCast = null;
      this.engine.endHold(f);
      f.buffered = null;
      f.blocking = false;
      if (grounded && !f.slide) f.vx = 0;
      if (f.state === 'hitstun' || f.state === 'blockstun' || f.state === 'down') {
        if (--f.stun <= 0 && grounded) this.setState(f, 'free');
      }
      return;
    }
    switch (f.state) {
      case 'hitstun':
      case 'blockstun':
      case 'down':
        // Usually you get up once you land; floating (hover, gravity flip) can't keep you stunned.
        if (--f.stun <= 0 && (grounded || f.state === 'blockstun' || st.hover || st.gravity < 0 || f.stun < -45)) this.setState(f, 'free');
        return;
      case 'ko':
      case 'win':
        if (grounded) f.vx *= 0.8;
        return;
      case 'attack': {
        const spec = MOVES[f.move!];
        const tm = this.timing(f, spec);
        if (f.move === 'cast') {
          // Charging: hold the wind-up until the button is let go (or 2 s).
          if (f.hold?.kind === 'charge') {
            const btn = `ab${f.hold.slot}` as FightButton;
            const heldFor = this.tick - f.hold.start;
            if (f.held.has(btn) && heldFor < 2 * FIGHT_TICK_HZ && st.canCast) {
              f.stateTick = Math.min(f.stateTick, tm.startup - 1);
              return;
            }
            const power = 0.5 + Math.min(1, heldFor / (2 * FIGHT_TICK_HZ));
            f.pendingCast = { slot: f.hold.slot, power };
            f.hold = null;
            f.stateTick = tm.startup;
          }
          if (f.pendingCast && f.stateTick >= tm.startup) {
            const pc = f.pendingCast;
            f.pendingCast = null;
            if (live) this.engine.fireSlot(f, pc.slot, pc.power);
          }
        }
        // Air attacks end when you land; ground attacks when their frames run out.
        if (spec.air && grounded) this.setState(f, 'free');
        else if (f.stateTick >= tm.startup + tm.active + tm.recovery) this.setState(f, 'free');
        if (f.state === 'attack') {
          if (f.move === 'cast' && grounded) f.vx = f.slide ? f.vx : 0;
          return;
        }
        break;
      }
      case 'free':
        break;
    }

    // Free: attack (from the buffer), block, crouch, walk or jump.
    if (!live) {
      f.crouch = false;
      f.blocking = false;
      if (grounded) f.vx = 0;
      return;
    }
    // Channel: rooted while it runs.
    if (f.hold?.kind === 'channel') {
      f.blocking = false;
      f.crouch = false;
      if (grounded && !f.slide) f.vx = 0;
      return;
    }
    if (f.buffered && f.buffered.expires < this.tick) f.buffered = null;
    if (f.buffered) {
      const move = this.pickMove(f, f.buffered, grounded, st);
      if (move) {
        const { key, slot } = move;
        f.buffered = null;
        if (slot !== null) {
          if (!this.engine.press(f, slot)) return; // toggles and channels don't use the cast pose
        }
        this.setState(f, 'attack');
        f.move = key;
        f.abilitySlot = slot;
        f.moveHit = false;
        f.crouch = key === 'lowKick';
        f.blocking = false;
        if (grounded && !f.slide) f.vx = 0;
        return;
      }
    }
    // Extra air jumps.
    if (f.wantAirJump) {
      f.wantAirJump = false;
      if (!grounded && st.canJump && f.airJumpsUsed < this.modValue(f, 'airJump')) {
        f.airJumpsUsed++;
        f.vy = PHYS.jumpVy * 0.85 * st.jump * Math.sign(st.gravity || 1);
        this.engine.trigger(f, 'onJump');
      }
    }
    if (!grounded) return; // in the air you keep your jump arc
    f.crouch = f.held.has('down') && st.canMove;
    f.blocking = f.held.has('block');
    if (!st.slippery && !f.slide) f.vx = 0;
    if (f.blocking || f.crouch) {
      if (st.slippery) f.vx *= 0.96;
      return;
    }
    const dir = this.walkDir(f, st);
    if (f.held.has('up') && st.canJump && !st.forced) {
      f.vy = PHYS.jumpVy * st.jump * (st.gravity < 0 ? -1 : 1);
      f.vx = dir * PHYS.jumpVx * st.move;
      f.alt = 0.01; // leave the floor this tick
      this.engine.trigger(f, 'onJump');
      return;
    }
    if (!st.canMove) {
      f.vx = f.slide ? f.vx : 0;
      return;
    }
    let want = dir ? dir * (dir === f.face ? PHYS.walk : PHYS.backWalk) * st.move : 0;
    if (st.drunk) want += Math.sin(this.tick / 14 + (f.key === 'a' ? 0 : 2)) * 3;
    if (st.slippery) f.vx = f.vx * 0.94 + want * 0.06;
    else if (!f.slide) f.vx = want;
  }

  /** Which move a buffered press turns into right now, or null to keep waiting. */
  private pickMove(f: Fighter, b: Buffered, grounded: boolean, st: FighterStats): { key: MoveKey; slot: number | null } | null {
    if (b.button === 'punch' || b.button === 'kick') {
      if (!st.canStrike) {
        f.buffered = null;
        return null;
      }
    }
    if (b.button === 'punch') return { key: grounded ? 'punch' : 'airPunch', slot: null };
    if (b.button === 'kick') {
      if (!grounded) return { key: 'airKick', slot: null };
      if (b.down || f.held.has('down')) return { key: 'lowKick', slot: null };
      return { key: b.back ? 'backKick' : 'kick', slot: null };
    }
    const slot = Number(b.button.slice(2));
    if (!this.engine.canPress(f, slot) || !st.canCast) {
      f.buffered = null; // cooling down, silenced, passive or spent: drop the press
      return null;
    }
    if (!grounded && f.kit[slot]?.activation !== 'toggle') return null; // wait until landing (if the buffer lasts)
    return { key: 'cast', slot };
  }

  private move(f: Fighter): void {
    if (this.hasMod(f, 'timeStop')) return; // frozen in time
    const st = this.stats(f);
    const ts = this.engine.arenaIs('slowmo') ? 0.6 : 1;
    if (f.slide) {
      f.vx = f.slide.vx;
      if (--f.slide.ticks <= 0) {
        f.slide = null;
        if (this.grounded(f) && f.state !== 'hitstun' && f.state !== 'down') f.vx = 0;
      }
    }
    if (st.hover && f.alt > 0) {
      // Float up to about knee height of a jump and stay there.
      f.vy = 0;
      if (f.alt < 120) f.alt = Math.min(120, f.alt + 5 * ts);
      f.x += f.vx * ts;
    } else if (f.alt > 0 || f.vy !== 0) {
      f.alt += f.vy * ts;
      f.vy -= PHYS.gravity * st.gravity * ts;
      f.x += f.vx * ts;
      if (f.alt >= PHYS.ceiling) {
        f.alt = PHYS.ceiling;
        if (f.vy > 0) f.vy = 0;
      }
      if (f.alt <= 0) {
        f.alt = 0;
        f.vy = 0;
        f.airJumpsUsed = 0;
        if ((f.state === 'free' || f.state === 'attack') && !f.slide) f.vx = 0;
        if (f.state === 'hitstun' && f.stun <= 0) this.setState(f, 'free');
        this.engine.landed(f);
      }
    } else {
      f.x += f.vx * ts;
      if (f.state === 'hitstun' || f.state === 'blockstun' || f.state === 'down') f.vx *= 0.8;
      // Tilted floor: everyone slides downhill a little.
      const tilt = this.engine.arenaTilt();
      if (tilt) f.x += tilt * 1.2;
    }
    const min = PHYS.wallMargin;
    const max = ARENA_WIDTH - PHYS.wallMargin;
    if ((f.x < min || f.x > max) && f.wallBounce && f.wallBounce.until >= this.tick) {
      const wb = f.wallBounce;
      f.wallBounce = null;
      f.vx = -f.vx * 0.5;
      const by = wb.by === 'a' ? this.a : this.b;
      this.hit(by, f, { damage: wb.damage, name: 'wall slam', kind: 'pure', hitstun: 14, ability: true, x: f.x < min ? min : max, alt: f.alt + 100 });
    }
    f.x = Math.max(min, Math.min(max, f.x));
    this.engine.wallClamp(f);
  }

  /** Bodies can't overlap: push both apart (whoever is against a wall stays put). */
  private separate(): void {
    const { a, b } = this;
    if (this.stats(a).intangible || this.stats(b).intangible) return;
    const lowA = a.alt, highA = a.alt + this.height(a);
    const lowB = b.alt, highB = b.alt + this.height(b);
    // A jump high enough clears the other fighter, so you can jump over them.
    if (lowA > highB - 60 || lowB > highA - 60) return;
    const dx = b.x - a.x;
    const gap = Math.abs(dx);
    const minGap = PHYS.minGap * (this.stats(a).scale + this.stats(b).scale) / 2;
    if (gap >= minGap) return;
    const dir = dx === 0 ? (a.face === 1 ? 1 : -1) : Math.sign(dx);
    const need = minGap - gap;
    const min = PHYS.wallMargin;
    const max = ARENA_WIDTH - PHYS.wallMargin;
    let ax = a.x - (dir * need) / 2;
    let bx = b.x + (dir * need) / 2;
    if (ax < min) { bx += min - ax; ax = min; }
    if (ax > max) { bx -= ax - max; ax = max; }
    if (bx < min) { ax += min - bx; bx = min; }
    if (bx > max) { ax -= bx - max; bx = max; }
    a.x = Math.max(min, Math.min(max, ax));
    b.x = Math.max(min, Math.min(max, bx));
  }

  /** Lying down or KO'd: nothing connects. */
  untouchable(f: Fighter): boolean {
    return f.state === 'down' || f.state === 'ko' || f.state === 'win';
  }

  private meleeContact(att: Fighter, vic: Fighter, spec: MoveSpec): { x: number; alt: number } | null {
    if (this.untouchable(vic)) return null;
    const sc = this.stats(att).scale;
    return this.boxContact(att, vic, spec.from * sc, spec.reach * sc, spec.low * sc, spec.high * sc);
  }

  /** Does a box in front of `att` (from/reach along its facing, low/high above its feet) touch `vic`? */
  boxContact(att: Fighter, vic: Fighter, from: number, reach: number, low: number, high: number): { x: number; alt: number } | null {
    const x1 = att.x + att.face * from;
    const x2 = att.x + att.face * reach;
    const hx1 = Math.min(x1, x2);
    const hx2 = Math.max(x1, x2);
    const hy1 = att.alt + low;
    const hy2 = att.alt + high;
    const hw = this.halfWidth(vic);
    const vx1 = vic.x - hw;
    const vx2 = vic.x + hw;
    const vy1 = vic.alt;
    const vy2 = vic.alt + this.height(vic);
    if (hx2 < vx1 || hx1 > vx2 || hy2 < vy1 || hy1 > vy2) return null;
    return { x: att.face === 1 ? Math.max(hx1, vx1) : Math.min(hx2, vx2), alt: (Math.max(hy1, vy1) + Math.min(hy2, vy2)) / 2 };
  }

  // --------------------------------------------------------- damage pipeline

  /**
   * Every hit in the game goes through here: dodges, counters, buffs, block, shields, the
   * 40-per-hit cap, lifesteal, thorns, hitstun and the passive triggers. Returns the hit, or
   * null if it didn't land.
   */
  hit(att: Fighter, vic: Fighter, h: HitSpec): SimHit | null {
    if (!this.live || vic.state === 'ko') return null;
    const x = h.x ?? vic.x;
    const alt = h.alt ?? vic.alt + 120;
    const pure = h.kind === 'pure';
    const sv = this.stats(vic);
    const sa = this.stats(att);
    if (!pure && this.untouchable(vic)) return null;
    // Counter stance: you take nothing and strike back.
    if (!pure && att !== vic && vic.counter && vic.counter.until >= this.tick) {
      const c = vic.counter;
      vic.counter = null;
      this.pushFx({ kind: 'dodge', x, alt, damage: 0, move: 'counter!', victim: vic.key });
      this.engine.counterStrike(vic, att, c);
      return null;
    }
    if (sv.invulnerable || (!pure && sv.intangible)) {
      this.pushFx({ kind: 'immune', x, alt, damage: 0, move: h.name, victim: vic.key });
      return null;
    }
    if ((h.kind === 'melee' || h.kind === 'projectile') && sv.dodge > 0 && this.rng() < sv.dodge) {
      this.pushFx({ kind: 'dodge', x, alt, damage: 0, move: h.name, victim: vic.key });
      return null;
    }

    let dmg = h.damage;
    if (!h.raw && att !== vic) {
      dmg *= sa.dmgOut;
      if (sa.crit > 0 && this.rng() < sa.crit) dmg *= 2;
      if (this.hasMod(att, 'nextHitDouble') && dmg > 0) {
        dmg *= 2;
        att.mods = att.mods.filter((m) => m.key !== 'nextHitDouble');
      }
    }
    dmg *= sv.dmgIn;
    if (dmg > 0 && this.has(vic, 'Marked')) {
      dmg += this.power(vic, 'Marked') || 8;
      vic.statuses.delete('Marked');
    }
    let shattered = false;
    if (dmg >= 10 && this.has(vic, 'Frozen') && !pure) {
      dmg *= 1.5;
      vic.statuses.delete('Frozen');
      shattered = true;
      this.pushFx({ kind: 'shatter', x, alt, damage: 0, move: 'shatter', victim: vic.key });
    }
    const facingAttacker = vic.face === (Math.sign(att.x - vic.x) || -att.face);
    const canBlock = (vic.state === 'free' && vic.blocking && vic.alt === 0) || vic.state === 'blockstun';
    const blocked = !pure && !h.unblockable && att !== vic && canBlock && facingAttacker && sv.canAct;
    if (blocked) dmg *= PHYS.blockFactor * (1 - this.modValue(vic, 'blockBoost') / 100);
    let damage = dmg > 0 ? Math.max(1, Math.round(dmg)) : 0;
    damage = Math.min(LIMITS.maxHit, damage);
    // Shield soaks it up first.
    if (damage > 0 && vic.shield > 0) {
      const soak = Math.min(vic.shield, damage);
      vic.shield -= soak;
      damage -= soak;
      if (vic.shield <= 0) vic.statuses.delete('Shielded');
    }
    vic.hp = Math.max(0, vic.hp - damage);
    if (damage > 0 && this.hasMod(vic, 'sleep')) vic.mods = vic.mods.filter((m) => m.key !== 'sleep');

    // Lifesteal and thorns.
    if (damage > 0 && att !== vic && !h.raw && sa.lifesteal > 0) this.heal(att, damage * sa.lifesteal);
    if (damage > 0 && h.kind === 'melee' && att !== vic && sv.thorns > 0) {
      this.hit(vic, att, { damage: Math.max(1, Math.round(damage * sv.thorns)), name: 'thorns', kind: 'pure', raw: true, ability: true });
    }

    // Reaction.
    const fromDir = Math.sign(att.x - vic.x) || -att.face;
    const pushDir = (att === vic ? -vic.face : -fromDir) as 1 | -1;
    const push = sv.kbImmune ? 0 : (h.push ?? 0);
    const stunning = (h.hitstun ?? 0) > 0 || !!h.knockdown;
    if (vic.hp > 0 && !pure && !(sv.armor && !blocked)) {
      if (blocked) {
        this.setState(vic, 'blockstun');
        vic.stun = h.blockstun ?? 10;
        vic.vx = pushDir * push * 0.7;
        this.engine.trigger(vic, 'onBlock');
      } else if (h.knockdown && vic.alt === 0) {
        this.setState(vic, 'down');
        vic.stun = DOWN_TICKS;
        vic.vx = pushDir * push;
        vic.crouch = false;
      } else if (stunning && this.engine.allowStun(vic, !!h.ability)) {
        this.setState(vic, 'hitstun');
        vic.stun = Math.max(h.hitstun ?? 0, 8);
        vic.abilityStun = !!h.ability;
        vic.vx = pushDir * push;
        if (vic.alt > 0) vic.vy = Math.max(vic.vy, 6); // little pop when hit in the air
        vic.crouch = vic.crouch && vic.alt === 0;
      }
      if (stunning || blocked) {
        vic.blocking = false;
        vic.buffered = null;
      }
    } else if (pure && push && vic.hp > 0) {
      vic.vx = pushDir * push;
    }
    // At the wall the attacker gets pushed back instead, so nobody gets pinned forever.
    if (h.kind === 'melee' && push && (vic.x <= PHYS.wallMargin + 1 || vic.x >= ARENA_WIDTH - PHYS.wallMargin - 1) && att.alt === 0 && att !== vic) {
      att.x = Math.max(PHYS.wallMargin, Math.min(ARENA_WIDTH - PHYS.wallMargin, att.x - pushDir * push * 2));
    }
    if (vic.hp <= 0 && vic.revive > 0) this.engine.doRevive(vic);

    const kind: FightFx['kind'] = blocked ? 'block' : h.knockdown ? 'trip' : 'hit';
    if (damage > 0 || !shattered) this.pushFx({ kind, x, alt, damage, move: h.name, victim: vic.key });
    const res: SimHit = { attacker: att.key, victim: vic.key, move: h.name, damage, blocked, hp: vic.hp, abilitySlot: h.slot ?? null };
    this.tickHits.push(res);
    if (damage > 0) {
      this.engine.hpChanged(vic);
      if (att !== vic) {
        this.engine.trigger(vic, 'onHit');
        if (h.kind !== 'pure') this.engine.trigger(att, 'onLandHit');
      }
    }
    return res;
  }

  /** Heals (Enraged can't heal, Poisoned heals half). Never above 150% of max. Returns HP gained. */
  heal(f: Fighter, amount: number): number {
    if (f.hp <= 0 || this.has(f, 'Enraged')) return 0;
    if (this.has(f, 'Poisoned')) amount /= 2;
    const cap = Math.round(f.maxHp * LIMITS.maxHpFactor);
    const before = f.hp;
    f.hp = Math.min(cap, Math.round((f.hp + amount) * 10) / 10);
    f.hp = Math.round(f.hp);
    const gained = f.hp - before;
    if (gained > 0) this.pushFx({ kind: 'heal', x: f.x, alt: f.alt + this.height(f) + 10, damage: gained, move: 'heal', victim: f.key });
    return gained;
  }

  setState(f: Fighter, s: State): void {
    f.state = s;
    f.stateTick = 0;
    if (s !== 'attack') {
      f.move = null;
      f.abilitySlot = null;
      f.castExtra = 0;
      f.pendingCast = null;
    }
    if (s !== 'hitstun') f.abilityStun = false;
  }

  private checkEnd(): void {
    const t = this.tick;
    if (this.phase === 'fight') {
      const koA = this.a.hp <= 0;
      const koB = this.b.hp <= 0;
      const timeUp = t >= this.fightStartTick + this.fightTicks;
      if (koA || koB) {
        this.phase = 'ko';
        this.winner = koA && koB ? 'draw' : koA ? 'b' : 'a';
      } else if (timeUp) {
        this.phase = 'timeup';
        // Ties go to HP percentage (the room flips a coin if that's equal too).
        const pa = this.a.hp / this.a.maxHp;
        const pb = this.b.hp / this.b.maxHp;
        this.winner = pa === pb ? 'draw' : pa > pb ? 'a' : 'b';
      }
      if (this.winner) {
        this.endingStart = t;
        this.engine.clearAll();
        for (const f of [this.a, this.b]) {
          f.buffered = null;
          f.statuses.clear();
          f.mods = [];
          f.shield = 0;
          f.hold = null;
          f.slide = null;
          f.toggleStart = [-1, -1, -1];
          if (f.hp <= 0) {
            this.setState(f, 'ko');
            f.vx = (f.x < this.foe(f).x ? -1 : 1) * 8;
            if (f.alt === 0) { f.vy = 10; f.alt = 0.01; }
          } else if (f.alt > 0 && f.vy === 0) f.vy = -1; // drop anyone left floating
        }
      }
    } else if ((this.phase === 'ko' || this.phase === 'timeup') && t - this.endingStart >= ENDING_TICKS) {
      this.phase = 'over';
    }
    // Once decided, the winner cheers as soon as they are free and on the floor.
    if (this.winner && this.winner !== 'draw') {
      const w = this.winner === 'a' ? this.a : this.b;
      if (w.state === 'free' && w.alt === 0) {
        this.setState(w, 'win');
        w.vx = 0;
      }
    }
  }

  private updatePose(f: Fighter): void {
    const st = this.stats(f);
    if (st.frozenPose && this.live) {
      f.poseStart++; // the pose stays exactly as it was
      return;
    }
    let pose: FighterPose;
    if (!st.canAct && this.live) pose = st.sleeping ? 'down' : 'hit';
    else if (f.hold) pose = 'cast';
    else switch (f.state) {
      case 'attack': pose = f.move!; break;
      case 'hitstun': pose = 'hit'; break;
      case 'blockstun': pose = 'blockHit'; break;
      case 'down': pose = 'down'; break;
      case 'ko': pose = 'ko'; break;
      case 'win': pose = 'win'; break;
      default:
        if (f.alt > 0) pose = 'jump';
        else if (f.blocking) pose = f.crouch ? 'crouchBlock' : 'block';
        else if (f.crouch) pose = 'crouch';
        else if (Math.abs(f.vx) > 0.5) pose = 'walk';
        else pose = 'idle';
    }
    if (pose !== f.pose) {
      f.pose = pose;
      f.poseStart = this.tick;
    }
  }

  // ------------------------------------------------------------------------- views

  extras(f: Fighter): FighterExtras {
    const st = this.stats(f);
    const glow = st.invulnerable ? 'invulnerable' : st.intangible ? 'intangible' : f.counter ? 'counter'
      : this.hasMod(f, 'reflect') ? 'reflect' : st.armor ? 'armor' : this.has(f, 'Frozen') ? 'frozen'
      : this.hasMod(f, 'timeStop') ? 'timeStop' : null;
    let charge: number | null = null;
    if (f.hold?.kind === 'charge') charge = Math.min(1, (this.tick - f.hold.start) / (2 * FIGHT_TICK_HZ));
    else if (f.hold || f.toggleStart.some((t) => t >= 0)) charge = 1;
    return {
      statuses: [...f.statuses.keys()],
      scale: Math.round(st.scale * 100) / 100,
      alpha: st.stealth ? 0.12 : 1,
      shield: Math.round(f.shield),
      glow,
      charge,
    };
  }

  fighterFrame(f: Fighter, net: Pick<FighterFrame, 'ping' | 'delay' | 'via'> | number | null): FighterFrame {
    const n = typeof net === 'object' && net !== null ? net : { ping: net, delay: 0, via: null };
    return {
      x: Math.round(f.x * 10) / 10,
      alt: Math.round(f.alt * 10) / 10,
      face: f.face,
      pose: f.pose,
      poseTick: this.tick - f.poseStart,
      hp: f.hp,
      held: [...f.held],
      ping: n.ping,
      delay: n.delay,
      via: n.via,
      ex: this.extras(f),
    };
  }

  projectileFrames(): ProjectileFrame[] {
    return this.engine.projectileFrames();
  }
}
