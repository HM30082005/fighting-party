/**
 * Stage 4 fighting core: a deterministic 60 tick/s simulation of one match.
 *
 * The server is the only source of truth. Inputs are queued for the tick they should
 * land on (see LagEqualizer for how that tick is chosen), so the sim itself never looks
 * at wall-clock time and the same inputs always give the same fight.
 *
 * Coordinates: x is a fighter's centre in big-screen pixels (0..ARENA_WIDTH), alt is the
 * height of their feet above the floor. Fighter a starts on the left, b on the right.
 */
import {
  ARENA_WIDTH,
  FIGHT_MAX_HP,
  FIGHT_TICK_HZ,
  FIGHT_TIME_S,
  type FightButton,
  type FightFx,
  type FighterFrame,
  type FighterPose,
  type ProjectileFrame,
} from '@fp/shared';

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
  projectileSpeed: 13,
  projectileRadius: 26,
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
  projectile?: boolean;
  air?: boolean;
}

/** The standard moves every fighter shares. Abilities are a placeholder fireball until stage 8. */
export const MOVES: Record<MoveKey, MoveSpec> = {
  punch: { name: 'punch', startup: 4, active: 2, recovery: 8, damage: 5, from: 10, reach: 108, low: 145, high: 195, hitstun: 16, blockstun: 10, push: 7 },
  kick: { name: 'kick', startup: 6, active: 3, recovery: 10, damage: 8, from: 10, reach: 128, low: 65, high: 135, hitstun: 20, blockstun: 12, push: 10 },
  backKick: { name: 'back kick', startup: 9, active: 3, recovery: 14, damage: 8, from: 20, reach: 165, low: 85, high: 150, hitstun: 22, blockstun: 14, push: 14 },
  lowKick: { name: 'low kick', startup: 5, active: 3, recovery: 12, damage: 6, from: 10, reach: 135, low: 0, high: 40, hitstun: 0, blockstun: 12, push: 6, knockdown: true },
  airPunch: { name: 'air punch', startup: 3, active: 6, recovery: 6, damage: 5, from: 10, reach: 100, low: 90, high: 170, hitstun: 16, blockstun: 10, push: 7, air: true },
  airKick: { name: 'air kick', startup: 5, active: 10, recovery: 6, damage: 7, from: 10, reach: 110, low: -20, high: 80, hitstun: 18, blockstun: 10, push: 9, air: true },
  cast: { name: 'ability', startup: 10, active: 1, recovery: 16, damage: 12, from: 0, reach: 0, low: 90, high: 150, hitstun: 20, blockstun: 14, push: 12, projectile: true },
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

export interface Fighter {
  id: string;
  key: 'a' | 'b';
  x: number;
  alt: number;
  vx: number;
  vy: number;
  face: 1 | -1;
  hp: number;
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
}

interface Projectile {
  id: number;
  owner: 'a' | 'b';
  x: number;
  alt: number;
  dir: 1 | -1;
  slot: number;
}

interface QueuedInput {
  tick: number;
  seq: number;
  side: 'a' | 'b';
  button: FightButton;
  down: boolean;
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

export class FightSim {
  readonly a: Fighter;
  readonly b: Fighter;
  tick = 0;
  phase: SimPhase = 'intro';
  winner: 'a' | 'b' | 'draw' | null = null;
  projectiles: Projectile[] = [];
  private queue: QueuedInput[] = [];
  private seq = 0;
  private nextProjectileId = 1;
  private endingStart = 0;
  private fx: FightFx[] = [];

  constructor(
    aId: string,
    bId: string,
    /** Cooldown in seconds for each ability slot of each fighter. */
    private readonly cooldowns: (id: string) => number[],
    opts: { introTicks?: number; fightTicks?: number } = {},
  ) {
    const mid = ARENA_WIDTH / 2;
    this.a = this.newFighter(aId, 'a', mid - PHYS.startGap / 2, 1);
    this.b = this.newFighter(bId, 'b', mid + PHYS.startGap / 2, -1);
    this.fightStartTick = Math.max(0, opts.introTicks ?? INTRO_TICKS);
    this.fightTicks = Math.max(1, opts.fightTicks ?? FIGHT_TICKS);
    if (this.fightStartTick === 0) this.phase = 'fight';
  }

  /** Tick when the countdown ends and inputs start to count. */
  readonly fightStartTick: number;
  readonly fightTicks: number;

  private newFighter(id: string, key: 'a' | 'b', x: number, face: 1 | -1): Fighter {
    return {
      id, key, x, alt: 0, vx: 0, vy: 0, face, hp: FIGHT_MAX_HP,
      held: new Set(), state: 'free', stateTick: 0, stun: 0, move: null, moveHit: false, abilitySlot: null,
      crouch: false, blocking: false, buffered: null, abilityReadyTick: [0, 0, 0], pose: 'idle', poseStart: 0,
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

  get timeLeftTicks(): number {
    const end = this.phase === 'ko' || this.phase === 'timeup' || this.phase === 'over' ? this.endingStart : this.tick;
    return Math.max(0, this.fightStartTick + this.fightTicks - Math.max(end, this.fightStartTick));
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

  /** Advance one tick. */
  step(): StepResult {
    const result: StepResult = { hits: [], casts: [] };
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

    // 2. Each fighter decides what to do and moves.
    for (const f of [this.a, this.b]) this.think(f, live, result);
    for (const f of [this.a, this.b]) this.move(f);
    this.separate();

    // 3. Attacks and projectiles (both fighters at once, so trades are possible).
    if (this.phase === 'fight' || this.phase === 'ko' || this.phase === 'timeup') {
      const pending: { att: Fighter; vic: Fighter; spec: MoveSpec; slot: number | null; x: number; alt: number }[] = [];
      for (const att of [this.a, this.b]) {
        const spec = att.move ? MOVES[att.move] : null;
        if (att.state !== 'attack' || !spec || spec.projectile || att.moveHit) continue;
        const active = att.stateTick > spec.startup && att.stateTick <= spec.startup + spec.active;
        if (!active) continue;
        const vic = this.foe(att);
        const contact = this.meleeContact(att, vic, spec);
        if (contact) pending.push({ att, vic, spec, slot: null, x: contact.x, alt: contact.alt });
      }
      this.stepProjectiles(pending);
      if (this.phase === 'fight') {
        for (const p of pending) {
          p.att.moveHit = p.att.state === 'attack' ? true : p.att.moveHit;
          result.hits.push(this.applyHit(p.att, p.vic, p.spec, p.slot, p.x, p.alt));
        }
      }
    }

    // 4. Facing, poses, KO and the clock.
    for (const f of [this.a, this.b]) {
      if (f.state === 'free' && f.alt === 0) {
        const dx = this.foe(f).x - f.x;
        if (Math.abs(dx) > 4) f.face = dx > 0 ? 1 : -1;
      }
      this.updatePose(f);
    }
    this.checkEnd();
    return result;
  }

  private applyInput(f: Fighter, button: FightButton, down: boolean): void {
    if (!down) {
      f.held.delete(button);
      return;
    }
    f.held.add(button);
    if (ATTACK_BUTTONS.has(button)) {
      const back: FightButton = f.face === 1 ? 'left' : 'right';
      f.buffered = { button, back: f.held.has(back), down: f.held.has('down'), expires: this.tick + this.busyFor(f) + PHYS.bufferTicks };
    }
  }

  /** Ticks until this fighter can act again (0 if free now). */
  private busyFor(f: Fighter): number {
    if (f.state === 'attack' && f.move) {
      const m = MOVES[f.move];
      return Math.max(0, m.startup + m.active + m.recovery - f.stateTick);
    }
    if (f.state === 'hitstun' || f.state === 'blockstun' || f.state === 'down') return Math.max(0, f.stun);
    return 0;
  }

  private think(f: Fighter, live: boolean, result: StepResult): void {
    const grounded = f.alt === 0 && f.vy === 0;
    f.stateTick++;
    switch (f.state) {
      case 'hitstun':
      case 'blockstun':
      case 'down':
        if (--f.stun <= 0 && (grounded || f.state === 'blockstun')) this.setState(f, 'free');
        return;
      case 'ko':
      case 'win':
        if (grounded) f.vx *= 0.8;
        return;
      case 'attack': {
        const spec = MOVES[f.move!];
        if (spec.projectile && f.stateTick === spec.startup) {
          this.projectiles.push({ id: this.nextProjectileId++, owner: f.key, x: f.x + f.face * 60, alt: 110, dir: f.face, slot: f.abilitySlot ?? 0 });
        }
        // Air attacks end when you land; ground attacks when their frames run out.
        if (spec.air && grounded) this.setState(f, 'free');
        else if (f.stateTick >= spec.startup + spec.active + spec.recovery) this.setState(f, 'free');
        if (f.state === 'attack') return;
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
    if (f.buffered && f.buffered.expires < this.tick) f.buffered = null;
    if (f.buffered) {
      const move = this.pickMove(f, f.buffered, grounded);
      if (move) {
        const { key, slot } = move;
        f.buffered = null;
        if (slot !== null) {
          f.abilityReadyTick[slot] = this.tick + Math.round((this.cooldowns(f.id)[slot] ?? 10) * FIGHT_TICK_HZ);
          result.casts.push({ side: f.key, slot });
        }
        this.setState(f, 'attack');
        f.move = key;
        f.abilitySlot = slot;
        f.moveHit = false;
        f.crouch = key === 'lowKick';
        f.blocking = false;
        if (grounded) f.vx = 0;
        return;
      }
    }
    if (!grounded) return; // in the air you keep your jump arc
    f.crouch = f.held.has('down');
    f.blocking = f.held.has('block');
    f.vx = 0;
    if (f.blocking || f.crouch) return;
    const dir = (f.held.has('right') ? 1 : 0) - (f.held.has('left') ? 1 : 0);
    if (f.held.has('up')) {
      f.vy = PHYS.jumpVy;
      f.vx = dir * PHYS.jumpVx;
      f.alt = 0.01; // leave the floor this tick
      return;
    }
    if (dir) f.vx = dir * (dir === f.face ? PHYS.walk : PHYS.backWalk);
  }

  /** Which move a buffered press turns into right now, or null to keep waiting. */
  private pickMove(f: Fighter, b: Buffered, grounded: boolean): { key: MoveKey; slot: number | null } | null {
    if (b.button === 'punch') return { key: grounded ? 'punch' : 'airPunch', slot: null };
    if (b.button === 'kick') {
      if (!grounded) return { key: 'airKick', slot: null };
      if (b.down || f.held.has('down')) return { key: 'lowKick', slot: null };
      return { key: b.back ? 'backKick' : 'kick', slot: null };
    }
    const slot = Number(b.button.slice(2));
    if (f.abilityReadyTick[slot]! > this.tick) {
      f.buffered = null; // cooling down: drop the press
      return null;
    }
    if (!grounded) return null; // wait until landing (if the buffer lasts)
    return { key: 'cast', slot };
  }

  private move(f: Fighter): void {
    if (f.alt > 0 || f.vy > 0) {
      f.alt += f.vy;
      f.vy -= PHYS.gravity;
      f.x += f.vx;
      if (f.alt <= 0) {
        f.alt = 0;
        f.vy = 0;
        if (f.state === 'free' || f.state === 'attack') f.vx = 0;
        if (f.state === 'hitstun' && f.stun <= 0) this.setState(f, 'free');
      }
    } else {
      f.x += f.vx;
      if (f.state === 'hitstun' || f.state === 'blockstun' || f.state === 'down') f.vx *= 0.8;
    }
    const min = PHYS.wallMargin;
    const max = ARENA_WIDTH - PHYS.wallMargin;
    f.x = Math.max(min, Math.min(max, f.x));
  }

  /** Bodies can't overlap: push both apart (whoever is against a wall stays put). */
  private separate(): void {
    const { a, b } = this;
    const lowA = a.alt, highA = a.alt + this.height(a);
    const lowB = b.alt, highB = b.alt + this.height(b);
    // A jump high enough clears the other fighter, so you can jump over them.
    if (lowA > highB - 60 || lowB > highA - 60) return;
    const dx = b.x - a.x;
    const gap = Math.abs(dx);
    if (gap >= PHYS.minGap) return;
    const dir = dx === 0 ? (a.face === 1 ? 1 : -1) : Math.sign(dx);
    const need = PHYS.minGap - gap;
    const min = PHYS.wallMargin;
    const max = ARENA_WIDTH - PHYS.wallMargin;
    let ax = a.x - (dir * need) / 2;
    let bx = b.x + (dir * need) / 2;
    if (ax < min) { bx += min - ax; ax = min; }
    if (ax > max) { bx -= ax - max; ax = max; }
    if (bx < min) { ax += min - bx; bx = min; }
    if (bx > max) { ax -= bx - max; bx = max; }
    a.x = ax;
    b.x = bx;
  }

  private height(f: Fighter): number {
    if (f.state === 'down' || f.state === 'ko') return 40;
    return f.crouch ? PHYS.crouchHeight : PHYS.standHeight;
  }

  private invulnerable(f: Fighter): boolean {
    return f.state === 'down' || f.state === 'ko';
  }

  private meleeContact(att: Fighter, vic: Fighter, spec: MoveSpec): { x: number; alt: number } | null {
    if (this.invulnerable(vic)) return null;
    const x1 = att.x + att.face * spec.from;
    const x2 = att.x + att.face * spec.reach;
    const hx1 = Math.min(x1, x2);
    const hx2 = Math.max(x1, x2);
    const hy1 = att.alt + spec.low;
    const hy2 = att.alt + spec.high;
    const vx1 = vic.x - PHYS.halfWidth;
    const vx2 = vic.x + PHYS.halfWidth;
    const vy1 = vic.alt;
    const vy2 = vic.alt + this.height(vic);
    if (hx2 < vx1 || hx1 > vx2 || hy2 < vy1 || hy1 > vy2) return null;
    return { x: att.face === 1 ? Math.max(hx1, vx1) : Math.min(hx2, vx2), alt: (Math.max(hy1, vy1) + Math.min(hy2, vy2)) / 2 };
  }

  private stepProjectiles(pending: { att: Fighter; vic: Fighter; spec: MoveSpec; slot: number | null; x: number; alt: number }[]): void {
    const r = PHYS.projectileRadius;
    for (const p of this.projectiles) p.x += p.dir * PHYS.projectileSpeed;
    // Two fireballs that meet cancel out.
    for (const p of this.projectiles) {
      for (const q of this.projectiles) {
        if (p !== q && p.owner !== q.owner && Math.abs(p.x - q.x) < r * 2 && p.x !== -1e9 && q.x !== -1e9) {
          this.fx.push({ kind: 'block', x: (p.x + q.x) / 2, alt: p.alt, damage: 0, move: 'clash', victim: p.owner, tick: this.tick });
          p.x = q.x = -1e9;
        }
      }
    }
    for (const p of this.projectiles) {
      if (p.x === -1e9) continue;
      const att = p.owner === 'a' ? this.a : this.b;
      const vic = this.foe(att);
      if (this.invulnerable(vic)) continue;
      const hit =
        p.x + r > vic.x - PHYS.halfWidth && p.x - r < vic.x + PHYS.halfWidth &&
        p.alt + r > vic.alt && p.alt - r < vic.alt + this.height(vic);
      if (hit) {
        pending.push({ att, vic, spec: MOVES.cast, slot: p.slot, x: p.x, alt: p.alt });
        p.x = -1e9;
      }
    }
    this.projectiles = this.projectiles.filter((p) => p.x > -100 && p.x < ARENA_WIDTH + 100);
  }

  private applyHit(att: Fighter, vic: Fighter, spec: MoveSpec, slot: number | null, x: number, alt: number): SimHit {
    const fromDir = Math.sign(att.x - vic.x) || -att.face;
    const pushDir = -fromDir as 1 | -1;
    const facingAttacker = vic.face === fromDir;
    const canBlock = (vic.state === 'free' && vic.blocking && vic.alt === 0) || vic.state === 'blockstun';
    const blocked = canBlock && facingAttacker;
    const damage = blocked ? Math.max(1, Math.round(spec.damage * PHYS.blockFactor)) : spec.damage;
    vic.hp = Math.max(0, vic.hp - damage);
    vic.buffered = null;
    if (blocked) {
      this.setState(vic, 'blockstun');
      vic.stun = spec.blockstun;
      vic.vx = pushDir * spec.push * 0.7;
    } else if (spec.knockdown && vic.alt === 0) {
      this.setState(vic, 'down');
      vic.stun = DOWN_TICKS;
      vic.vx = pushDir * spec.push;
      vic.crouch = false;
    } else {
      this.setState(vic, 'hitstun');
      vic.stun = Math.max(spec.hitstun, 8);
      vic.vx = pushDir * spec.push;
      if (vic.alt > 0) vic.vy = Math.max(vic.vy, 6); // little pop when hit in the air
      vic.crouch = vic.crouch && vic.alt === 0;
    }
    vic.blocking = false;
    // At the wall the attacker gets pushed back instead, so nobody gets pinned forever.
    if ((vic.x <= PHYS.wallMargin + 1 || vic.x >= ARENA_WIDTH - PHYS.wallMargin - 1) && att.alt === 0 && !spec.projectile) {
      att.x -= pushDir * spec.push * 2;
    }
    const kind: FightFx['kind'] = blocked ? 'block' : spec.knockdown ? 'trip' : 'hit';
    this.fx.push({ kind, x, alt, damage, move: spec.name, victim: vic.key, tick: this.tick });
    return { attacker: att.key, victim: vic.key, move: spec.name, damage, blocked, hp: vic.hp, abilitySlot: slot };
  }

  private setState(f: Fighter, s: State): void {
    f.state = s;
    f.stateTick = 0;
    if (s !== 'attack') {
      f.move = null;
      f.abilitySlot = null;
    }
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
        this.winner = this.a.hp === this.b.hp ? 'draw' : this.a.hp > this.b.hp ? 'a' : 'b';
      }
      if (this.winner) {
        this.endingStart = t;
        this.projectiles = [];
        for (const f of [this.a, this.b]) {
          f.buffered = null;
          if (f.hp <= 0) {
            this.setState(f, 'ko');
            f.vx = (f.x < this.foe(f).x ? -1 : 1) * 8;
            if (f.alt === 0) { f.vy = 10; f.alt = 0.01; }
          }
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
    let pose: FighterPose;
    switch (f.state) {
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
        else if (f.vx !== 0) pose = 'walk';
        else pose = 'idle';
    }
    if (pose !== f.pose) {
      f.pose = pose;
      f.poseStart = this.tick;
    }
  }

  // ------------------------------------------------------------------------- views

  fighterFrame(f: Fighter, ping: number | null): FighterFrame {
    return {
      x: Math.round(f.x * 10) / 10,
      alt: Math.round(f.alt * 10) / 10,
      face: f.face,
      pose: f.pose,
      poseTick: this.tick - f.poseStart,
      hp: f.hp,
      held: [...f.held],
      ping,
    };
  }

  projectileFrames(): ProjectileFrame[] {
    return this.projectiles.map((p) => ({ id: p.id, x: Math.round(p.x), alt: p.alt, dir: p.dir, owner: p.owner }));
  }
}
