import { RUSSIAN_ANSWERS, RUSSIAN_QUESTIONS } from './questionBank.ru.ts';
/**
 * The hand-written backup for round 2: 60 questions (5 per category) and made-up answers.
 *
 * Used whenever the AI can't write questions in time (switched off, logged out, too slow) and for
 * "Make something up" answers the AI can't invent. Locked like the prompts: change it on purpose,
 * the tests check every category still has 5 questions and none is a yes/no question.
 *
 * {name} is replaced with the friend's name. `min` is the lowest spice level a question is used at.
 */
import {
  SPICE_LEVELS,
  SURVEY_CATEGORIES,
  SURVEY_QUESTIONS_PER_PLAYER,
  type RoomLanguage,
  type SpiceLevel,
  type SurveyCategory,
} from '@fp/shared';

export interface BankQuestion {
  text: string;
  min: SpiceLevel;
}

export interface SurveyQuestion {
  category: SurveyCategory;
  text: string;
}

const q = (text: string, min: SpiceLevel = 'family'): BankQuestion => ({ text, min });

export const QUESTION_BANK: Record<SurveyCategory, BankQuestion[]> = {
  nightOut: [
    q("What's the night out with {name} that everyone still brings up, and what did they do?"),
    q('Where did {name} end up at the end of their most legendary night, and how?'),
    q('What did {name} do on a night out that got the whole group in trouble?', 'pub'),
    q("Describe {name}'s signature move when the music gets loud."),
    q("What's the most unhinged thing {name} has done to impress someone on a night out?", 'nolimits'),
  ],
  drunk: [
    q('What does {name} always do after a few drinks?', 'pub'),
    q("Describe {name}'s worst drunk decision.", 'pub'),
    q('Who does {name} text or call when they have had too much, and what do they say?', 'pub'),
    q('What drunk food mission has {name} dragged everyone on?', 'pub'),
    q('What is the most chaotic thing {name} has done blackout drunk, as far as anyone knows?', 'nolimits'),
  ],
  habit: [
    q('What does {name} do so often the group could set a clock by it?'),
    q("What's the one thing {name} always does when they walk into a room?"),
    q('What does {name} always do right before a plan falls apart?'),
    q('What weird routine does {name} swear by?'),
    q('What does {name} do every single time someone takes a photo?'),
  ],
  catchphrase: [
    q('What does {name} always say, and when do they say it?'),
    q('What phrase would {name} have engraved on their tombstone?'),
    q('What does {name} say right before doing something stupid?'),
    q('What does {name} shout when they win at anything?'),
    q('What word or phrase has {name} completely worn out this year?'),
  ],
  worstDecision: [
    q("What's the dumbest thing {name} has done that actually happened?"),
    q('What did {name} buy that they never should have?'),
    q('What plan of {name}\'s sounded great for about five seconds?'),
    q('What risk did {name} take that went spectacularly wrong?'),
    q("What's the worst decision {name} has made about someone they fancied?", 'pub'),
  ],
  embarrassing: [
    q('When did {name} embarrass themselves in front of everyone?'),
    q('What moment would {name} pay money to delete from everyone\'s memory?'),
    q('What did {name} say to the wrong person at the worst possible time?'),
    q('How did {name} fall over, fail or flop in the most public way?'),
    q("What's the most embarrassing thing {name} has been caught doing?", 'pub'),
  ],
  talent: [
    q('What is {name} weirdly good at?'),
    q('What is {name} weirdly obsessed with right now?'),
    q('What could {name} talk about for three hours without being asked?'),
    q('What useless skill has {name} spent way too long perfecting?'),
    q('What is {name} secretly a total nerd about?'),
  ],
  food: [
    q("What's {name}'s most cursed food order or eating habit?"),
    q('What does {name} always order, no matter where you go?'),
    q('What food crime has {name} committed in front of witnesses?'),
    q('How does {name} act when they are hungry?'),
    q('What is {name} most likely to steal off your plate, and how?'),
  ],
  groupChat: [
    q('What kind of messages does {name} send at 3 AM?'),
    q('How does {name} reply when you ask them a simple question?'),
    q("What's {name}'s signature move in the group chat?"),
    q('What is {name} most likely to leave you on read for?'),
    q("What's the most chaotic message {name} has sent to the group?", 'pub'),
  ],
  survival: [
    q('How would {name} die first in a horror movie?'),
    q('What would {name} grab first if the building was on fire?'),
    q('How long would {name} last alone in the wild, and what would finish them off?'),
    q('What would {name} do first in a zombie apocalypse?'),
    q('How would {name} get the whole group killed on a camping trip?'),
  ],
  nemesis: [
    q('Who or what is {name}\'s eternal enemy?'),
    q('What everyday object has personally betrayed {name}?'),
    q('Who has {name} been in a petty feud with for way too long, and why?'),
    q('What makes {name} angrier than it should?'),
    q('What game or sport turns {name} into a different person?'),
  ],
  secretPower: [
    q('What useless skill would save {name} in a crisis?'),
    q('What is {name}\'s secret superpower that nobody asked for?'),
    q('What would {name}\'s superhero name be, and what is their power?'),
    q('What can {name} do that nobody else in the group can?'),
    q('What would {name} use as a weapon in a fight, and why?'),
  ],
};

const SPICE_RANK: Record<SpiceLevel, number> = Object.fromEntries(SPICE_LEVELS.map((s, i) => [s, i])) as Record<SpiceLevel, number>;
export const spiceAllows = (spice: SpiceLevel, min: SpiceLevel) => SPICE_RANK[spice] >= SPICE_RANK[min];

/** Categories usable at a spice level (no drunk stories at family level). */
export function categoriesFor(spice: SpiceLevel): SurveyCategory[] {
  return SURVEY_CATEGORIES.filter((c) => QUESTION_BANK[c].some((x) => spiceAllows(spice, x.min)));
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** A random set of different categories for one friend's questions (every set covers 4 kinds of story). */
export function pickCategories(spice: SpiceLevel, random: () => number, count = SURVEY_QUESTIONS_PER_PLAYER): SurveyCategory[] {
  return shuffled(categoriesFor(spice), random).slice(0, count);
}

export const fillName = (text: string, name: string) => text.replaceAll('{name}', name);

/**
 * Backup questions about one friend, one per category. `used` (bank texts already given out this
 * game) keeps two friends from getting the very same question where possible.
 */
export function bankQuestions(
  name: string,
  categories: SurveyCategory[],
  spice: SpiceLevel,
  random: () => number,
  used: Set<string> = new Set(),
  language: RoomLanguage = 'en',
): SurveyQuestion[] {
  return categories.map((category) => {
    const bank = language === 'ru'
      ? QUESTION_BANK[category].map((entry, i) => ({ ...entry, text: RUSSIAN_QUESTIONS[category][i]! }))
      : QUESTION_BANK[category];
    const allowed = bank.filter((x) => spiceAllows(spice, x.min));
    const options = allowed.length ? allowed : bank;
    const fresh = options.filter((x) => !used.has(x.text));
    const pick = shuffled(fresh.length ? fresh : options, random)[0]!;
    used.add(pick.text);
    return { category, text: fillName(pick.text, name) };
  });
}

/** Backup "Make something up" answers, when the AI can't invent one. */
export const MADE_UP_ANSWERS: Record<SurveyCategory, string[]> = {
  nightOut: [
    'Ended up on stage with the band, then got carried out by security.',
    'Lost a shoe, found a different shoe, wore it home with pride.',
    'Started the night at a wine bar and finished it teaching a stranger\'s nan to breakdance.',
    'Got into a taxi, gave their own name as the address, and fell asleep.',
  ],
  drunk: [
    'Tells everyone they love them, then tries to start a podcast.',
    'Orders a round for strangers and makes us pay for it.',
    'Becomes a world-class DJ who only plays the same song five times.',
    'Tries to fight a hedge. The hedge wins every time.',
  ],
  habit: [
    'Says "five minutes" and turns up an hour later with a coffee.',
    'Checks the fridge every time they walk past, even in other people\'s houses.',
    'Clicks their pen at the exact speed that ends friendships.',
    'Narrates everything they are doing out loud, like a nature documentary.',
  ],
  catchphrase: [
    '"Trust me", right before every bad idea.',
    '"It is what it is", about absolutely everything.',
    '"I\'m literally two minutes away", from their bed.',
    '"Lads, hear me out", and nobody should ever hear them out.',
  ],
  worstDecision: [
    'Once tried to microwave a whole watermelon.',
    'Bought a boat. Has never been on the boat.',
    'Cut their own fringe at 2 AM with kitchen scissors.',
    'Booked a holiday to the wrong country and went anyway.',
  ],
  embarrassing: [
    'Waved back at someone who was waving at the person behind them, then kept waving.',
    'Fell asleep at their own birthday party.',
    'Said "you too" to a waiter who said "enjoy your meal". Then did it again.',
    'Walked confidently into a glass door in front of the whole restaurant.',
  ],
  talent: [
    'Can name every pigeon in the town centre.',
    'Knows the full lyrics to every advert jingle since 2004.',
    'Can parallel park anything, but cannot cook toast.',
    'Has a spreadsheet ranking every crisp flavour ever made.',
  ],
  food: [
    'Puts ketchup on pasta and calls it Italian.',
    'Eats pizza crust first like a psychopath.',
    'Orders the spiciest thing on the menu, then cries into a pint of milk.',
    'Dips chips in their milkshake and makes eye contact while doing it.',
  ],
  groupChat: [
    'Sends 14 voice notes in a row, each one starting with "ok so".',
    'Replies "lol" to bad news.',
    'Leaves everyone on read for three days, then sends one meme.',
    'Sends a blurry photo of the moon every single full moon.',
  ],
  survival: [
    'Goes to check on the weird noise alone. Twice.',
    'Would trade all the food for one phone charger.',
    'Trips over nothing while running away. Every time.',
    'Tries to befriend the monster because it "seems misunderstood".',
  ],
  nemesis: [
    'Self-checkout machines. Every single one of them.',
    'The neighbour\'s cat, who knows exactly what it did.',
    'Seagulls, after The Chip Incident.',
    'Whoever invented the fitted sheet.',
  ],
  secretPower: [
    'Can fall asleep anywhere, standing up, in under ten seconds.',
    'Always knows where the free snacks are.',
    'Can open any jar, no matter how cursed.',
    'Can smell a pizza delivery from three streets away.',
  ],
};

/** A backup made-up answer. `used` (shared for the game) avoids giving the same line twice where possible. */
export function madeUpAnswer(category: SurveyCategory, random: () => number, used: Set<string> = new Set(), language: RoomLanguage = 'en'): string {
  const list = (language === 'ru' ? RUSSIAN_ANSWERS : MADE_UP_ANSWERS)[category];
  const fresh = list.filter((x) => !used.has(x));
  const pick = shuffled(fresh.length ? fresh : list, random)[0]!;
  used.add(pick);
  return pick;
}
