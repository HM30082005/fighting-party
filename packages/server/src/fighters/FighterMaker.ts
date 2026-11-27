/**
 * Stage 6: photo → fighter.
 *
 *   photo ──describe-photo──▶ character sheet ──dress-fighter──▶ parts + drawings ──compile──▶ FighterLook
 *
 * Both steps go through AIService (Claude Code on the host by default; LLMs only, the model never
 * makes an image). Every failure still ends in a fighter:
 *  - the photo has no person/figure in it → the player is asked for another photo;
 *  - dress-fighter fails → the sheet is mapped onto the parts library by keywords;
 *  - the whole AI is down → a random fighter in the player's colour.
 * Photos are never written to disk; only the AI cache keeps the answers.
 */
import type { FighterLook, RoomLanguage } from '@fp/shared';
import type { AIService } from '../ai/AIService.ts';
import { describePhotoTask, dressFighterTask } from '../ai/tasks.ts';
import type { AIImage, ImageMediaType } from '../ai/types.ts';
import { compileDress, lookFromSheet, randomLook } from './looks.ts';

export type MakeResult =
  | { ok: true; look: FighterLook; subject: string; vibe: string; source: 'ai' | 'sheet' | 'random' }
  | { ok: false; reason: string };

export interface MakeInput {
  photo: AIImage;
  playerName: string;
  language?: RoomLanguage;
  /** For the random fighter if the AI is down. */
  seed: string;
  color: string;
}

export type FighterMakerFn = (input: MakeInput, progress: (message: string) => void) => Promise<MakeResult>;

/** "data:image/jpeg;base64,...." → an AIImage. */
export function photoFromDataUrl(url: string): AIImage {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(url);
  if (!m) throw new Error('not a data URL');
  return { mediaType: m[1] as ImageMediaType, data: m[2]! };
}

export function createFighterMaker(ai: AIService, log: (m: string) => void = () => {}): FighterMakerFn {
  return async ({ photo, playerName, seed, color, language }, progress) => {
    progress('Looking at your photo…');
    let sheet;
    try {
      sheet = (await ai.run(describePhotoTask(photo, playerName, { language }))).value;
    } catch (e) {
      log(`describe-photo failed for ${playerName}: ${(e as Error).message}`);
      return { ok: true, look: randomLook(seed, color), subject: '', vibe: 'The AI was busy, so you got a mystery fighter.', source: 'random' };
    }
    if (!sheet.usable) return { ok: false, reason: sheet.reason || "I couldn't find anyone with arms and legs in that photo." };
    progress(language === 'ru' ? 'Подбираем экипировку…' : `Dressing ${sheet.subject.slice(0, 50)}…`);
    try {
      const dressed = await ai.run(dressFighterTask(sheet, { language }));
      return { ok: true, look: compileDress(dressed.value), subject: sheet.subject, vibe: sheet.vibe, source: 'ai' };
    } catch (e) {
      log(`dress-fighter failed for ${playerName}, using the sheet: ${(e as Error).message}`);
      return { ok: true, look: lookFromSheet(sheet), subject: sheet.subject, vibe: sheet.vibe, source: 'sheet' };
    }
  };
}
