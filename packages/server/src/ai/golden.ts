/**
 * Golden-set runner: `pnpm ai:golden [--provider claude-cli] [--prompt describe-photo] [--repeat 2]`
 *
 * Runs every example in prompts/golden/<prompt>.v<N>.json through one provider (default: the
 * host's first choice from the settings screen), with no cache and no fallback, and prints how
 * many answers were valid. Run it before locking a new prompt version.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { AIService } from './AIService.ts';
import { PROMPTS_DIR, listPrompts } from './prompts.ts';
import {
  checkAiTask,
  describePhotoTask,
  dressFighterTask,
  figureImage,
  inventAnswersTask,
  inventCharacterTask,
  visionCheckTask,
  writeQuestionsTask,
  type CharacterSheet,
  type InventAnswersInput,
} from './tasks.ts';
import type { SpiceLevel, SurveyCategory } from '@fp/shared';
import { drawEffectsTask, drawIconsTask, makeAbilitiesTask, kitProblems, parseKit, type MakeAbilitiesInput } from './abilityTasks.ts';
import { LIBRARY } from '../abilities/library.ts';
import { ICON_SIZE, IMPACT_SIZE, THING_SIZE, runDrawCommands, type AbilityRole } from '@fp/shared';
import { shapeImage, type TestColor, type TestShape } from './testImages.ts';
import { PROVIDER_IDS, type AIImage, type AITask, type ProviderId } from './types.ts';

const args = process.argv.slice(2);
const opt = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const dataDir = resolve(process.env.DB_PATH ? resolve(process.env.DB_PATH, '..') : 'data');
const ai = new AIService({ dataDir, log: (m) => console.log(m) });
const provider = (opt('provider') ?? ai.settings.chain()[0]) as ProviderId;
if (!PROVIDER_IDS.includes(provider)) {
  console.error(`Unknown provider "${provider}". Use one of: ${PROVIDER_IDS.join(', ')}`);
  process.exit(2);
}
const only = opt('prompt');
const repeat = Math.max(1, Number(opt('repeat') ?? 1));

interface Case {
  name: string;
  [k: string]: unknown;
}

function imageFor(spec: string): AIImage {
  if (spec === 'figure') return figureImage();
  const [kind, shape, color] = spec.split(':');
  if (kind === 'shape') return shapeImage(shape as TestShape, color as TestColor);
  throw new Error(`Unknown image "${spec}"`);
}

const MIME: Record<string, AIImage['mediaType']> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

/** Builds the task for one golden case. Expectations beyond the schema go in `expect`. */
function taskFor(prompt: string, c: Case): { task: AITask<any>; expect?: Record<string, unknown> } {
  if (prompt === 'check-ai') return { task: checkAiTask(Number(c.a), Number(c.b)) };
  if (prompt === 'vision-check') return { task: visionCheckTask(c.shape as TestShape, c.color as TestColor) };
  if (prompt === 'describe-photo') {
    const img = c.file ? { mediaType: MIME[extname(String(c.file)).toLowerCase()]!, data: readFileSync(String(c.file)).toString('base64') } : imageFor(String(c.image));
    return { task: describePhotoTask(img, c.name.slice(0, 24), { cache: false }), expect: c.expect as Record<string, unknown> };
  }
  if (prompt === 'invent-character') return { task: inventCharacterTask(String(c.bot), String(c.concept), { cache: false }), expect: c.expect as Record<string, unknown> };
  if (prompt === 'dress-fighter') return { task: dressFighterTask(c.sheet as CharacterSheet, { cache: false }), expect: c.expect as Record<string, unknown> };
  if (prompt === 'write-questions') {
    return { task: writeQuestionsTask({ name: String(c.target), about: String(c.about), spice: c.spice as SpiceLevel, categories: c.categories as SurveyCategory[] }) };
  }
  if (prompt === 'invent-answer') {
    return { task: inventAnswersTask({ name: String(c.target), about: String(c.about), spice: c.spice as SpiceLevel, questions: c.questions as InventAnswersInput['questions'] }) };
  }
  if (prompt === 'make-abilities') {
    return {
      task: makeAbilitiesTask({
        name: String(c.target), about: String(c.about), signature: String(c.signature), spice: c.spice as SpiceLevel,
        stories: c.stories as MakeAbilitiesInput['stories'], roles: c.roles as AbilityRole[],
      }),
    };
  }
  const lib = (names: unknown) => (names as string[]).map((n) => LIBRARY.find((a) => a.name === n)!);
  if (prompt === 'draw-icons') return { task: { ...drawIconsTask(lib(c.library)), cache: false } };
  if (prompt === 'draw-effects') return { task: { ...drawEffectsTask(lib(c.library)), cache: false } };
  throw new Error(`No golden runner for "${prompt}" yet`);
}

/** --art: the parsed kit or the drawings, in the terminal. */
function printArt(name: string, v: any): void {
  const show = (rows: string[]) => rows.map((r) => '      ' + r).join('\n');
  if (name === 'make-abilities') {
    const { abilities } = parseKit(v);
    abilities.forEach((a) => console.log(`    ${a?.name}: ${a ? JSON.stringify(a.effects) : 'unusable'}`));
    console.log(`    synergy: ${v.synergy}\n    anti: ${v.antiSynergy}\n    problems: ${kitProblems(v).join('; ') || 'none'}`);
  }
  if (name === 'draw-icons') for (const ic of v.icons) console.log(`    ${ic.name}\n${show(runDrawCommands(ic.commands, ICON_SIZE, ICON_SIZE))}`);
  if (name === 'draw-effects') for (const e of v.effects) console.log(`    ${e.name}\n${show(runDrawCommands(e.thing, THING_SIZE, THING_SIZE))}\n${show(runDrawCommands(e.impact, IMPACT_SIZE, IMPACT_SIZE))}`);
}

const prompts = listPrompts().filter((p) => !only || p.name === only);
let pass = 0;
let total = 0;
console.log(`Golden sets on ${provider}${repeat > 1 ? `, ${repeat} times each` : ''}\n`);
for (const p of prompts) {
  const file = join(PROMPTS_DIR, 'golden', `${p.name}.v${p.version}.json`);
  if (!existsSync(file)) {
    console.log(`${p.file}: no golden set (add ${file})`);
    continue;
  }
  const cases: Case[] = JSON.parse(readFileSync(file, 'utf8')).cases;
  if (p.name === 'describe-photo') {
    const dir = join(dataDir, 'golden-photos');
    if (existsSync(dir)) {
      for (const f of readdirSync(dir)) if (MIME[extname(f).toLowerCase()]) cases.push({ name: f, file: join(dir, f), expect: { usable: true } });
    }
  }
  console.log(`${p.file}`);
  for (const c of cases) {
    for (let r = 0; r < repeat; r++) {
      total++;
      const { task, expect } = taskFor(p.name, c);
      const t0 = Date.now();
      try {
        const res = await ai.run({ ...task, providers: [provider], cache: false });
        // "a.b" reads a nested field; "x|y" accepts either value
        const read = (k: string) => k.split('.').reduce<unknown>((o, part) => (o as Record<string, unknown> | undefined)?.[part], res.value);
        const ok = (k: string, v: unknown) => (typeof v === 'string' && v.includes('|') ? v.split('|').includes(String(read(k))) : read(k) === v);
        const wrong = Object.entries(expect ?? {}).filter(([k, v]) => !ok(k, v));
        const tries = res.attempts.length;
        if (wrong.length) {
          console.log(`  ✗ ${c.name}: valid JSON but ${wrong.map(([k, v]) => `${k} should be ${JSON.stringify(v)}`).join(', ')}`);
        } else {
          pass++;
          console.log(`  ✓ ${c.name} (${((Date.now() - t0) / 1000).toFixed(1)} s${tries > 1 ? `, ${tries} tries` : ''})`);
        }
        if (args.includes('--show')) console.log('    ' + JSON.stringify(res.value));
        if (args.includes('--art')) printArt(p.name, res.value);
      } catch (e) {
        console.log(`  ✗ ${c.name}: ${(e as Error).message.slice(0, 400)}`);
      }
    }
  }
}
console.log(`\n${pass} of ${total} passed`);
process.exit(pass === total ? 0 : 1);
