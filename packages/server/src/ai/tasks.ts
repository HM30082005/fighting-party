import { hasRussian, inRoomLanguage } from './roomLanguage.ts';
/**
 * The AI tasks the game can run so far. Stage 5 has the health checks and the photo character
 * sheet; later stages add dress-fighter, write-questions, make-abilities and the art prompts the
 * same way: a locked prompt file + a Zod schema + a made-up answer + (where it helps) a fallback.
 */
import { z } from 'zod';
import {
  BODY_TYPES,
  BOTTOMS,
  CHEST_SIZE,
  EXTRAS,
  EYEWEAR,
  FACIAL_HAIR,
  FIGHTER_PALETTE,
  HAIR_STYLES,
  HEADWEAR,
  ITEM_ANCHORS,
  ITEM_SIZE,
  PALETTE_NAMES,
  PALETTE_SIZE,
  SHOES,
  SKIN_IDS,
  SURVEY_CATEGORIES,
  SURVEY_CATEGORY_LABELS,
  TOPS,
  type SpiceLevel,
  type SurveyCategory,
  drawCommandSchema,
  gridPixels,
  runDrawCommands,
  type RoomLanguage,
} from '@fp/shared';
import { loadPrompt, renderPrompt } from './prompts.ts';
import { QUESTION_BANK, bankQuestions, fillName, madeUpAnswer } from '../survey/questionBank.ts';
import { TEST_COLORS, TEST_SHAPES, figureImage, shapeImage, type TestColor, type TestShape } from './testImages.ts';
import type { AIImage, AITask } from './types.ts';

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'must be a #rrggbb colour');
const short = (max: number) => z.string().trim().min(1).max(max);

function fromPrompt<T>(name: string, slots: Record<string, string>, rest: Omit<AITask<T>, 'name' | 'version' | 'system' | 'prompt'>): AITask<T> {
  const p = loadPrompt(name);
  return { name, version: p.version, ...renderPrompt(p, slots), ...rest };
}

// ------------------------------------------------------------------------------ check-ai

export const checkAiSchema = z.object({ sum: z.number(), kickName: short(60) });
export type CheckAi = z.infer<typeof checkAiSchema>;

/** Text-only health check: a sum the model must get right, plus a bit of creativity. */
export function checkAiTask(a: number, b: number): AITask<CheckAi> {
  return fromPrompt('check-ai', { a: String(a), b: String(b) }, {
    schema: checkAiSchema.refine((v) => v.sum === a + b, { message: `sum should be ${a + b}`, path: ['sum'] }),
    fake: () => ({ sum: a + b, kickName: 'The Polite Shin Tap' }),
    cache: false,
  });
}

// ------------------------------------------------------------------------------ vision-check

export const visionCheckSchema = z.object({ shape: z.enum(TEST_SHAPES), color: z.enum(Object.keys(TEST_COLORS) as [TestColor, ...TestColor[]]) });
export type VisionCheck = z.infer<typeof visionCheckSchema>;

/**
 * Photo health check: a randomly picked coloured shape. A wrong answer fails validation, so a
 * provider that can't really see pictures can't pass by guessing for long.
 */
export function visionCheckTask(shape: TestShape, color: TestColor): AITask<VisionCheck> {
  return fromPrompt('vision-check', {}, {
    schema: visionCheckSchema.refine((v) => v.shape === shape && v.color === color, { message: `the picture shows a ${color} ${shape}` }),
    images: [shapeImage(shape, color)],
    fake: () => ({ shape, color }),
    cache: false,
    maxAttempts: 2,
  });
}

// ------------------------------------------------------------------------------ describe-photo

const garment = z.object({ kind: short(40), color: hex });

export const characterSheetSchema = z.object({
  usable: z.boolean(),
  reason: z.string().max(200),
  subject: short(80),
  bodyType: z.enum(['slim', 'average', 'broad', 'round', 'tiny', 'tall']),
  skinTone: hex,
  hair: z.object({ style: short(40), color: hex }),
  top: garment,
  bottom: garment,
  shoes: garment,
  accessories: z.array(garment).max(4),
  signatureFeature: short(60),
  vibe: short(80),
});
export type CharacterSheet = z.infer<typeof characterSheetSchema>;

export const FAKE_SHEET: CharacterSheet = {
  usable: true,
  reason: '',
  subject: 'a person in a red T-shirt',
  bodyType: 'average',
  skinTone: '#e0ac69',
  hair: { style: 'short messy', color: '#5a3719' },
  top: { kind: 'T-shirt', color: '#d22828' },
  bottom: { kind: 'jeans', color: '#2846b4' },
  shoes: { kind: 'trainers', color: '#191919' },
  accessories: [],
  signatureFeature: 'arms spread wide',
  vibe: 'Hugs first, asks questions never',
};

const RUSSIAN_SHEET: CharacterSheet = {
  ...FAKE_SHEET, subject: 'человек в красной футболке', signatureFeature: 'руки в стороны',
  vibe: 'Сначала обнимашки, потом вопросы.',
};
const CHARACTER_TEXT = 'The subject, reason, signatureFeature and vibe are player-facing. Write those in Russian. Keep mechanical clothing and appearance keywords in English for the sprite builder.';

/** Stage 10: a lobby bot's invented character (no photo) → character sheet, dressed like a photo fighter. */
export function inventCharacterTask(name: string, concept: string, opts: { cache?: boolean; language?: RoomLanguage } = {}): AITask<CharacterSheet> {
  return inRoomLanguage(fromPrompt('invent-character', { name: name.slice(0, 24) || 'Bot', concept: concept.slice(0, 80) }, {
    schema: characterSheetSchema.refine((v) => v.usable, { message: 'usable must be true', path: ['usable'] }),
    fake: () => opts.language === 'ru' ? { ...RUSSIAN_SHEET, vibe: 'Пик-пик. Сейчас будет катка.' } : { ...FAKE_SHEET, subject: concept.slice(0, 80), vibe: 'Beep boop, prepare to lose' },
    cache: opts.cache ?? false,
  }), opts.language, CHARACTER_TEXT);
}

/** Photo → character sheet (stage 6 turns it into a sprite). */
export function describePhotoTask(photo: AIImage, playerName: string, opts: { cache?: boolean; language?: RoomLanguage } = {}): AITask<CharacterSheet> {
  return inRoomLanguage(fromPrompt('describe-photo', { playerName: playerName.slice(0, 24) || 'Player' }, {
    schema: characterSheetSchema,
    images: [photo],
    fake: () => opts.language === 'ru' ? RUSSIAN_SHEET : FAKE_SHEET,
    cache: opts.cache,
  }), opts.language, CHARACTER_TEXT);
}

// ------------------------------------------------------------------------------ helpers

export function randomShape(random = Math.random): { shape: TestShape; color: TestColor } {
  const colors = Object.keys(TEST_COLORS) as TestColor[];
  return { shape: TEST_SHAPES[Math.floor(random() * TEST_SHAPES.length)]!, color: colors[Math.floor(random() * colors.length)]! };
}

export { figureImage };

// ------------------------------------------------------------------------------ dress-fighter

const partColor = z.number().int().min(0).max(PALETTE_SIZE - 1);
const part = <T extends readonly [string, ...string[]]>(styles: T) => z.object({ style: z.enum(styles), color: partColor });

/** The AI's answer: parts from the library plus drawing commands for the chest print and item. */
export const dressAnswerSchema = z
  .object({
    body: z.enum(BODY_TYPES),
    tall: z.boolean(),
    skin: z.number().int().min(0).max(SKIN_IDS.length - 1),
    hair: part(HAIR_STYLES),
    headwear: part(HEADWEAR),
    facialHair: part(FACIAL_HAIR),
    eyewear: part(EYEWEAR),
    top: z.object({ style: z.enum(TOPS), color: partColor, trim: partColor }),
    bottom: part(BOTTOMS),
    shoes: part(SHOES),
    extras: z.array(z.object({ kind: z.enum(EXTRAS), color: partColor })).max(3),
    chestCommands: z.array(drawCommandSchema).max(30),
    item: z.object({ anchor: z.enum(ITEM_ANCHORS), commands: z.array(drawCommandSchema).max(60) }),
    signature: short(60),
  })
  .superRefine((a, ctx) => {
    if (a.item.anchor !== 'none') {
      const n = gridPixels(runDrawCommands(a.item.commands, ITEM_SIZE, ITEM_SIZE));
      if (n < 12) ctx.addIssue({ code: 'custom', path: ['item', 'commands'], message: `the item only has ${n} pixels inside the 16x16 grid: draw it bigger, or use anchor "none" with no commands` });
    }
    if (a.chestCommands.length) {
      const n = gridPixels(runDrawCommands(a.chestCommands, CHEST_SIZE, CHEST_SIZE));
      if (n < 3) ctx.addIssue({ code: 'custom', path: ['chestCommands'], message: 'the chest print draws nothing inside the 8x8 grid' });
    }
    if (a.top.style !== 'none' && a.top.color === a.skin) {
      ctx.addIssue({ code: 'custom', path: ['top', 'color'], message: 'the top is the same colour as the skin, so it will not show: pick a different palette id' });
    }
  });
export type DressAnswer = z.infer<typeof dressAnswerSchema>;

/** The palette as the prompt shows it. */
export const paletteTable = () => FIGHTER_PALETTE.map((hex, i) => `${i}: ${PALETTE_NAMES[i]} ${hex}`).join('\n');

/** The made-up answer for the Fake provider: the fake sheet's fighter with a little heart print. */
export const FAKE_DRESS: DressAnswer = {
  body: 'average',
  tall: false,
  skin: 2,
  hair: { style: 'spiky', color: 8 },
  headwear: { style: 'none', color: 6 },
  facialHair: { style: 'none', color: 6 },
  eyewear: { style: 'none', color: 6 },
  top: { style: 'tshirt', color: 16, trim: 12 },
  bottom: { style: 'jeans', color: 25 },
  shoes: { style: 'trainers', color: 6 },
  extras: [],
  chestCommands: [
    { op: 'rect', x: 1, y: 2, x2: 3, y2: 4, c: 12 },
    { op: 'line', x: 2, y: 5, x2: 3, y2: 6, c: 12 },
    { op: 'mirror', x: 0, y: 0, x2: 0, y2: 0, c: 0 },
  ],
  item: { anchor: 'none', commands: [] },
  signature: 'arms spread wide for a hug',
};

/** Character sheet → fighter parts + drawings. Falls back to the keyword mapping of the sheet. */
export function dressFighterTask(sheet: CharacterSheet, opts: { cache?: boolean; language?: RoomLanguage } = {}): AITask<DressAnswer> {
  const { usable: _u, reason: _r, ...rest } = sheet;
  return inRoomLanguage(fromPrompt('dress-fighter', { palette: paletteTable(), sheet: JSON.stringify(rest, null, 2) }, {
    schema: dressAnswerSchema,
    fake: () => opts.language === 'ru' ? { ...FAKE_DRESS, signature: 'широко раскинутые руки для объятий' } : FAKE_DRESS,
    cache: opts.cache,
  }), opts.language, 'Write the player-facing signature in Russian.');
}

// ------------------------------------------------------------------------------ write-questions (stage 7)

/** How each spice level is described to the AI. */
export const SPICE_PROMPTS: Record<SpiceLevel, string> = {
  family:
    'Family-friendly. Playful teasing anyone could hear: habits, fails, food, games. No alcohol, drugs, sex or swearing.',
  pub:
    'Pub level. Nights out, drunk stories, crushes and mild swearing are in; cheeky innuendo is fine. Nothing sexually explicit.',
  nolimits:
    'No limits. These are close friends who want savage, crude, dark, embarrassing questions: drunk disasters, hookups, the stories they would never tell their parents. Swearing and explicit topics are fine. The only things never allowed are slurs and real threats.',
};

const YES_NO = /^(is|are|am|do|does|did|has|have|had|can|could|will|would|should|was|were|isn't|aren't|don't|doesn't|didn't)\b/i;

/** The question bank's first question per category, as the "kind of question" example. */
const categoryGuide = () =>
  SURVEY_CATEGORIES.map((c) => `- ${c} (${SURVEY_CATEGORY_LABELS[c]}): e.g. "${fillName(QUESTION_BANK[c][0]!.text, 'Alex')}"`).join('\n');

export interface WriteQuestionsInput {
  name: string;
  /** "a person in a red hoodie; Here for the snacks", or "" when unknown. */
  about: string;
  spice: SpiceLevel;
  language?: RoomLanguage;
  categories: SurveyCategory[];
}

export const writeQuestionsSchema = (categories: SurveyCategory[]) =>
  z
    .object({
      questions: z
        .array(
          z.object({
            category: z.enum(SURVEY_CATEGORIES),
            text: z.string().trim().min(12).max(160),
          }),
        )
        .length(categories.length),
    })
    .superRefine((v, ctx) => {
      v.questions.forEach((q, i) => {
        if (q.category !== categories[i]) {
          ctx.addIssue({ code: 'custom', path: ['questions', i, 'category'], message: `question ${i + 1} must be in category "${categories[i]}"` });
        }
        if (YES_NO.test(q.text)) {
          ctx.addIssue({ code: 'custom', path: ['questions', i, 'text'], message: `"${q.text}" is a yes/no question: ask for a story, habit or detail instead` });
        }
      });
      if (new Set(v.questions.map((q) => q.text.toLowerCase())).size !== v.questions.length) {
        ctx.addIssue({ code: 'custom', path: ['questions'], message: 'the questions must all be different' });
      }
    });
export type WriteQuestionsAnswer = { questions: { category: SurveyCategory; text: string }[] };

/** Fresh survey questions about one friend: one per given category, at the host's spice level. */
export function writeQuestionsTask(input: WriteQuestionsInput): AITask<WriteQuestionsAnswer> {
  const name = input.name.slice(0, 24) || 'your friend';
  return inRoomLanguage(fromPrompt(
    'write-questions',
    {
      name,
      about: input.about.slice(0, 200) || 'unknown (random fighter)',
      spice: SPICE_PROMPTS[input.spice],
      categories: input.categories.map((c, i) => `${i + 1}. ${c} (${SURVEY_CATEGORY_LABELS[c]})`).join('\n'),
      guide: categoryGuide(),
    },
    {
      schema: writeQuestionsSchema(input.categories).superRefine((v, ctx) => {
        if (input.language === 'ru' && v.questions.some((q) => !hasRussian(q.text))) {
          ctx.addIssue({ code: 'custom', path: ['questions'], message: 'Write every question in Russian.' });
        }
      }),
      // Offline/fake: the backup bank's questions.
      fake: () => ({ questions: bankQuestions(name, input.categories, input.spice, Math.random, undefined, input.language) }),
      // Fresh questions every game: never answer from the cache.
      cache: false,
      maxAttempts: 2,
      timeoutMs: 90_000,
    },
  ), input.language);
}

// ------------------------------------------------------------------------------ invent-answer (stage 7)

export interface InventAnswersInput {
  name: string;
  about: string;
  spice: SpiceLevel;
  language?: RoomLanguage;
  questions: { index: number; category: SurveyCategory; text: string }[];
}

export const inventAnswersSchema = (indexes: number[]) =>
  z
    .object({
      answers: z.array(z.object({ index: z.number().int(), answer: z.string().trim().min(8).max(220) })).length(indexes.length),
    })
    .superRefine((v, ctx) => {
      const got = v.answers.map((a) => a.index).sort((a, b) => a - b);
      const want = [...indexes].sort((a, b) => a - b);
      if (got.join() !== want.join()) {
        ctx.addIssue({ code: 'custom', path: ['answers'], message: `give exactly one answer for each index: ${want.join(', ')}` });
      }
    });
export type InventAnswers = { answers: { index: number; answer: string }[] };

/** "Make something up": invented answers for one friend's blank questions, in one call. */
export function inventAnswersTask(input: InventAnswersInput): AITask<InventAnswers> {
  const name = input.name.slice(0, 24) || 'your friend';
  return inRoomLanguage(fromPrompt(
    'invent-answer',
    {
      name,
      about: input.about.slice(0, 200) || 'unknown (random fighter)',
      spice: SPICE_PROMPTS[input.spice],
      questions: input.questions.map((q) => `- index ${q.index} (${SURVEY_CATEGORY_LABELS[q.category]}): ${q.text}`).join('\n'),
    },
    {
      schema: inventAnswersSchema(input.questions.map((q) => q.index)).superRefine((v, ctx) => {
        if (input.language === 'ru' && v.answers.some((a) => !hasRussian(a.answer))) {
          ctx.addIssue({ code: 'custom', path: ['answers'], message: 'Write every answer in Russian.' });
        }
      }),
      fake: () => ({ answers: input.questions.map((q) => ({ index: q.index, answer: madeUpAnswer(q.category, Math.random, undefined, input.language) })) }),
      cache: false,
      maxAttempts: 2,
      timeoutMs: 90_000,
    },
  ), input.language);
}
