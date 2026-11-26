/**
 * Kit rules: every kit of 5 must contain at least one synergy pair and one anti-synergy pair,
 * linked through statuses or conditions. Stage 9 asks the AI for them and checks with this.
 */
import { GOOD_STATUSES, type Ability, type Effect, type StatusName } from '@fp/shared';

/** Statuses each kind of effect puts on its target. */
const STATUS_OF: Partial<Record<string, StatusName>> = {
  slow: 'Slowed', weaken: 'Weakened', vulnerable: 'Vulnerable', silence: 'Silenced', root: 'Rooted',
  mark: 'Marked', confuse: 'Confused', drunk: 'Drunk', stinky: 'Stinky', stun: 'Stunned', freeze: 'Frozen',
  hyped: 'Hyped', shield: 'Shielded',
};

function flatten(a: Ability): Effect[] {
  return a.effects.flatMap((e) => (e.options ? [e, ...e.options] : [e]));
}

/** Statuses this ability can put on the opponent. */
export function appliesToFoe(a: Ability): Set<StatusName> {
  const out = new Set<StatusName>();
  for (const e of flatten(a)) {
    const st = STATUS_OF[e.kind];
    if (st && !GOOD_STATUSES.includes(st)) out.add(st);
    if (e.kind === 'dot') out.add(e.status as StatusName);
    if ((e.kind === 'hazard' || e.kind === 'cloud') && e.status !== 'none') out.add(e.status as StatusName);
    if (e.kind === 'applyStatus' && e.on !== 'self') out.add(e.status as StatusName);
  }
  return out;
}

/** Statuses this ability puts on its user. */
export function appliesToSelf(a: Ability): Set<StatusName> {
  const out = new Set<StatusName>();
  for (const e of flatten(a)) {
    if (e.kind === 'hyped') out.add('Hyped');
    if (e.kind === 'shield') out.add('Shielded');
    if (e.kind === 'applyStatus' && e.on === 'self') out.add(e.status as StatusName);
  }
  if (a.cost?.status) out.add(a.cost.status);
  return out;
}

function needs(a: Ability, who: 'foeHas' | 'selfHas'): Set<StatusName> {
  const out = new Set<StatusName>();
  for (const e of flatten(a)) if (e.if?.kind === who && e.if.status) out.add(e.if.status);
  if (who === 'selfHas' && a.activation === 'passive' && a.trigger?.on === 'onStatus' && a.trigger.status) out.add(a.trigger.status);
  return out;
}

const heals = (a: Ability) => flatten(a).some((e) => ['heal', 'regen', 'lifesteal', 'healZone'].includes(e.kind));
const cleanses = (a: Ability, who: 'self' | 'opponent') => flatten(a).some((e) => e.kind === 'cleanse' && (e.who === who || e.who === 'both'));
const bigHit = (a: Ability) => flatten(a).some((e) => Number(e.damage ?? 0) >= 10);

/** Two statuses that make something good happen when they meet on the opponent. */
const GOOD_COMBOS: [StatusName, StatusName, string][] = [
  ['Soaked', 'Shocked', 'Soaked + Shocked stuns'],
  ['Soaked', 'Frozen', 'Soaked makes Frozen last twice as long'],
  ['Burning', 'Stinky', 'Burning + Stinky explodes'],
  ['Drunk', 'Confused', 'Drunk + Confused scrambles their controls'],
];
/** Two statuses that cancel each other out. */
const BAD_COMBOS: [StatusName, StatusName, string][] = [
  ['Soaked', 'Burning', 'Soaked and Burning put each other out'],
  ['Enraged', 'Weakened', 'Enraged and Weakened cancel out'],
];

export interface KitLink {
  a: number;
  b: number;
  why: string;
}

export function kitLinks(kit: Ability[]): { synergy: KitLink[]; antiSynergy: KitLink[] } {
  const synergy: KitLink[] = [];
  const antiSynergy: KitLink[] = [];
  const foe = kit.map(appliesToFoe);
  const self = kit.map(appliesToSelf);
  const needFoe = kit.map((a) => needs(a, 'foeHas'));
  const needSelf = kit.map((a) => needs(a, 'selfHas'));
  for (let i = 0; i < kit.length; i++) {
    for (let j = 0; j < kit.length; j++) {
      if (i === j) continue;
      const A = kit[i]!;
      const B = kit[j]!;
      for (const s of foe[i]!) if (needFoe[j]!.has(s)) synergy.push({ a: i, b: j, why: `${A.name} makes them ${s}, which ${B.name} needs` });
      for (const s of self[i]!) if (needSelf[j]!.has(s)) synergy.push({ a: i, b: j, why: `${A.name} makes you ${s}, which ${B.name} needs` });
      if (i < j) {
        for (const [x, y, why] of GOOD_COMBOS) {
          if ((foe[i]!.has(x) && foe[j]!.has(y)) || (foe[i]!.has(y) && foe[j]!.has(x))) synergy.push({ a: i, b: j, why });
        }
        for (const [x, y, why] of BAD_COMBOS) {
          if ((foe[i]!.has(x) && foe[j]!.has(y)) || (foe[i]!.has(y) && foe[j]!.has(x))) antiSynergy.push({ a: i, b: j, why: `${why} on the opponent` });
          if ((self[i]!.has(x) && self[j]!.has(y)) || (self[i]!.has(y) && self[j]!.has(x))) antiSynergy.push({ a: i, b: j, why: `${why} on you` });
        }
      }
      if (foe[i]!.has('Frozen') && bigHit(B) && i !== j) synergy.push({ a: i, b: j, why: `${B.name} can shatter ${A.name}'s ice` });
      if (self[i]!.has('Enraged') && heals(B)) antiSynergy.push({ a: i, b: j, why: `${A.name} makes you Enraged, which blocks ${B.name}'s healing` });
      if (cleanses(A, 'opponent') && (needFoe[j]!.size > 0 || foe[j]!.size > 0)) antiSynergy.push({ a: i, b: j, why: `${A.name} wipes the statuses ${B.name} puts on them` });
      if (cleanses(A, 'self') && (needSelf[j]!.size > 0 || [...self[j]!].some((s) => GOOD_STATUSES.includes(s)))) antiSynergy.push({ a: i, b: j, why: `${A.name} wipes the status ${B.name} gives you` });
    }
  }
  return { synergy, antiSynergy };
}

export function checkKit(kit: Ability[]): { ok: boolean; problems: string[] } {
  const { synergy, antiSynergy } = kitLinks(kit);
  const problems: string[] = [];
  if (kit.length !== 5) problems.push(`a kit needs exactly 5 abilities, not ${kit.length}`);
  if (!synergy.length) problems.push('no synergy pair');
  if (!antiSynergy.length) problems.push('no anti-synergy pair');
  const names = new Set(kit.map((a) => a.name.toLowerCase()));
  if (names.size !== kit.length) problems.push('two abilities share a name');
  return { ok: problems.length === 0, problems };
}
