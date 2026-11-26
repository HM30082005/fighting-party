/**
 * Turns whatever the AI (or a hand-written library entry) sends into an ability the engine can
 * run: unknown building blocks are dropped, missing numbers get defaults, every number is
 * clamped into the catalogue limits. Never throws; says what it changed in `warnings`.
 */
import {
  ABILITY_LIMITS as L,
  ACTIVATIONS,
  CONDITION_KINDS,
  EFFECT_KINDS,
  EFFECT_SPECS,
  HINT_TYPES,
  STATUSES,
  TARGETS,
  TRIGGERS,
  abilityInputSchema,
  type Ability,
  type AbilityTarget,
  type Activation,
  type Condition,
  type Cost,
  type Effect,
  type EffectKind,
  type HintType,
  type StatusName,
} from '@fp/shared';

export interface ParseResult {
  /** null when nothing usable was left (fewer than 1 effect): ask the AI again. */
  ability: Ability | null;
  warnings: string[];
}

const isKind = (k: unknown): k is EffectKind => typeof k === 'string' && (EFFECT_KINDS as string[]).includes(k);
const isStatus = (s: unknown): s is StatusName => typeof s === 'string' && (STATUSES as readonly string[]).includes(s);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Common AI spellings for kinds: snake_case, "fireball", ... */
const KIND_ALIASES: Record<string, EffectKind> = {
  damage: 'strike', melee: 'strike', hit: 'strike', punch: 'strike',
  fireball: 'projectile', shot: 'projectile', throw: 'projectile',
  explosion: 'burst', aoe: 'burst', flurry: 'multiHit', multi_hit: 'multiHit',
  mine: 'bomb', poison: 'dot', burn: 'dot', bleed: 'dot', damage_over_time: 'dot',
  percent_damage: 'percentDamage', ground_pound: 'groundPound', wall_bounce: 'wallBounce',
  speed_burst: 'speedBurst', block_boost: 'blockBoost', invulnerability: 'invulnerable', invuln: 'invulnerable',
  super_armor: 'armor', superArmor: 'armor', super_armour: 'armor', regeneration: 'regen',
  damage_up: 'damageUp', attack_speed: 'attackSpeed', move_speed: 'moveSpeed', jump_up: 'jumpUp',
  cooldown_down: 'cooldownDown', next_hit_double: 'nextHitDouble', knockback_immune: 'knockbackImmune',
  cooldown_up: 'cooldownUp', shrink_foe: 'shrinkFoe', knock_up: 'knockUp', trap_zone: 'trapZone', trap: 'trapZone',
  time_stop: 'timeStop', gravity_flip: 'gravityFlip', heal_zone: 'healZone', puddle: 'hazard',
  hp_swap: 'hpSwap', apply_status: 'applyStatus', status: 'applyStatus', super_jump: 'superJump', air_jump: 'airJump',
  slowed: 'slow', weakened: 'weaken', silenced: 'silence', rooted: 'root', confusion: 'confuse', stunned: 'stun', frozen: 'freeze',
};

function camel(s: string): string {
  return s.replace(/[_-]([a-z])/g, (_, c: string) => c.toUpperCase());
}

function normKind(raw: unknown): EffectKind | null {
  if (typeof raw !== 'string') return null;
  if (isKind(raw)) return raw;
  const c = camel(raw.trim());
  if (isKind(c)) return c;
  return KIND_ALIASES[raw.trim()] ?? KIND_ALIASES[c] ?? null;
}

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function parseCondition(raw: unknown, warn: (w: string) => void): Condition | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const kind = typeof r.kind === 'string' ? camel(r.kind) : null;
  if (!kind || !(CONDITION_KINDS as readonly string[]).includes(kind)) {
    warn(`dropped unknown condition ${String(r.kind)}`);
    return undefined;
  }
  const c: Condition = { kind: kind as Condition['kind'] };
  if (kind === 'foeHas' || kind === 'selfHas') {
    if (!isStatus(r.status)) {
      warn(`condition ${kind} needs a status`);
      return undefined;
    }
    c.status = r.status;
  }
  if (kind === 'selfHpBelow' || kind === 'foeHpBelow') c.value = clamp(num(r.value) ?? 30, 5, 90);
  if (kind === 'chance') c.value = clamp(num(r.value) ?? 50, 5, 95);
  return c;
}

/** Fills defaults and clamps the parameters of one effect. Returns null to drop it. */
export function parseEffect(raw: unknown, warn: (w: string) => void, depth = 0): Effect | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const kind = normKind(r.kind);
  if (!kind) {
    warn(`dropped unknown effect "${String(r.kind)}"`);
    return null;
  }
  const spec = EFFECT_SPECS[kind];
  const out: Effect = { kind };
  for (const [key, p] of Object.entries(spec.params)) {
    const v = r[key] ?? r[key.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase())];
    if (p.type === 'num') {
      let x = num(v);
      if (x === null) x = p.def;
      const c = clamp(x, p.min, p.max);
      if (c !== x) warn(`${kind}.${key} ${x} clamped to ${c}`);
      out[key] = p.int ? Math.round(c) : Math.round(c * 100) / 100;
    } else if (p.type === 'enum') {
      const s = typeof v === 'string' ? (p.options.includes(v) ? v : p.options.find((o) => o.toLowerCase() === camel(v).toLowerCase())) : undefined;
      if (v !== undefined && !s) warn(`${kind}.${key} "${String(v)}" is not one of the options`);
      out[key] = s ?? p.def;
    } else {
      out[key] = typeof v === 'string' ? v.slice(0, p.max) : p.def;
    }
  }
  const cond = parseCondition(r.if ?? r.condition, warn);
  if (cond) out.if = cond;
  const delay = num(r.delay) ?? (num(r.delay_ms) !== null ? num(r.delay_ms)! / 1000 : num(r.delayMs) !== null ? num(r.delayMs)! / 1000 : null);
  if (delay !== null && delay > 0) out.delay = Math.round(clamp(delay, 0, L.maxDelay) * 100) / 100;

  if (kind === 'roulette' || kind === 'gamble') {
    if (depth > 0) {
      warn(`${kind} can't sit inside another roulette or gamble`);
      return null;
    }
    const want = kind === 'roulette' ? L.rouletteOptions : 1;
    const opts = (Array.isArray(r.options) ? r.options : [])
      .map((o) => parseEffect(o, warn, depth + 1))
      .filter((o): o is Effect => !!o && EFFECT_SPECS[o.kind].role !== 'meta');
    if (opts.length === 0) {
      warn(`${kind} had no usable options`);
      return null;
    }
    while (opts.length < want) opts.push({ ...opts[opts.length - 1]! });
    out.options = opts.slice(0, want);
  }
  return out;
}

function guessHintType(effects: Effect[], activation: Activation): HintType {
  if (activation === 'ultimate') return 'ultimate';
  const fam = effects.map((e) => EFFECT_SPECS[e.kind]);
  const kinds = effects.map((e) => e.kind);
  if (kinds.some((k) => ['roulette', 'gamble', 'copycat', 'transform', 'arena', 'phone', 'hpSwap'].includes(k))) return 'chaos';
  if (kinds.some((k) => k === 'projectile' || k === 'beam' || k === 'rain')) return 'projectile';
  if (kinds.some((k) => ['hazard', 'healZone', 'trapZone', 'bomb', 'minion', 'turret', 'cloud', 'wall', 'decoy'].includes(k))) return 'zone';
  if (kinds.some((k) => ['strike', 'multiHit', 'grab', 'counter', 'groundPound'].includes(k))) return 'melee';
  if (fam.some((f) => f.family === 'defence')) return kinds.some((k) => k === 'heal' || k === 'regen') ? 'support' : 'defence';
  if (fam.some((f) => f.family === 'movement')) return 'movement';
  if (fam.some((f) => f.family === 'debuff' || f.family === 'control')) return 'curse';
  return 'support';
}

/** The ability's on-opponent effects need a way there if nothing in it carries them. */
function guessTarget(effects: Effect[]): AbilityTarget {
  if (effects.some((e) => e.kind === 'phone')) return 'phone';
  if (effects.some((e) => EFFECT_SPECS[e.kind].role === 'rider')) return 'projectile';
  return 'self';
}

export function parseAbility(input: unknown): ParseResult {
  const warnings: string[] = [];
  const warn = (w: string) => warnings.push(w);
  const parsed = abilityInputSchema.safeParse(input);
  if (!parsed.success) return { ability: null, warnings: [`not an ability: ${parsed.error.issues[0]?.message ?? 'invalid'}`] };
  const r = parsed.data as Record<string, unknown> & typeof parsed.data;

  let activation = (ACTIVATIONS as readonly string[]).includes(String(r.activation)) ? (r.activation as Activation) : 'tap';
  if (r.activation !== undefined && activation !== r.activation) warn(`unknown activation "${String(r.activation)}", using tap`);

  let effects = (r.effects as unknown[]).map((e) => parseEffect(e, warn)).filter((e): e is Effect => !!e);
  // Ultimate-only blocks on a normal ability are dropped.
  effects = effects.filter((e) => {
    const ok = !EFFECT_SPECS[e.kind].ultimateOnly || activation === 'ultimate';
    if (!ok) warn(`${e.kind} only works on an ultimate: dropped`);
    return ok;
  });
  if (effects.length > L.maxEffects) {
    warn(`kept the first ${L.maxEffects} of ${effects.length} effects`);
    effects = effects.slice(0, L.maxEffects);
  }
  if (effects.length < L.minEffects) return { ability: null, warnings: [...warnings, 'no usable effects left'] };

  let trigger: Ability['trigger'];
  if (activation === 'passive') {
    const t = r.trigger as Record<string, unknown> | undefined;
    const on = t && typeof t.on === 'string' ? camel(t.on) : '';
    if ((TRIGGERS as readonly string[]).includes(on)) {
      trigger = { on: on as NonNullable<Ability['trigger']>['on'] };
      if (on === 'belowHp') trigger.value = clamp(num(t!.value) ?? 30, 10, 60);
      if (on === 'every') trigger.value = clamp(num(t!.value) ?? 8, 3, 20);
      if (on === 'onStatus' && isStatus(t!.status)) trigger.status = t!.status;
    } else {
      warn('passive without a known trigger: made it a tap ability');
      activation = 'tap';
    }
  }

  const target = (TARGETS as readonly string[]).includes(String(r.target)) ? (r.target as AbilityTarget) : guessTarget(effects);
  if (r.target !== undefined && target !== r.target) warn(`unknown target "${String(r.target)}"`);

  const rawCd = num(r.cooldown) ?? num(r.cooldown_s) ?? num((r.hint as Record<string, unknown>).cooldown_s) ?? 8;
  const cooldown = Math.round(clamp(rawCd, L.minCooldown, L.maxCooldown) * 10) / 10;
  if (cooldown !== rawCd) warn(`cooldown ${rawCd} clamped to ${cooldown}`);

  let cost: Cost | undefined;
  const rc = r.cost as Record<string, unknown> | undefined;
  if (rc) {
    const c: Cost = {};
    const hp = num(rc.hp);
    if (hp !== null && hp > 0) c.hp = Math.round(clamp(hp, 1, L.maxCostHp));
    if (isStatus(rc.status)) {
      c.status = rc.status;
      c.duration = clamp(num(rc.duration) ?? 3, 1, 8);
    }
    if (c.hp || c.status) cost = c;
  }

  const hintRaw = r.hint as Record<string, unknown>;
  const hintType = (HINT_TYPES as readonly string[]).includes(String(hintRaw.type).toLowerCase())
    ? (String(hintRaw.type).toLowerCase() as HintType)
    : guessHintType(effects, activation);
  const color = typeof r.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(r.color) ? r.color : undefined;

  const ability: Ability = {
    name: r.name.trim().slice(0, L.nameMax),
    ...(typeof r.story === 'string' && r.story.trim() ? { story: r.story.trim().slice(0, L.storyMax) } : {}),
    hint: { type: hintType, vague: String(hintRaw.vague ?? '').trim().slice(0, L.vagueMax) || '???' },
    activation,
    ...(trigger ? { trigger } : {}),
    target,
    cooldown,
    effects,
    ...(cost ? { cost } : {}),
    ...(color ? { color } : {}),
  };
  return { ability, warnings };
}

/** For code that already trusts its input (the library): throws if anything was dropped. */
export function mustParse(input: unknown): Ability {
  const { ability, warnings } = parseAbility(input);
  if (!ability) throw new Error(`bad ability: ${warnings.join('; ')}`);
  return ability;
}
