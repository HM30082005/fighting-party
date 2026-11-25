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
  TOPS,
  drawCommandSchema,
  gridPixels,
  runDrawCommands,
} from '@fp/shared';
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
export function dressFighterTask(sheet: CharacterSheet, opts: { cache?: boolean } = {}): AITask<DressAnswer> {
  const { usable: _u, reason: _r, ...rest } = sheet;
  return fromPrompt('dress-fighter', { palette: paletteTable(), sheet: JSON.stringify(rest, null, 2) }, {
    schema: dressAnswerSchema,
    fake: () => FAKE_DRESS,
    cache: opts.cache,
  });
}
