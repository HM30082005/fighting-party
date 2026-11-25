/**
 * The AI tasks the game can run so far. Stage 5 has the health checks and the photo character
 * sheet; later stages add dress-fighter, write-questions, make-abilities and the art prompts the
 * same way: a locked prompt file + a Zod schema + a made-up answer + (where it helps) a fallback.
 */
import { z } from 'zod';
import { loadPrompt, renderPrompt } from './prompts.ts';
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

/** Photo → character sheet (stage 6 turns it into a sprite). */
export function describePhotoTask(photo: AIImage, playerName: string, opts: { cache?: boolean } = {}): AITask<CharacterSheet> {
  return fromPrompt('describe-photo', { playerName: playerName.slice(0, 24) || 'Player' }, {
    schema: characterSheetSchema,
    images: [photo],
    fake: () => FAKE_SHEET,
    cache: opts.cache,
  });
}

// ------------------------------------------------------------------------------ helpers

export function randomShape(random = Math.random): { shape: TestShape; color: TestColor } {
  const colors = Object.keys(TEST_COLORS) as TestColor[];
  return { shape: TEST_SHAPES[Math.floor(random() * TEST_SHAPES.length)]!, color: colors[Math.floor(random() * colors.length)]! };
}

export { figureImage };
