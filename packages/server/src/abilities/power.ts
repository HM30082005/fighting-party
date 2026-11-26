/**
 * Power score: the server prices every building block from its numbers (damage, duration,
 * area, how much control it takes away), adds them up, and divides by the cooldown. 100 is an
 * average ability. The AI never sets the score.
 *
 * Prices are in "damage points": 1 = one HP of damage that surely lands.
 */
import {
  ABILITY_LIMITS as L,
  EFFECT_SPECS,
  GOOD_STATUSES,
  ROLE_BANDS,
  ROLE_ODDS,
  type Ability,
  type AbilityRole,
  type Effect,
  type StatusName,
} from '@fp/shared';

/** What one second of each status is worth when it's on the opponent (or the price of losing it). */
export const STATUS_VALUE: Record<StatusName, number> = {
  Burning: 2, Soaked: 0.6, Shocked: 1.5, Frozen: 7, Poisoned: 2, Drunk: 2, Stinky: 1.8, Slowed: 2,
  Weakened: 2.7, Vulnerable: 2.7, Marked: 1.6, Stunned: 10, Rooted: 3, Silenced: 3, Confused: 3,
  Enraged: 1.5, Hyped: 1.8, Shielded: 1,
};

/** How surely an attack connects. */
const RELIABILITY: Record<string, number> = {
  strike: 0.75, projectile: 0.8, beam: 0.8, burstSelf: 0.6, burstOpponent: 0.85, multiHit: 0.75,
  bomb: 0.5, counter: 0.5, groundPound: 0.6, grab: 0.7,
};
/** How surely on-opponent effects reach without an attack, by the ability's target. */
const TARGET_RELIABILITY: Record<string, number> = {
  opponent: 1, arena: 1, phone: 1, self: 1, projectile: 0.8, areaSelf: 0.6, areaOpponent: 0.75,
};
/** Per second of every status a passive trigger is "worth" compared with pressing a button. */
const TRIGGER_FACTOR: Record<string, number> = {
  onHit: 1, onLandHit: 1, onBlock: 0.6, onJump: 0.9, onLand: 0.9, belowHp: 0.5, every: 1, onFoeAbility: 0.7, onStatus: 0.6,
};

const v = (e: Effect, k: string) => Number(e[k] ?? 0);
const p100 = (e: Effect, k = 'pct') => v(e, k) / 100;

/** Price of one effect, ignoring how surely it lands. */
export function effectValue(e: Effect): number {
  const d = v(e, 'duration');
  switch (e.kind) {
    case 'strike': return v(e, 'damage') * (0.85 + v(e, 'reach') / 220 * 0.3);
    case 'projectile': return v(e, 'damage') * (0.9 + (e.path === 'homing' ? 0.25 : e.path === 'boomerang' ? 0.15 : 0));
    case 'beam': return v(e, 'dps') * d;
    case 'burst': return v(e, 'damage') * (0.8 + v(e, 'radius') / 300 * 0.4);
    case 'multiHit': return v(e, 'hits') * v(e, 'damage');
    case 'bomb': return v(e, 'damage') * (0.8 + v(e, 'radius') / 300 * 0.4);
    case 'dot': return v(e, 'dps') * d * 0.9;
    case 'execute': return v(e, 'damage') * (1 + p100(e, 'bonus') * 0.3);
    case 'percentDamage': return v(e, 'pct') * 0.6;
    case 'counter': return v(e, 'damage') * (0.6 + v(e, 'window'));
    case 'recoil': return v(e, 'damage') * (1 - p100(e, 'selfPct') * 0.7);

    case 'dash': return 3 + Math.abs(v(e, 'distance')) / 100;
    case 'teleport': return 6;
    case 'superJump': return 2 + v(e, 'power') * 1.5;
    case 'airJump': return 3 * v(e, 'count') * (d / 6);
    case 'hover': return 2 * d;
    case 'groundPound': return v(e, 'damage') * (0.8 + v(e, 'radius') / 300 * 0.4);
    case 'wallBounce': return v(e, 'damage') + 4;
    case 'pull': case 'push': return v(e, 'strength') / 50;
    case 'swap': return 5;
    case 'intangible': return 12 * d;
    case 'speedBurst': return p100(e) * d * 6;

    case 'shield': return v(e, 'amount') * 0.8 * Math.min(1, d / 5);
    case 'blockBoost': return p100(e) * d * 3;
    case 'invulnerable': return 14 * d;
    case 'reflect': return 5 * d;
    case 'dodge': return p100(e, 'chance') * d * 8;
    case 'armor': return 3 * d;
    case 'thorns': return p100(e) * d * 8;
    case 'heal': return v(e, 'amount') * 1.1;
    case 'regen': return v(e, 'hps') * d;
    case 'lifesteal': return p100(e) * d * 8;
    case 'cleanse': return e.who === 'opponent' ? 4 : 6;
    case 'revive': return v(e, 'hp') * 1.2;

    case 'damageUp': return p100(e) * d * 10;
    case 'attackSpeed': return p100(e) * d * 7;
    case 'moveSpeed': return p100(e) * d * 5;
    case 'jumpUp': return p100(e) * d * 2;
    case 'grow': return p100(e) * d * 6;
    case 'shrink': return p100(e) * d * 4;
    case 'cooldownDown': return p100(e) * d * 6;
    case 'crit': return p100(e, 'chance') * d * 10;
    case 'nextHitDouble': return 8 * Math.min(1, d / 4);
    case 'rage': return p100(e) * d * 6;
    case 'stealth': return 3 * d;
    case 'hyped': return p100(e) * d * 12;
    case 'knockbackImmune': return 1.5 * d;

    case 'slow': return p100(e) * d * 6;
    case 'weaken': return p100(e) * d * 9;
    case 'vulnerable': return p100(e) * d * 9;
    case 'heavy': return 1.5 * d;
    case 'silence': return 3 * d;
    case 'disarm': return 3.5 * d;
    case 'root': return 3 * d;
    case 'cooldownUp': return p100(e) * d * 4;
    case 'shrinkFoe': return p100(e) * d * 5;
    case 'mark': return v(e, 'bonus');
    case 'confuse': return 3 * d;
    case 'drunk': return 2 * d;
    case 'slippery': return 2 * d;
    case 'sleep': return 4 * d;
    case 'fear': return 4 * d;
    case 'taunt': return 2.5 * d;
    case 'stinky': return v(e, 'dps') * d;

    case 'stun': return 10 * d;
    case 'freeze': return 7 * d;
    case 'knockUp': return 4 + v(e, 'damage') + v(e, 'height') / 100;
    case 'grab': return v(e, 'damage') + 3;
    case 'trapZone': return v(e, 'root') * 6 * 0.5 + d * 0.3;
    case 'wall': return 2 * d;
    case 'timeStop': return 14 * d;
    case 'gravityFlip': return 5 * d;

    case 'minion': return (v(e, 'damage') * d) / 1.5 * 0.5 + v(e, 'hp') * 0.2;
    case 'turret': return v(e, 'damage') * (d / v(e, 'rate')) * 0.5;
    case 'decoy': return 3 * d;
    case 'hazard': return v(e, 'dps') * d * 0.5 + (e.status !== 'none' ? statusValue(e.status as StatusName, 2) * 0.5 : 0);
    case 'healZone': return v(e, 'hps') * d * 0.6;
    case 'rain': return v(e, 'damage') * v(e, 'count') * 0.4;
    case 'cloud': return v(e, 'dps') * d * 0.8 + (e.status !== 'none' ? statusValue(e.status as StatusName, d) * 0.5 : 0);

    case 'roulette': return (e.options ?? []).reduce((s, o) => s + effectValue(o), 0) / Math.max(1, e.options?.length ?? 1);
    case 'gamble': return (e.options?.[0] ? effectValue(e.options[0]) : 0) * 0.2 + 2;
    case 'hpSwap': return 15;
    case 'copycat': return 10;
    case 'transform': return (e.form === 'tiny' ? 3 : 4) * d;
    case 'arena': return e.mode === 'slowmo' || e.mode === 'lowGravity' ? 2 : 1.5;
    case 'phone': return phoneValue(e);
    case 'applyStatus': {
      const s = e.status as StatusName;
      const val = statusValue(s, d);
      const good = GOOD_STATUSES.includes(s);
      if (e.on === 'self') return good ? val : -val * 0.7;
      return good ? -val * 0.5 : val;
    }
  }
  return 0;
}

function phoneValue(e: Effect): number {
  const per: Record<string, number> = { buzz: 1, hideButton: 2.5, shuffle: 2, flipDpad: 3, fakeMessage: 1 };
  return (per[String(e.trick ?? 'buzz')] ?? 1) * v(e, 'duration');
}

export function statusValue(s: StatusName, seconds: number): number {
  return STATUS_VALUE[s] * seconds;
}

function reliabilityOf(e: Effect): number {
  if (e.kind === 'burst') return e.at === 'opponent' ? RELIABILITY.burstOpponent! : RELIABILITY.burstSelf!;
  return RELIABILITY[e.kind] ?? 1;
}

function conditionFactor(e: Effect): number {
  const c = e.if;
  if (!c) return 1;
  switch (c.kind) {
    case 'chance': return (c.value ?? 50) / 100;
    case 'foeHas': case 'selfHas': return 0.4;
    case 'selfHpBelow': case 'foeHpBelow': return Math.max(0.15, (c.value ?? 30) / 100);
    case 'selfAirborne': case 'foeAirborne': return 0.3;
  }
  return 1;
}

/** Value of everything the ability does when used once at full power (before cooldown). */
export function abilityValue(a: Ability): number {
  const delivery = a.effects.find((e) => EFFECT_SPECS[e.kind].role === 'delivery');
  const riderReach = delivery ? reliabilityOf(delivery) : TARGET_RELIABILITY[a.target] ?? 1;
  let total = 0;
  for (const e of a.effects) {
    const role = EFFECT_SPECS[e.kind].role;
    let val = effectValue(e);
    if (role === 'delivery') val *= reliabilityOf(e);
    else if (role === 'rider') val *= riderReach;
    val *= conditionFactor(e);
    if (e.delay) val *= 1 - Math.min(0.3, e.delay * 0.1);
    total += val;
  }
  if (a.cost?.hp) total -= a.cost.hp;
  if (a.cost?.status) {
    const good = GOOD_STATUSES.includes(a.cost.status);
    total += (good ? 0.5 : -0.7) * statusValue(a.cost.status, a.cost.duration ?? 3);
  }
  // How it's used.
  switch (a.activation) {
    case 'charge': total *= 0.95; break;
    case 'channel': total *= 1.6; break;
    case 'toggle': total *= 1.5; break;
    case 'passive': total *= (TRIGGER_FACTOR[a.trigger?.on ?? 'onHit'] ?? 1) * 1.15; break;
  }
  return Math.max(0, total);
}

/** Seconds between uses, as far as power goes. */
export function effectiveCooldown(a: Ability): number {
  if (a.activation === 'ultimate') return 28;
  if (a.activation === 'passive' && a.trigger?.on === 'every') return Math.max(a.cooldown, a.trigger.value ?? 0);
  if (a.activation === 'toggle') return a.cooldown + 4;
  return a.cooldown;
}

/** 100 = average. Average means about 1.5 sure damage points a second. */
export function powerScore(a: Ability): number {
  return Math.round((abilityValue(a) / (effectiveCooldown(a) * 1.5)) * 100);
}

/** Multiplies every "power" number by m (clamped into its limits). */
export function scaleAbility(a: Ability, m: number): Ability {
  const scaleEffect = (e: Effect): Effect => {
    const out: Effect = { ...e };
    for (const [key, p] of Object.entries(EFFECT_SPECS[e.kind].params)) {
      if (p.type !== 'num' || !p.power) continue;
      const x = Number(e[key]);
      const y = Math.min(p.max, Math.max(p.min, x * m));
      out[key] = p.int ? Math.round(y) : Math.round(y * 100) / 100;
    }
    if (e.options) out.options = e.options.map(scaleEffect);
    return out;
  };
  return { ...a, effects: a.effects.map(scaleEffect) };
}

export interface BalanceResult {
  ability: Ability;
  before: number;
  score: number;
  inBand: boolean;
  /** What was changed to get there. */
  changed: 'nothing' | 'numbers' | 'numbers+cooldown';
}

/**
 * Moves an ability's score into its role's band: first by scaling its numbers, then (when the
 * numbers hit their limits) by changing the cooldown. Never regenerates.
 */
export function balanceToRole(a: Ability, role: AbilityRole): BalanceResult {
  const [lo, hi] = ROLE_BANDS[role];
  const before = powerScore(a);
  if (before >= lo && before <= hi) return { ability: a, before, score: before, inBand: true, changed: 'nothing' };
  const target = before < lo ? lo + (hi - lo) * 0.15 : hi - (hi - lo) * 0.15;

  // Scores only grow with m, so a binary search finds the scale.
  let low = 0.02;
  let high = 30;
  let best = a;
  for (let i = 0; i < 40; i++) {
    const mid = Math.sqrt(low * high);
    const s = powerScore(scaleAbility(a, mid));
    if (s < target) low = mid;
    else high = mid;
  }
  best = scaleAbility(a, before < lo ? high : low);
  let score = powerScore(best);
  let changed: BalanceResult['changed'] = 'numbers';
  if (score < lo || score > hi) {
    // Numbers are at their limits: the cooldown makes up the rest.
    const value = abilityValue(best);
    const wantCd = value > 0 ? (value * 100) / (1.5 * target) : L.maxCooldown;
    const extra = effectiveCooldown(best) - best.cooldown;
    const cd = Math.min(L.maxCooldown, Math.max(L.minCooldown, Math.round((wantCd - extra) * 10) / 10));
    best = { ...best, cooldown: cd };
    score = powerScore(best);
    changed = 'numbers+cooldown';
  }
  return { ability: best, before, score, inBand: score >= lo && score <= hi, changed };
}

/**
 * Role dice for a kit of 5: about 35% of kits get one wild ability, about 35% one dud and about
 * 5% one broken one; the rest are normal. Rolled before the AI call, so the AI is told which
 * roles to write.
 */
export function rollKitRoles(random: () => number, size: number = L.kitSize): AbilityRole[] {
  const roles: AbilityRole[] = Array(size).fill('normal');
  const slots = [...Array(size).keys()];
  const take = () => slots.splice(Math.floor(random() * slots.length), 1)[0]!;
  if (random() < ROLE_ODDS.broken) roles[take()] = 'broken';
  if (random() < ROLE_ODDS.wild) roles[take()] = 'wild';
  if (random() < ROLE_ODDS.dud) roles[take()] = 'dud';
  return roles;
}
