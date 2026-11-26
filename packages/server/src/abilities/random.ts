/**
 * Random abilities from the catalogue, with numbers at their limits, for the fuzz test.
 * They go through parseAbility like the AI's would.
 */
import {
  ACTIVATIONS,
  CONDITION_KINDS,
  EFFECT_KINDS,
  EFFECT_SPECS,
  HINT_TYPES,
  STATUSES,
  TARGETS,
  TRIGGERS,
  type Ability,
  type EffectKind,
} from '@fp/shared';
import { parseAbility } from './parse.ts';

const pick = <T>(r: () => number, list: readonly T[]): T => list[Math.floor(r() * list.length)]!;

function randomEffect(r: () => number, kind: EffectKind, depth = 0): Record<string, unknown> {
  const e: Record<string, unknown> = { kind };
  for (const [key, p] of Object.entries(EFFECT_SPECS[kind].params)) {
    if (p.type === 'num') {
      const x = r();
      // Mostly the extremes: that's where things break.
      e[key] = x < 0.4 ? p.max : x < 0.7 ? p.min : p.min + r() * (p.max - p.min);
    } else if (p.type === 'enum') e[key] = pick(r, p.options);
    else e[key] = 'Your phone is on fire';
  }
  if (r() < 0.25) {
    const c = pick(r, CONDITION_KINDS);
    e.if = { kind: c, status: pick(r, STATUSES), value: Math.round(r() * 100) };
  }
  if (r() < 0.2) e.delay = r() < 0.5 ? 3 : r() * 3;
  if ((kind === 'roulette' || kind === 'gamble') && depth === 0) {
    const plain = EFFECT_KINDS.filter((k) => EFFECT_SPECS[k].role !== 'meta');
    e.options = [0, 1, 2].map(() => randomEffect(r, pick(r, plain), 1));
  }
  return e;
}

export function randomAbilityInput(r: () => number, n = 0): Record<string, unknown> {
  const activation = pick(r, ACTIVATIONS);
  const count = 1 + Math.floor(r() * 4);
  const effects = Array.from({ length: count }, () => randomEffect(r, pick(r, EFFECT_KINDS)));
  const input: Record<string, unknown> = {
    name: `Fuzz ${n}`,
    hint: { type: pick(r, HINT_TYPES), vague: 'random' },
    activation,
    target: pick(r, TARGETS),
    cooldown: r() < 0.5 ? 3 : 3 + r() * 17,
    effects,
  };
  if (activation === 'passive') input.trigger = { on: pick(r, TRIGGERS), value: Math.round(r() * 30), status: pick(r, STATUSES) };
  if (r() < 0.15) input.cost = { hp: Math.round(r() * 30), status: r() < 0.5 ? pick(r, STATUSES) : undefined, duration: 8 };
  return input;
}

/** A random ability the engine must cope with (falls back to a plain strike if parsing dropped everything). */
export function randomAbility(r: () => number, n = 0): Ability {
  for (let i = 0; i < 10; i++) {
    const { ability } = parseAbility(randomAbilityInput(r, n));
    if (ability) return ability;
  }
  return parseAbility({ name: `Fuzz ${n}`, hint: { type: 'melee', vague: '' }, effects: [{ kind: 'strike' }] }).ability!;
}
