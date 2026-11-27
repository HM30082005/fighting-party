import { hasRussian, inRoomLanguage } from './roomLanguage.ts';
/**
 * Stage 9: the AI tasks for abilities.
 *
 *   survey stories + fighter + rolled roles ──make-abilities──▶ 5 abilities from the stage 8 catalogue
 *   the 5 abilities ──draw-icons──▶ a 24x24 icon each (drawing commands, like the fighter's item)
 *   the 3 picked abilities ──draw-effects──▶ a 16x16 "thing" + 32x32 "impact" sprite each
 *
 * Every answer is checked with the stage 8 parser and kit rules before it is accepted, and the
 * errors go back to the model for another try. The server balances the numbers afterwards: the AI
 * never decides how strong anything really is.
 */
import { z } from 'zod';
import {
  ABILITY_LIMITS,
  ACTIVATIONS,
  CONDITION_KINDS,
  EFFECT_KINDS,
  EFFECT_SPECS,
  HINT_TYPES,
  ICON_SIZE,
  IMPACT_SIZE,
  STATUSES,
  STATUS_TEXT,
  TARGETS,
  THING_SIZE,
  TRIGGERS,
  type Ability,
  type AbilityRole,
  type DrawCommand,
  type EffectKind,
  type SpiceLevel,
  drawCommandSchema,
  gridPixels,
  runDrawCommands,
  type RoomLanguage,
} from '@fp/shared';
import { checkKit } from '../abilities/kit.ts';
import { parseAbility } from '../abilities/parse.ts';
import { describeAbility } from '../abilities/describe.ts';
import { loadPrompt, renderPrompt } from './prompts.ts';
import { SPICE_PROMPTS, paletteTable } from './tasks.ts';
import type { AITask } from './types.ts';

function fromPrompt<T>(name: string, slots: Record<string, string>, rest: Omit<AITask<T>, 'name' | 'version' | 'system' | 'prompt'>): AITask<T> {
  const p = loadPrompt(name);
  return { name, version: p.version, ...renderPrompt(p, slots), ...rest };
}

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'must be a #rrggbb colour');

// ------------------------------------------------------------------------------ the catalogue, as the AI reads it

const FAMILY_TITLES: Record<string, string> = {
  damage: 'Damage', movement: 'Movement', defence: 'Defence and healing (on you)', buff: 'Buffs (on you)',
  debuff: 'Debuffs (on the opponent)', control: 'Control (on the opponent)', summon: 'Summons and zones', chaos: 'Chaos',
};
const ROLE_NOTE: Record<string, string> = {
  delivery: 'attack: must connect; carries the riders',
  rider: 'on the opponent: rides on the attack, or reaches them by the target',
  self: 'on you',
  world: 'put into the arena',
  meta: 'wraps other blocks (fill "options")',
};

/** Every building block with its parameters and ranges, grouped by family. */
export function catalogueText(): string {
  const out: string[] = [];
  for (const fam of Object.keys(FAMILY_TITLES)) {
    out.push(`### ${FAMILY_TITLES[fam]}`);
    for (const kind of EFFECT_KINDS) {
      const s = EFFECT_SPECS[kind];
      if (s.family !== fam) continue;
      const params = Object.entries(s.params).map(([k, p]) => {
        if (p.type === 'num') return `${k} ${p.min}-${p.max}${p.unit ? ' ' + p.unit : ''}`;
        if (p.type === 'enum') return `${k}: ${p.options.join('|')}`;
        return `${k}: text up to ${p.max} chars`;
      });
      out.push(`- ${kind} [${ROLE_NOTE[s.role]}${s.ultimateOnly ? '; ultimate only' : ''}]: ${s.about}.${params.length ? ' Params: ' + params.join(', ') : ''}`);
    }
  }
  return out.join('\n');
}

export const statusText = () => STATUSES.map((s) => `- ${s}: ${STATUS_TEXT[s]}`).join('\n');

export const ROLE_PROMPTS: Record<AbilityRole, string> = {
  normal: 'NORMAL: a fair, solid ability.',
  wild: 'WILD: clearly too strong. Big numbers, nasty control, short cooldown.',
  dud: 'DUD: funny but weak or very situational (the joke is that it barely works).',
  broken: 'BROKEN: absurdly, gloriously overpowered. Max numbers, long control, short cooldown. Friends should scream when they see it.',
};

// ------------------------------------------------------------------------------ make-abilities

const paramSchema = z.object({ name: z.string().min(1).max(30), value: z.union([z.number(), z.string().max(60)]) });
const blockSchema = z.object({ kind: z.enum(EFFECT_KINDS as [EffectKind, ...EffectKind[]]), params: z.array(paramSchema).max(6) });
const aiEffectSchema = blockSchema.extend({
  if: z.object({ kind: z.enum(['none', ...CONDITION_KINDS] as const), status: z.enum(['none', ...STATUSES] as const), value: z.number() }),
  delay: z.number(),
  options: z.array(blockSchema).max(3),
});

const aiAbilitySchema = z.object({
  name: z.string().trim().min(2).max(ABILITY_LIMITS.nameMax),
  /** Which story it comes from (a short retelling). */
  story: z.string().trim().min(3).max(ABILITY_LIMITS.storyMax),
  hintType: z.enum(HINT_TYPES),
  vague: z.string().trim().min(3).max(ABILITY_LIMITS.vagueMax),
  activation: z.enum(ACTIVATIONS),
  trigger: z.object({ on: z.enum(['none', ...TRIGGERS] as const), value: z.number(), status: z.enum(['none', ...STATUSES] as const) }),
  target: z.enum(TARGETS),
  cooldown: z.number(),
  cost: z.object({ hp: z.number(), status: z.enum(['none', ...STATUSES] as const), duration: z.number() }),
  color: hex,
  effects: z.array(aiEffectSchema).min(1).max(ABILITY_LIMITS.maxEffects),
});
export type AIAbility = z.infer<typeof aiAbilitySchema>;

const kitShape = z.object({
  abilities: z.array(aiAbilitySchema).length(ABILITY_LIMITS.kitSize),
  synergy: z.string().trim().min(5).max(300),
  antiSynergy: z.string().trim().min(5).max(300),
});
export type MakeAbilitiesAnswer = z.infer<typeof kitShape>;

const paramsOf = (params: { name: string; value: number | string }[]) => Object.fromEntries(params.map((p) => [p.name.trim(), p.value]));

/** The AI's structured-output shape → the loose ability input parseAbility() takes. */
export function toAbilityInput(a: AIAbility): Record<string, unknown> {
  return {
    name: a.name,
    story: a.story,
    hint: { type: a.hintType, vague: a.vague },
    activation: a.activation,
    ...(a.trigger.on !== 'none' ? { trigger: { on: a.trigger.on, value: a.trigger.value, ...(a.trigger.status !== 'none' ? { status: a.trigger.status } : {}) } } : {}),
    target: a.target,
    cooldown: a.cooldown,
    ...(a.cost.hp > 0 || a.cost.status !== 'none' ? { cost: { ...(a.cost.hp > 0 ? { hp: a.cost.hp } : {}), ...(a.cost.status !== 'none' ? { status: a.cost.status, duration: a.cost.duration } : {}) } } : {}),
    color: a.color,
    effects: a.effects.map((e) => ({
      ...paramsOf(e.params),
      kind: e.kind,
      ...(e.if.kind !== 'none' ? { if: { kind: e.if.kind, ...(e.if.status !== 'none' ? { status: e.if.status } : {}), value: e.if.value } } : {}),
      ...(e.delay > 0 ? { delay: e.delay } : {}),
      ...(e.options.length ? { options: e.options.map((o) => ({ ...paramsOf(o.params), kind: o.kind })) } : {}),
    })),
  };
}

const BDC = new Set(['buff', 'debuff', 'control']);
const FOE_CONTROL = new Set(['debuff', 'control']);
const families = (a: Ability) => a.effects.flatMap((e) => [e, ...(e.options ?? [])]).map((e) => (e.kind === 'applyStatus' ? (e.on === 'self' ? 'buff' : 'debuff') : EFFECT_SPECS[e.kind].family));

/** Parses the 5 abilities; null entries could not be used. */
export function parseKit(ans: MakeAbilitiesAnswer): { abilities: (Ability | null)[]; warnings: string[][] } {
  const res = ans.abilities.map((a) => parseAbility(toAbilityInput(a)));
  return { abilities: res.map((r) => r.ability), warnings: res.map((r) => r.warnings) };
}

/** Everything a kit must have; each problem is fed back to the model. */
export function kitProblems(ans: MakeAbilitiesAnswer): string[] {
  const problems: string[] = [];
  const { abilities, warnings } = parseKit(ans);
  abilities.forEach((a, i) => {
    if (!a) problems.push(`ability ${i + 1} ("${ans.abilities[i]!.name}") has no usable effects: ${warnings[i]!.join('; ')}`);
  });
  const ok = abilities.filter((a): a is Ability => !!a);
  if (ok.length < abilities.length) return problems;
  const check = checkKit(ok);
  for (const p of check.problems) {
    if (p === 'no synergy pair') {
      problems.push('no synergy pair: one ability must put a status on the opponent (e.g. Soaked via applyStatus, or slow → Slowed) and another must have an effect with if {kind:"foeHas", status:<that status>}; or two abilities apply Soaked + Shocked, Soaked + Frozen, Burning + Stinky or Drunk + Confused');
    } else if (p === 'no anti-synergy pair') {
      problems.push('no anti-synergy pair: e.g. one ability puts Soaked on the opponent and another Burning (they cancel), or one makes you Enraged (applyStatus on:self) while another heals, or one cleanses the opponent while another debuffs them');
    } else problems.push(p);
  }
  const withBdc = ok.filter((a) => families(a).some((f) => BDC.has(f))).length;
  if (withBdc < 4) problems.push(`only ${withBdc} of 5 abilities have a buff, debuff or control block: at least 4 need one`);
  const onFoe = ok.filter((a) => families(a).some((f) => FOE_CONTROL.has(f))).length;
  if (onFoe < 2) problems.push(`only ${onFoe} abilities put a debuff or control (stun, silence, disarm, root, freeze, slow...) on the opponent: at least 2 must`);
  const ults = ok.filter((a) => a.activation === 'ultimate').length;
  if (ults > 1) problems.push(`${ults} ultimates: at most 1`);
  const passives = ok.filter((a) => a.activation === 'passive').length;
  if (passives > 2) problems.push(`${passives} passives: at most 2`);
  return problems;
}

export interface MakeAbilitiesInput {
  name: string;
  /** "a person in a red hoodie; Here for the snacks", or "". */
  about: string;
  /** The fighter's signature ("red curly hair and a guitar"), or "". */
  signature: string;
  spice: SpiceLevel;
  language?: RoomLanguage;
  stories: { question: string; answer: string; invented: boolean; by: string }[];
  roles: AbilityRole[];
}

/** A plausible kit for the Fake provider: a few library-shaped abilities with a synergy and anti-synergy. */
export function fakeKit(name: string, language?: RoomLanguage): MakeAbilitiesAnswer {
  const p = (o: Record<string, number | string>) => Object.entries(o).map(([k, v]) => ({ name: k, value: v }));
  const none = { if: { kind: 'none' as const, status: 'none' as const, value: 0 }, delay: 0, options: [] };
  const base = { trigger: { on: 'none' as const, value: 0, status: 'none' as const }, cost: { hp: 0, status: 'none' as const, duration: 0 } };
  const kit: MakeAbilitiesAnswer = {
    abilities: [
      { ...base, name: `${name.slice(0, 16)}'s Spill`, story: 'Spilled a drink on everyone', hintType: 'projectile', vague: 'Oops, all over you', activation: 'tap', target: 'projectile', cooldown: 7, color: '#3fa7ff',
        effects: [{ kind: 'projectile', params: p({ damage: 6, speed: 7, path: 'arc' }), ...none }, { kind: 'applyStatus', params: p({ status: 'Soaked', duration: 5 }), ...none }] },
      { ...base, name: 'Shocking Take', story: 'Says the wildest things', hintType: 'curse', vague: 'Bzzzt', activation: 'tap', target: 'projectile', cooldown: 9, color: '#ffd23c',
        effects: [{ kind: 'stun', params: p({ duration: 0.8 }), ...none, if: { kind: 'foeHas', status: 'Soaked', value: 0 } }, { kind: 'applyStatus', params: p({ status: 'Shocked', duration: 3 }), ...none }] },
      { ...base, name: 'Hot Mess', story: 'Set the kitchen on fire', hintType: 'projectile', vague: 'Spicy', activation: 'tap', target: 'projectile', cooldown: 8, color: '#ff6a5a',
        effects: [{ kind: 'projectile', params: p({ damage: 7, speed: 8, path: 'bounce' }), ...none }, { kind: 'dot', params: p({ dps: 2, duration: 4, status: 'Burning' }), ...none }] },
      { ...base, name: 'Gym Selfie', story: 'Posts every workout', hintType: 'support', vague: 'Do you even lift', activation: 'tap', target: 'self', cooldown: 12, color: '#8fd14f',
        effects: [{ kind: 'hyped', params: p({ pct: 25, duration: 6 }), ...none }, { kind: 'damageUp', params: p({ pct: 20, duration: 6 }), ...none }] },
      { ...base, name: 'Group Chat Ghost', story: 'Never answers the group chat', hintType: 'curse', vague: 'Left on read', activation: 'tap', target: 'opponent', cooldown: 10, color: '#a3a3b0',
        effects: [{ kind: 'silence', params: p({ duration: 2 }), ...none }, { kind: 'slow', params: p({ pct: 25, duration: 3 }), ...none }] },
    ],
    synergy: 'The Spill soaks them so Shocking Take stuns',
    antiSynergy: 'Hot Mess sets them Burning, which the Spill puts out',
  };
  if (language !== 'ru') return kit;
  const lines = [
    ['Компотный залп', 'Пролил компот на весь стол и потребовал повтора.', 'Только скатерть поменяли…'],
    ['Мнение под напряжением', 'Выдал такой тейк, что чат завис.', 'А теперь пощекочет.'],
    ['Шаурма с огоньком', 'Заказал поострее и поджёг кухню.', 'Острота: «мне как обычно».'],
    ['Подход на камеру', 'Поставил телефон у стойки и забыл сделать подход.', 'Снимай, я сейчас.'],
    ['Был в сети недавно', 'Прочитал весь чат и ответил на следующий день.', 'Прочитано в 03:17.'],
  ];
  return { ...kit, abilities: kit.abilities.map((a, i) => ({
    ...a, name: lines[i]![0]!, story: lines[i]![1]!, vague: lines[i]![2]!,
  })) };
}

export function makeAbilitiesTask(input: MakeAbilitiesInput): AITask<MakeAbilitiesAnswer> {
  const name = input.name.slice(0, 24) || 'this fighter';
  const stories = input.stories.length
    ? input.stories.map((s, i) => `${i + 1}. Q: ${s.question}\n   A (${s.invented ? 'made up by the game' : `by ${s.by.slice(0, 24)}`}): ${s.answer}`).join('\n')
    : '(nobody answered: invent 5 funny stories that fit the fighter)';
  return inRoomLanguage(fromPrompt(
    'make-abilities',
    {
      name,
      about: input.about.slice(0, 200) || 'unknown (random fighter)',
      signature: input.signature.slice(0, 80) || 'nothing special',
      spice: SPICE_PROMPTS[input.spice],
      stories,
      roles: input.roles.map((r, i) => `Ability ${i + 1}: ${ROLE_PROMPTS[r]}`).join('\n'),
      catalogue: catalogueText(),
      statuses: statusText(),
      hintTypes: HINT_TYPES.join(', '),
    },
    {
      schema: kitShape.superRefine((v, ctx) => {
        if (input.language === 'ru' && v.abilities.some((a) => ![a.name, a.story, a.vague].every(hasRussian))) {
          ctx.addIssue({ code: 'custom', path: ['abilities'], message: 'Write each name, story and hint in Russian.' });
        }
        for (const p of kitProblems(v)) ctx.addIssue({ code: 'custom', path: ['abilities'], message: p });
      }),
      fake: () => fakeKit(name, input.language),
      cache: false,
      maxAttempts: 3,
      timeoutMs: 240_000,
    },
  ), input.language);
}

// ------------------------------------------------------------------------------ draw-icons

const drawing = (max: number) => z.array(drawCommandSchema).max(max);

const iconsShape = (n: number) =>
  z
    .object({ icons: z.array(z.object({ name: z.string().max(60), commands: drawing(90) })).length(n) })
    .superRefine((v, ctx) => {
      const grids = v.icons.map((ic) => runDrawCommands(ic.commands, ICON_SIZE, ICON_SIZE));
      grids.forEach((g, i) => {
        const n = gridPixels(g);
        if (n < 70) ctx.addIssue({ code: 'custom', path: ['icons', i, 'commands'], message: `icon ${i + 1} only fills ${n} of the 576 pixels: draw it bigger and bolder (aim for 150-350)` });
      });
      if (new Set(grids.map((g) => g.join(''))).size !== grids.length) ctx.addIssue({ code: 'custom', path: ['icons'], message: 'two icons are identical: each ability needs its own picture' });
    });
export type DrawIconsAnswer = { icons: { name: string; commands: DrawCommand[] }[] };

const abilityBrief = (a: Ability, i: number) =>
  `${i + 1}. "${a.name}" (${a.hint.type}; colour ${a.color ?? 'any'}). Story: ${a.story ?? '-'}. Does: ${describeAbility(a)}`;

/** A simple coloured gem per ability, for the Fake provider. */
function fakeIcon(i: number): DrawCommand[] {
  const c = [16, 24, 21, 19, 27][i % 5]!;
  return [
    { op: 'rect', x: 4, y: 6 + (i % 3), x2: 11, y2: 18, c },
    { op: 'line', x: 4, y: 5, x2: 11, y2: 2 + i, c: 12 },
    { op: 'mirror', x: 0, y: 0, x2: 0, y2: 0, c: 0 },
    { op: 'outline', x: 0, y: 0, x2: 0, y2: 0, c: 6 },
  ];
}

export function drawIconsTask(abilities: Ability[]): AITask<DrawIconsAnswer> {
  return fromPrompt(
    'draw-icons',
    { palette: paletteTable(), abilities: abilities.map(abilityBrief).join('\n'), count: String(abilities.length) },
    {
      schema: iconsShape(abilities.length) as z.ZodType<DrawIconsAnswer>,
      fake: () => ({ icons: abilities.map((a, i) => ({ name: a.name, commands: fakeIcon(i) })) }),
      maxAttempts: 2,
      timeoutMs: 180_000,
    },
  );
}

// ------------------------------------------------------------------------------ draw-effects

const effectsShape = (n: number) =>
  z
    .object({ effects: z.array(z.object({ name: z.string().max(60), thing: drawing(60), impact: drawing(90) })).length(n) })
    .superRefine((v, ctx) => {
      v.effects.forEach((e, i) => {
        const t = gridPixels(runDrawCommands(e.thing, THING_SIZE, THING_SIZE));
        const m = gridPixels(runDrawCommands(e.impact, IMPACT_SIZE, IMPACT_SIZE));
        if (t < 25) ctx.addIssue({ code: 'custom', path: ['effects', i, 'thing'], message: `the thing of effect ${i + 1} only fills ${t} of 256 pixels: draw it bigger (60-160)` });
        if (m < 90) ctx.addIssue({ code: 'custom', path: ['effects', i, 'impact'], message: `the impact of effect ${i + 1} only fills ${m} of 1024 pixels: draw it bigger (250-600)` });
      });
    });
export type DrawEffectsAnswer = { effects: { name: string; thing: DrawCommand[]; impact: DrawCommand[] }[] };

function fakeEffect(i: number): { thing: DrawCommand[]; impact: DrawCommand[] } {
  const c = [18, 23, 27][i % 3]!;
  return {
    thing: [{ op: 'rect', x: 3, y: 4, x2: 7, y2: 11, c }, { op: 'px', x: 6, y: 6, c: 12, x2: 0, y2: 0 }, { op: 'mirror', x: 0, y: 0, x2: 0, y2: 0, c: 0 }, { op: 'outline', x: 0, y: 0, x2: 0, y2: 0, c: 6 }],
    impact: [
      { op: 'rect', x: 8, y: 8, x2: 15, y2: 23, c },
      { op: 'line', x: 2, y: 16, x2: 15, y2: 3, c: 19 },
      { op: 'line', x: 2, y: 16, x2: 15, y2: 29, c: 19 },
      { op: 'rect', x: 12, y: 12, x2: 15, y2: 19, c: 12 },
      { op: 'mirror', x: 0, y: 0, x2: 0, y2: 0, c: 0 },
    ],
  };
}

export function drawEffectsTask(abilities: Ability[]): AITask<DrawEffectsAnswer> {
  return fromPrompt(
    'draw-effects',
    { palette: paletteTable(), abilities: abilities.map(abilityBrief).join('\n'), count: String(abilities.length) },
    {
      schema: effectsShape(abilities.length) as z.ZodType<DrawEffectsAnswer>,
      fake: () => ({ effects: abilities.map((a, i) => ({ name: a.name, ...fakeEffect(i) })) }),
      maxAttempts: 2,
      timeoutMs: 180_000,
    },
  );
}
