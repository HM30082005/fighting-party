/**
 * Stage 8: the ability catalogue. Every ability is built only out of these building blocks, so
 * anything the AI writes (stage 9) is still something the fight engine can run.
 *
 * This file is data and schemas only: the server prices, balances and runs the blocks
 * (packages/server/src/abilities and src/fight/AbilityEngine.ts), and the stage 9 prompt can
 * show the AI this same list.
 *
 * Distances are big-screen pixels (the arena is 1600 wide, a fighter about 220 tall),
 * times are seconds, percentages are 0-100.
 */
import { z } from 'zod';

// ---------------------------------------------------------------------------
// Statuses: the shared words abilities use to interact
// ---------------------------------------------------------------------------

export const STATUSES = [
  'Burning', 'Soaked', 'Shocked', 'Frozen', 'Poisoned', 'Drunk', 'Stinky', 'Slowed', 'Weakened',
  'Vulnerable', 'Marked', 'Stunned', 'Rooted', 'Silenced', 'Confused', 'Enraged', 'Hyped', 'Shielded',
] as const;
export type StatusName = (typeof STATUSES)[number];

/** Statuses that are good to have (everything else is a debuff). */
export const GOOD_STATUSES: readonly StatusName[] = ['Enraged', 'Hyped', 'Shielded'];

/** Small picture for each status, for the phones and the big screen. */
export const STATUS_ICONS: Record<StatusName, string> = {
  Burning: '🔥', Soaked: '💧', Shocked: '⚡', Frozen: '🧊', Poisoned: '☠️', Drunk: '🍺', Stinky: '🦨',
  Slowed: '🐌', Weakened: '🥀', Vulnerable: '🎯', Marked: '❌', Stunned: '💫', Rooted: '🌱',
  Silenced: '🤐', Confused: '😵‍💫', Enraged: '😡', Hyped: '🤩', Shielded: '🛡️',
};

/** What each status does, in one line (phones show it when you hold the strip). */
export const STATUS_TEXT: Record<StatusName, string> = {
  Burning: 'takes damage every second',
  Soaked: 'a bit slower; mixes with Shocked, Burning and Frozen',
  Shocked: 'takes a little damage and attacks slower',
  Frozen: "can't act; a heavy hit shatters the ice for +50% damage",
  Poisoned: 'takes damage every second; heals are halved',
  Drunk: 'movement wobbles and drifts',
  Stinky: 'hurts itself and anyone standing close',
  Slowed: 'moves slower',
  Weakened: 'deals less damage',
  Vulnerable: 'takes more damage',
  Marked: 'the next hit does bonus damage',
  Stunned: "can't act",
  Rooted: "can't walk or jump",
  Silenced: "can't use abilities",
  Confused: 'left and right are swapped',
  Enraged: 'deals more damage but cannot heal',
  Hyped: 'a little better at everything',
  Shielded: 'a shield soaks up damage',
};

// ---------------------------------------------------------------------------
// How an ability is used
// ---------------------------------------------------------------------------

/**
 * tap = press to use. charge = hold up to 2 s, release to fire (more power the longer you hold).
 * toggle = press on / press off; pulses every second while on and drains 1 HP a second.
 * channel = keeps pulsing while held (up to 3 s), you can't walk meanwhile.
 * passive = no button: fires on its trigger. ultimate = once per match.
 */
export const ACTIVATIONS = ['tap', 'charge', 'toggle', 'channel', 'passive', 'ultimate'] as const;
export type Activation = (typeof ACTIVATIONS)[number];

/** For passives: what sets them off. */
export const TRIGGERS = [
  'onHit', // you got hit
  'onLandHit', // you hit the opponent
  'onBlock', // you blocked a hit
  'onJump',
  'onLand',
  'belowHp', // your HP dropped below `value` % (once)
  'every', // every `value` seconds
  'onFoeAbility', // the opponent used an ability
  'onStatus', // a status was put on you (optionally only `status`)
] as const;
export type TriggerKind = (typeof TRIGGERS)[number];

/**
 * Who the ability's "on-the-opponent" effects (debuffs, statuses, knock-ups...) reach when it
 * has no attack of its own to carry them: straight onto the opponent, a projectile, an area
 * around you, an area dropped where the opponent stands (lands 0.4 s later, can be dodged),
 * the whole arena, or the opponent's phone.
 */
export const TARGETS = ['self', 'opponent', 'projectile', 'areaSelf', 'areaOpponent', 'arena', 'phone'] as const;
export type AbilityTarget = (typeof TARGETS)[number];

/** Vague types the blind draft shows. */
export const HINT_TYPES = ['melee', 'projectile', 'defence', 'movement', 'support', 'zone', 'curse', 'chaos', 'ultimate'] as const;
export type HintType = (typeof HINT_TYPES)[number];

// ---------------------------------------------------------------------------
// The building blocks
// ---------------------------------------------------------------------------

export const EFFECT_FAMILIES = ['damage', 'movement', 'defence', 'buff', 'debuff', 'control', 'summon', 'chaos'] as const;
export type EffectFamily = (typeof EFFECT_FAMILIES)[number];

/**
 * How the engine runs an effect:
 * delivery = an attack that has to connect (melee, projectile, beam, area...). The ability's
 *   "rider" effects are applied when it first connects.
 * rider = something done to the opponent (debuff, status, knock-up, extra damage...). Rides on
 *   the ability's delivery, or reaches the opponent by the ability's target.
 * self = something done to yourself (buff, heal, dash...).
 * world = something put into the arena (zone, summon, wall, arena or phone effect).
 * meta = picks or wraps other effects (roulette, gamble, copycat).
 */
export type EffectRole = 'delivery' | 'rider' | 'self' | 'world' | 'meta';

export interface NumParam {
  type: 'num';
  min: number;
  max: number;
  def: number;
  /** Whole numbers only. */
  int?: boolean;
  /** Bigger = stronger, so the balancer may scale it. */
  power?: boolean;
  unit?: 's' | '%' | 'px' | 'hp' | 'hp/s' | '';
}
export interface EnumParam {
  type: 'enum';
  options: readonly string[];
  def: string;
}
export interface TextParam {
  type: 'text';
  max: number;
  def: string;
}
export type ParamSpec = NumParam | EnumParam | TextParam;

export interface EffectSpec {
  family: EffectFamily;
  role: EffectRole;
  params: Record<string, ParamSpec>;
  /** Only allowed on a once-per-match ultimate. */
  ultimateOnly?: boolean;
  /** Short line for the AI and the docs. */
  about: string;
}

const n = (min: number, max: number, def: number, unit: NumParam['unit'] = '', power = true, int = false): NumParam => ({ type: 'num', min, max, def, unit, power, int });
const e = (options: readonly string[], def?: string): EnumParam => ({ type: 'enum', options, def: def ?? options[0]! });
const dur = (min: number, max: number, def: number) => n(min, max, def, 's');
const pct = (min: number, max: number, def: number) => n(min, max, def, '%');

export const PROJECTILE_PATHS = ['straight', 'arc', 'homing', 'bounce', 'boomerang'] as const;
export const TRANSFORM_FORMS = ['giant', 'tiny', 'alt'] as const;
export const ARENA_KINDS = ['lowGravity', 'lightsOut', 'shake', 'tilt', 'slowmo'] as const;
export const PHONE_KINDS = ['buzz', 'hideButton', 'shuffle', 'flipDpad', 'fakeMessage'] as const;
export type PhoneFxKind = (typeof PHONE_KINDS)[number];
export type ArenaKind = (typeof ARENA_KINDS)[number];

const STATUS_OR_NONE = ['none', ...STATUSES] as const;

export const EFFECTS = {
  // ----------------------------------------------------------------- damage
  strike: { family: 'damage', role: 'delivery', about: 'Melee hit in front of you', params: { damage: n(3, 35, 12, 'hp'), reach: n(60, 220, 130, 'px') } },
  projectile: { family: 'damage', role: 'delivery', about: 'A shot: straight, arcing, homing, bouncing or boomerang', params: { damage: n(3, 30, 10, 'hp'), speed: n(2, 12, 7, '', false), path: e(PROJECTILE_PATHS), size: n(10, 40, 22, 'px', false) } },
  beam: { family: 'damage', role: 'delivery', about: 'A ray straight ahead; you stand still while it fires', params: { dps: n(2, 20, 10, 'hp/s'), duration: dur(0.3, 3, 1.2) } },
  burst: { family: 'damage', role: 'delivery', about: 'Explosion around you or on the opponent', params: { damage: n(5, 30, 12, 'hp'), radius: n(50, 300, 150, 'px'), at: e(['self', 'opponent']) } },
  multiHit: { family: 'damage', role: 'delivery', about: 'Flurry of small hits in front of you', params: { hits: n(2, 8, 4, '', true, true), damage: n(1, 6, 3, 'hp'), reach: n(60, 220, 140, 'px', false) } },
  bomb: { family: 'damage', role: 'delivery', about: 'Mine or timed charge left on the floor', params: { damage: n(5, 30, 15, 'hp'), fuse: n(0.5, 5, 1.5, 's', false), radius: n(50, 300, 150, 'px'), at: e(['self', 'opponent']) } },
  dot: { family: 'damage', role: 'rider', about: 'Burn or poison: damage every second', params: { dps: n(1, 4, 2, 'hp/s'), duration: dur(1, 8, 4), status: e(['Burning', 'Poisoned']) } },
  execute: { family: 'damage', role: 'rider', about: 'Extra damage, up to double if the opponent is below 25% HP', params: { damage: n(3, 20, 8, 'hp'), bonus: pct(0, 100, 100) } },
  percentDamage: { family: 'damage', role: 'rider', about: "Takes a share of the opponent's current HP", params: { pct: pct(1, 20, 10) } },
  counter: { family: 'damage', role: 'delivery', about: 'Parry stance: if they hit you in time, you take nothing and strike back', params: { window: dur(0.2, 1, 0.6), damage: n(5, 30, 15, 'hp') } },
  recoil: { family: 'damage', role: 'rider', about: 'Big hit that also hurts you', params: { damage: n(5, 35, 20, 'hp'), selfPct: n(10, 100, 50, '%', false) } },

  // --------------------------------------------------------------- movement
  dash: { family: 'movement', role: 'self', about: 'Dash forward (or back with a negative distance)', params: { distance: n(-400, 400, 240, 'px', false) } },
  teleport: { family: 'movement', role: 'self', about: 'Teleport behind the opponent, to a random spot or to the far corner', params: { to: e(['behindOpponent', 'random', 'corner']) } },
  superJump: { family: 'movement', role: 'self', about: 'A much higher jump', params: { power: n(1.2, 2, 1.5, '', true) } },
  airJump: { family: 'movement', role: 'self', about: 'Extra jumps in the air for a while', params: { count: n(1, 2, 1, '', true, true), duration: dur(2, 10, 6) } },
  hover: { family: 'movement', role: 'self', about: 'Float in the air', params: { duration: dur(0.5, 3, 1.5) } },
  groundPound: { family: 'movement', role: 'delivery', about: 'Slam into the floor, hurting whoever is near', params: { damage: n(5, 25, 12, 'hp'), radius: n(50, 300, 160, 'px') } },
  wallBounce: { family: 'movement', role: 'rider', about: 'Sends the opponent flying; hitting the wall hurts', params: { damage: n(3, 20, 8, 'hp') } },
  pull: { family: 'movement', role: 'rider', about: 'Yanks the opponent toward you', params: { strength: n(50, 400, 220, 'px') } },
  push: { family: 'movement', role: 'rider', about: 'Shoves the opponent away', params: { strength: n(50, 400, 220, 'px') } },
  swap: { family: 'movement', role: 'self', about: 'Swap places with the opponent', params: {} },
  intangible: { family: 'movement', role: 'self', about: 'Attacks pass through you', params: { duration: dur(0.2, 1, 0.5) } },
  speedBurst: { family: 'movement', role: 'self', about: 'Run faster for a moment', params: { pct: pct(10, 60, 40), duration: dur(1, 5, 3) } },

  // ------------------------------------------------------- defence, sustain
  shield: { family: 'defence', role: 'self', about: 'A shield that soaks up damage', params: { amount: n(10, 40, 20, 'hp'), duration: dur(2, 10, 6) } },
  blockBoost: { family: 'defence', role: 'self', about: 'Blocking stops even more', params: { pct: pct(10, 60, 40), duration: dur(2, 10, 5) } },
  invulnerable: { family: 'defence', role: 'self', about: 'Take no damage at all', params: { duration: dur(0.2, 1, 0.5) } },
  reflect: { family: 'defence', role: 'self', about: 'Projectiles bounce back at their owner', params: { duration: dur(0.5, 4, 2) } },
  dodge: { family: 'defence', role: 'self', about: 'A chance to dodge each hit', params: { chance: pct(5, 50, 30), duration: dur(2, 10, 5) } },
  armor: { family: 'defence', role: 'self', about: "Super armour: hits don't make you flinch", params: { duration: dur(1, 6, 3) } },
  thorns: { family: 'defence', role: 'self', about: 'Melee attackers take part of their damage back', params: { pct: pct(10, 50, 25), duration: dur(2, 10, 5) } },
  heal: { family: 'defence', role: 'self', about: 'Heal at once', params: { amount: n(5, 30, 15, 'hp') } },
  regen: { family: 'defence', role: 'self', about: 'Heal every second', params: { hps: n(1, 5, 2, 'hp/s'), duration: dur(2, 10, 5) } },
  lifesteal: { family: 'defence', role: 'self', about: 'Heal by part of the damage you deal', params: { pct: pct(5, 50, 25), duration: dur(2, 10, 5) } },
  cleanse: { family: 'defence', role: 'self', about: 'Wipes statuses off you, the opponent or both', params: { who: e(['self', 'opponent', 'both']) } },
  revive: { family: 'defence', role: 'self', ultimateOnly: true, about: 'Once per match: get back up with some HP after a KO', params: { hp: n(10, 30, 20, 'hp') } },

  // ------------------------------------------------------------ buffs (self)
  damageUp: { family: 'buff', role: 'self', about: 'Deal more damage', params: { pct: pct(10, 60, 30), duration: dur(2, 10, 5) } },
  attackSpeed: { family: 'buff', role: 'self', about: 'Attack faster', params: { pct: pct(10, 60, 30), duration: dur(2, 10, 5) } },
  moveSpeed: { family: 'buff', role: 'self', about: 'Walk faster', params: { pct: pct(10, 60, 30), duration: dur(2, 10, 5) } },
  jumpUp: { family: 'buff', role: 'self', about: 'Jump higher', params: { pct: pct(10, 60, 30), duration: dur(2, 10, 5) } },
  grow: { family: 'buff', role: 'self', about: 'Grow: bigger, stronger, easier to hit', params: { pct: pct(10, 60, 30), duration: dur(2, 10, 5) } },
  shrink: { family: 'buff', role: 'self', about: 'Shrink: smaller, faster, weaker', params: { pct: pct(10, 60, 30), duration: dur(2, 10, 5) } },
  cooldownDown: { family: 'buff', role: 'self', about: 'Your abilities recharge faster', params: { pct: pct(10, 60, 30), duration: dur(2, 10, 6) } },
  crit: { family: 'buff', role: 'self', about: 'A chance for hits to do double damage', params: { chance: pct(5, 50, 25), duration: dur(2, 10, 5) } },
  nextHitDouble: { family: 'buff', role: 'self', about: 'Your next hit does double damage', params: { duration: dur(2, 10, 6) } },
  rage: { family: 'buff', role: 'self', about: 'Stronger the lower your HP', params: { pct: pct(10, 60, 40), duration: dur(2, 10, 6) } },
  stealth: { family: 'buff', role: 'self', about: 'Fade from the screen', params: { duration: dur(0.5, 3, 2) } },
  hyped: { family: 'buff', role: 'self', about: 'Hyped: a little better at everything', params: { pct: pct(10, 60, 20), duration: dur(2, 10, 5) } },
  knockbackImmune: { family: 'buff', role: 'self', about: "Hits can't push you", params: { duration: dur(2, 10, 5) } },

  // ------------------------------------------------------ debuffs (opponent)
  slow: { family: 'debuff', role: 'rider', about: 'Slowed', params: { pct: pct(10, 60, 30), duration: dur(1, 8, 3) } },
  weaken: { family: 'debuff', role: 'rider', about: 'Weakened: deals less damage', params: { pct: pct(10, 60, 30), duration: dur(1, 8, 4) } },
  vulnerable: { family: 'debuff', role: 'rider', about: 'Vulnerable: takes more damage', params: { pct: pct(10, 60, 30), duration: dur(1, 8, 4) } },
  heavy: { family: 'debuff', role: 'rider', about: "Heavy: can't jump", params: { duration: dur(1, 8, 4) } },
  silence: { family: 'debuff', role: 'rider', about: "Silenced: can't use abilities", params: { duration: dur(1, 8, 3) } },
  disarm: { family: 'debuff', role: 'rider', about: "Disarmed: can't punch or kick", params: { duration: dur(1, 8, 2) } },
  root: { family: 'debuff', role: 'rider', about: "Rooted: can't walk or jump", params: { duration: dur(1, 8, 2) } },
  cooldownUp: { family: 'debuff', role: 'rider', about: "The opponent's abilities recharge slower", params: { pct: pct(10, 60, 30), duration: dur(1, 8, 5) } },
  shrinkFoe: { family: 'debuff', role: 'rider', about: 'Shrinks the opponent: weaker and slower', params: { pct: pct(10, 60, 30), duration: dur(1, 8, 4) } },
  mark: { family: 'debuff', role: 'rider', about: 'Marked: the next hit does bonus damage', params: { bonus: n(3, 20, 8, 'hp'), duration: dur(1, 8, 5) } },
  confuse: { family: 'debuff', role: 'rider', about: 'Confused: left and right swapped', params: { duration: dur(1, 8, 3) } },
  drunk: { family: 'debuff', role: 'rider', about: 'Drunk: movement wobbles and drifts', params: { duration: dur(1, 8, 4) } },
  slippery: { family: 'debuff', role: 'rider', about: 'Slippery: slides around like on ice', params: { duration: dur(1, 8, 4) } },
  sleep: { family: 'debuff', role: 'rider', about: "Asleep: can't act until hit or it wears off", params: { duration: dur(1, 3, 2) } },
  fear: { family: 'debuff', role: 'rider', about: 'Afraid: forced to walk away', params: { duration: dur(1, 8, 2) } },
  taunt: { family: 'debuff', role: 'rider', about: 'Taunted: forced to walk toward you', params: { duration: dur(1, 8, 2) } },
  stinky: { family: 'debuff', role: 'rider', about: 'Stinky: hurts them and anyone standing close', params: { dps: n(1, 4, 2, 'hp/s'), duration: dur(1, 8, 4) } },

  // ---------------------------------------------------------------- control
  stun: { family: 'control', role: 'rider', about: "Stunned: can't act", params: { duration: dur(0.2, 1.5, 0.8) } },
  freeze: { family: 'control', role: 'rider', about: "Frozen: can't act; a heavy hit shatters it", params: { duration: dur(0.5, 3, 1.5) } },
  knockUp: { family: 'control', role: 'rider', about: 'Launches the opponent into the air', params: { height: n(80, 300, 180, 'px'), damage: n(0, 15, 4, 'hp') } },
  grab: { family: 'control', role: 'delivery', about: 'Grab and throw: short range, beats blocking', params: { damage: n(5, 25, 12, 'hp'), throw: n(100, 500, 300, 'px', false) } },
  trapZone: { family: 'control', role: 'world', about: 'A trap on the floor that roots whoever steps in', params: { width: n(60, 300, 140, 'px'), duration: dur(2, 8, 6), root: dur(0.5, 2, 1), at: e(['self', 'opponent']) } },
  wall: { family: 'control', role: 'world', about: 'A wall in front of you that stops bodies and projectiles', params: { duration: dur(1, 6, 3) } },
  timeStop: { family: 'control', role: 'rider', about: 'Time stops for the opponent', params: { duration: dur(0.2, 1, 0.6) } },
  gravityFlip: { family: 'control', role: 'rider', about: 'The opponent falls up for a while', params: { duration: dur(0.5, 3, 1.5) } },

  // -------------------------------------------------------- summons, zones
  minion: { family: 'summon', role: 'world', about: 'A minion that walks over and hits (max 1 each)', params: { hp: n(5, 30, 15, 'hp'), damage: n(2, 10, 4, 'hp'), duration: dur(3, 12, 8) } },
  turret: { family: 'summon', role: 'world', about: 'A turret that shoots at the opponent', params: { damage: n(2, 10, 4, 'hp'), rate: n(0.5, 3, 1.5, 's', false), duration: dur(3, 12, 6) } },
  decoy: { family: 'summon', role: 'world', about: 'A clone takes a hit for you while you fade out', params: { duration: dur(1, 6, 3) } },
  hazard: { family: 'summon', role: 'world', about: 'A puddle or hazard on the floor', params: { dps: n(1, 6, 3, 'hp/s'), width: n(60, 300, 180, 'px'), duration: dur(2, 8, 5), status: e(STATUS_OR_NONE), at: e(['opponent', 'self']) } },
  healZone: { family: 'summon', role: 'world', about: 'A healing spot for you', params: { hps: n(1, 6, 3, 'hp/s'), width: n(60, 300, 180, 'px'), duration: dur(2, 8, 5) } },
  rain: { family: 'summon', role: 'world', about: 'Things fall from the sky around the opponent', params: { damage: n(2, 8, 4, 'hp'), count: n(3, 15, 8, '', true, true), duration: dur(1, 5, 3) } },
  cloud: { family: 'summon', role: 'world', about: 'A cloud that follows the opponent around', params: { dps: n(0, 4, 1, 'hp/s'), duration: dur(2, 8, 5), status: e(STATUS_OR_NONE) } },

  // ------------------------------------------------------------------ chaos
  roulette: { family: 'chaos', role: 'meta', about: 'Picks one of 3 listed effects at random (list them in "options")', params: {} },
  gamble: { family: 'chaos', role: 'meta', about: '50%: the effect in "options" works; 50%: it backfires on you', params: {} },
  hpSwap: { family: 'chaos', role: 'self', ultimateOnly: true, about: 'Swap HP with the opponent (at most this many points change)', params: { max: n(5, 25, 25, 'hp') } },
  copycat: { family: 'chaos', role: 'meta', about: "Uses the opponent's last ability", params: {} },
  transform: { family: 'chaos', role: 'self', about: 'Turn giant, tiny or into another form for a while', params: { form: e(TRANSFORM_FORMS), duration: dur(2, 6, 5) } },
  arena: { family: 'chaos', role: 'world', about: 'Low gravity, lights out, screen shake, floor tilt or slow motion', params: { mode: e(ARENA_KINDS), duration: dur(1, 6, 4) } },
  phone: { family: 'chaos', role: 'world', about: "Messes with the opponent's phone (never the Block button)", params: { trick: e(PHONE_KINDS), duration: dur(0.5, 4, 3), text: { type: 'text', max: 40, def: 'Low battery' } } },
  applyStatus: { family: 'chaos', role: 'rider', about: 'Puts any status on the opponent (or on yourself)', params: { status: e(STATUSES), duration: dur(1, 8, 4), on: e(['opponent', 'self']) } },
} satisfies Record<string, EffectSpec>;

export type EffectKind = keyof typeof EFFECTS;
export const EFFECT_KINDS = Object.keys(EFFECTS) as EffectKind[];
export const EFFECT_SPECS: Record<EffectKind, EffectSpec> = EFFECTS;

// ---------------------------------------------------------------------------
// Conditions and costs
// ---------------------------------------------------------------------------

export const CONDITION_KINDS = ['foeHas', 'selfHas', 'selfHpBelow', 'foeHpBelow', 'selfAirborne', 'foeAirborne', 'chance'] as const;
export type ConditionKind = (typeof CONDITION_KINDS)[number];

/** "if opponent is Soaked", "if HP below 30%", "if airborne", "30% chance". */
export interface Condition {
  kind: ConditionKind;
  status?: StatusName;
  /** % for HP and chance. */
  value?: number;
}

/** What using the ability costs you: HP, or a status on yourself. */
export interface Cost {
  hp?: number;
  status?: StatusName;
  duration?: number;
}

// ---------------------------------------------------------------------------
// The ability itself
// ---------------------------------------------------------------------------

/** One building block with its numbers. Parameters sit next to `kind`, as the catalogue names them. */
export interface Effect {
  kind: EffectKind;
  /** Only runs if this holds when it lands. */
  if?: Condition;
  /** Lands this many seconds later (0-3). */
  delay?: number;
  /** For roulette (3 effects) and gamble (1 effect). */
  options?: Effect[];
  [param: string]: unknown;
}

export interface AbilityHint {
  type: HintType;
  /** "Gets you somewhere... eventually": shown in the blind draft. */
  vague: string;
}

export interface Ability {
  name: string;
  /** The survey story it came from. */
  story?: string;
  hint: AbilityHint;
  activation: Activation;
  trigger?: { on: TriggerKind; value?: number; status?: StatusName };
  target: AbilityTarget;
  cooldown: number;
  effects: Effect[];
  cost?: Cost;
  /** Colour for the generic visuals (and the AI art's main colour). */
  color?: string;
  /** Stage 9: key of this ability's pixel art (icon + effect sprites), served by the room. */
  art?: string;
}

// Stage 9: AI pixel art for abilities --------------------------------------------

/** Ability icon (draft cards, phone buttons, big-screen callouts). */
export const ICON_SIZE = 24;
/** Effect sprites: the small thing that flies or stands (shot, bomb, turret...) and the big impact (blast, zone, cloud...). */
export const THING_SIZE = 16;
export const IMPACT_SIZE = 32;

/** One ability's art as palette grids (rows of GRID_CHARS / '.'), null where not drawn (yet). */
export interface AbilityArt {
  icon: string[] | null;
  thing: string[] | null;
  impact: string[] | null;
}

// Limits ----------------------------------------------------------------------

export const ABILITY_LIMITS = {
  minEffects: 1,
  maxEffects: 4,
  minCooldown: 3,
  maxCooldown: 20,
  maxDelay: 3,
  rouletteOptions: 3,
  maxCostHp: 30,
  nameMax: 32,
  vagueMax: 60,
  storyMax: 200,
  kitSize: 5,
  /** Charge abilities reach full power after this long. */
  chargeMaxS: 2,
  channelMaxS: 3,
  toggleMaxS: 8,
} as const;

/**
 * Power score bands (100 = average). The server computes the score, never the AI.
 * broken = Michael's rare "insane" tier (about 1 kit in 20), on top of the plan's wild and dud.
 */
export const ROLES = ['normal', 'wild', 'dud', 'broken'] as const;
export type AbilityRole = (typeof ROLES)[number];
export const ROLE_BANDS: Record<AbilityRole, [number, number]> = {
  normal: [70, 130],
  wild: [150, 250],
  dud: [10, 60],
  broken: [300, 600],
};
/** Chance per kit of each special role (one ability each at most). */
export const ROLE_ODDS = { wild: 0.35, dud: 0.35, broken: 0.05 } as const;

// ---------------------------------------------------------------------------
// Loose schema: what the AI may send. The server's parseAbility() then drops unknown
// blocks, fills defaults and clamps every number into the catalogue limits.
// ---------------------------------------------------------------------------

const looseEffect: z.ZodType<Record<string, unknown>> = z.lazy(() =>
  z.looseObject({
    kind: z.string(),
    options: z.array(looseEffect).optional(),
  }),
);

export const abilityInputSchema = z.looseObject({
  name: z.string().trim().min(1).max(60),
  story: z.string().max(400).optional(),
  hint: z.looseObject({ type: z.string(), vague: z.string().max(200) }),
  activation: z.string().optional(),
  trigger: z.looseObject({ on: z.string(), value: z.number().optional(), status: z.string().optional() }).optional(),
  target: z.string().optional(),
  cooldown: z.number().optional(),
  cooldown_s: z.number().optional(),
  effects: z.array(looseEffect).min(1).max(8),
  cost: z.looseObject({}).optional(),
  color: z.string().optional(),
});
export type AbilityInput = z.input<typeof abilityInputSchema>;

// ---------------------------------------------------------------------------
// What screens get during a fight (added to the stage 4 frame)
// ---------------------------------------------------------------------------

/** Things in the arena besides fighters and projectiles. */
export type EntityKind =
  | 'beam' | 'burst' | 'bomb' | 'hazard' | 'healZone' | 'trap' | 'wall' | 'minion' | 'turret'
  | 'decoy' | 'cloud' | 'drop' | 'marker' | 'counter' | 'steam' | 'slam';

export interface EntityFrame {
  id: number;
  kind: EntityKind;
  owner: 'a' | 'b';
  x: number;
  alt: number;
  /** Width (zones, walls, beams) or radius (bursts). */
  w: number;
  h: number;
  dir: 1 | -1;
  /** 0..1 of its life used up. */
  t: number;
  color: string;
  /** Status the zone or cloud gives, for its look. */
  status?: StatusName;
  /** Key of the ability's AI art (stage 9), if it has any. */
  art?: string;
}

/** Extra per-fighter state on the big screen. */
export interface FighterExtras {
  statuses: StatusName[];
  /** Drawn size, 1 = normal. */
  scale: number;
  /** 1 = visible, lower while stealthed. */
  alpha: number;
  shield: number;
  /** Something glowing on them: invulnerable, armour, toggled ability... */
  glow: string | null;
  /** Toggle ability switched on, or charge held (0..1). */
  charge: number | null;
}

/** "Name!" pops over a fighter when they use an ability. */
export interface CastCallout {
  side: 'a' | 'b';
  name: string;
  color: string;
  /** Passive went off by itself. */
  passive: boolean;
  /** Gamble that backfired, roulette pick, copycat target... */
  note?: string;
  /** Key of the ability's AI art (stage 9): the icon shows next to the name. */
  art?: string;
}

/** Arena-wide effect running now. */
export interface ArenaFx {
  kind: ArenaKind;
  /** Ticks left. */
  left: number;
  /** For tilt: which way the floor leans. */
  dir: 1 | -1;
}

/** Trick played on a phone (the phone does the hiding/shuffling itself). */
export interface PhoneFx {
  kind: PhoneFxKind;
  /** Server epoch ms when it stops. */
  until: number;
  /** hideButton: which button (never block). */
  button?: 'punch' | 'kick' | 'ab0' | 'ab1' | 'ab2';
  /** shuffle: where each ability button moved. */
  order?: number[];
  text?: string;
  /** Different per trick, so phones can tell two tricks in a row apart. */
  id: number;
}
