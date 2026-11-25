/**
 * Placeholder content for stage 1. Later stages replace these with AI output
 * (survey questions from write-questions, cards from make-abilities).
 */
import type { StubCard } from '@fp/shared';

export const STUB_SURVEY_QUESTIONS = [
  "What's the most embarrassing thing they've done in front of the group?",
  'What do they always do?',
  'What would their weapon be?',
  "What's their catchphrase?",
  'What would they do if they won the lottery tomorrow?',
  "What's the worst advice they've ever given?",
];

export const SURVEY_QUESTIONS_PER_PLAYER = 3;

const STUB_ABILITIES: Omit<StubCard, 'id'>[] = [
  { name: 'Placeholder Punch', type: 'Melee?', cooldown: 4, hint: 'Hits hard, probably' },
  { name: 'Mystery Beam', type: 'Projectile?', cooldown: 8, hint: 'Something flies' },
  { name: 'Suspicious Shield', type: 'Defence?', cooldown: 12, hint: 'Might protect you' },
  { name: 'Weird Dash', type: 'Movement?', cooldown: 6, hint: 'Goes somewhere fast' },
  { name: 'Unknown Ultimate', type: 'Ultimate?', cooldown: 20, hint: 'Once per fight' },
  { name: 'Odd Trap', type: 'Zone?', cooldown: 10, hint: 'Leave it on the floor' },
  { name: 'Funny Heal', type: 'Support?', cooldown: 15, hint: 'Feel a bit better' },
];

export function pickN<T>(items: readonly T[], n: number, random: () => number): T[] {
  const copy = [...items];
  shuffleInPlace(copy, random);
  return copy.slice(0, n);
}

export function shuffleInPlace<T>(items: T[], random: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j]!, items[i]!];
  }
  return items;
}

export function stubCards(count: number, random: () => number): StubCard[] {
  return pickN(STUB_ABILITIES, count, random).map((c, id) => ({ ...c, id }));
}
