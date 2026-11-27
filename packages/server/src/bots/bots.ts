/**
 * Stage 10: lobby bots ("I need more friends..."). Names, how they draft, and where their
 * fighter comes from when the saved library is empty (an AI-invented character, no photo).
 */
import { DRAFT_KEEP, type BotLevel, type FighterLook, type RoomLanguage } from '@fp/shared';
import type { DraftEntry } from '../abilities/library.ts';
import { kitLinks } from '../abilities/kit.ts';
import type { AIService } from '../ai/AIService.ts';
import { dressFighterTask, inventCharacterTask } from '../ai/tasks.ts';
import { compileDress, lookFromSheet, randomLook } from '../fighters/looks.ts';

export const BOT_NAMES = [
  'Clank', 'Unit 404', 'Beep Boop', 'Sir Bolts', 'Glitch', 'Tin Tim', 'Rusty', 'Servo Steve',
  'Byte Me', 'RoboRita', 'Captcha', 'Wi-Fight', 'Toaster', 'Dial-Up Dan', 'Spam Bot', 'Autocorrect',
];

/** A free bot name, or "Bot 7" if every name is taken. */
export function botName(taken: Set<string>, random: () => number): string {
  const free = BOT_NAMES.filter((n) => !taken.has(n.toLowerCase()));
  if (free.length) return free[Math.floor(random() * free.length)]!;
  for (let i = 1; ; i++) if (!taken.has(`bot ${i}`)) return `Bot ${i}`;
}

/**
 * The bot's 3 picks: Easy picks at random, Normal the 3 strongest, Hard the best synergy pair
 * plus the strongest of the rest.
 */
export function botPicks(level: BotLevel, entries: DraftEntry[], random: () => number): number[] {
  const idx = entries.map((_, i) => i);
  const byScore = [...idx].sort((a, b) => entries[b]!.score - entries[a]!.score);
  if (level === 'easy') {
    const pool = [...idx];
    const out: number[] = [];
    while (out.length < DRAFT_KEEP && pool.length) out.push(pool.splice(Math.floor(random() * pool.length), 1)[0]!);
    return out;
  }
  if (level === 'hard') {
    const pairs = kitLinks(entries.map((e) => e.ability)).synergy;
    let best: [number, number] | null = null;
    for (const { a, b } of pairs) {
      if (!best || entries[a]!.score + entries[b]!.score > entries[best[0]]!.score + entries[best[1]]!.score) best = [a, b];
    }
    if (best) {
      const third = byScore.find((i) => i !== best![0] && i !== best![1])!;
      return [best[0], best[1], third];
    }
  }
  return byScore.slice(0, DRAFT_KEEP);
}

/** Varied seeds for invented bots, so two bots in one game don't look alike. */
const CONCEPTS = [
  'a retired pirate', 'a disco robot', 'a sleepy wizard', 'a gym-obsessed grandma', 'a medieval knight on holiday',
  'a burnt-out office worker', 'a cowboy astronaut', 'a punk rock chef', 'a ninja who loves knitting', 'a lifeguard vampire',
  'a mad scientist', 'a rapper in a tracksuit', 'a farmer superhero', 'a pop star alien', 'a lumberjack ballerina',
  'a conspiracy-theory uncle', 'a goth tennis player', 'a dinosaur in a suit', 'a tired football coach', 'a ghost DJ',
];

export interface InventedFighter {
  look: FighterLook;
  /** "a retired pirate with a parrot; Arr you serious?" — like `about` for a photo. */
  about: string;
}

export type BotFighterFn = (name: string, seed: string, color: string, random: () => number, language?: RoomLanguage) => Promise<InventedFighter>;

/**
 * Invents a character (no photo) and dresses it like a photo fighter. Falls back to the sheet
 * mapping, then to a random fighter, so it always ends in a fighter.
 */
export function createBotFighterMaker(ai: AIService, log: (m: string) => void = () => {}): BotFighterFn {
  return async (name, seed, color, random, language) => {
    const concept = CONCEPTS[Math.floor(random() * CONCEPTS.length)]!;
    let sheet;
    try {
      sheet = (await ai.run(inventCharacterTask(name, concept, { language }))).value;
    } catch (e) {
      log(`invent-character failed for ${name}: ${(e as Error).message}`);
      return { look: randomLook(seed, color), about: '' };
    }
    const about = [sheet.subject, sheet.vibe].filter(Boolean).join('; ');
    try {
      return { look: compileDress((await ai.run(dressFighterTask(sheet, { language }))).value), about };
    } catch (e) {
      log(`dress-fighter failed for bot ${name}, using the sheet: ${(e as Error).message}`);
      return { look: lookFromSheet(sheet), about };
    }
  };
}
