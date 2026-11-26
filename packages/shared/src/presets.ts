/**
 * Stage 10: saved fighters. A fighter is saved to the host's library after a game, and can be
 * exported as a file and loaded again (by anyone, on any host). The file is plain JSON.
 */
import { z } from 'zod';
import { fighterLookSchema } from './look.ts';
import type { Ability } from './abilities.ts';

// Same as DRAFT_OFFERED / DRAFT_KEEP in index.ts (not imported, to avoid an import cycle).
const OFFERED = 5;
const KEEP = 3;

export const PRESET_FORMAT = 'party-fighter';
export const PRESET_VERSION = 1;

/** Art grids are rows of palette characters; keep them small and bounded. */
const grid = z.array(z.string().max(64)).max(64).nullable();

export const presetFileSchema = z.object({
  format: z.literal(PRESET_FORMAT),
  version: z.literal(PRESET_VERSION),
  name: z.string().trim().min(1).max(32),
  look: fighterLookSchema,
  /** What the AI saw in the photo, for the AI's later prompts. */
  about: z.string().max(300),
  /** The fighter's 5 abilities with their art. `ability` is checked by the server's ability parser. */
  abilities: z
    .array(z.object({ ability: z.record(z.string(), z.unknown()), icon: grid, thing: grid, impact: grid }))
    .length(OFFERED),
  /** The 3 picked last time (pre-selected in the draft). */
  picks: z.array(z.number().int().min(0).max(OFFERED - 1)).length(KEEP),
  savedAt: z.number(),
});

export interface PresetFile extends Omit<z.infer<typeof presetFileSchema>, 'abilities'> {
  abilities: { ability: Ability; icon: string[] | null; thing: string[] | null; impact: string[] | null }[];
}
