import { describeRussianAbility, localizeLibraryAbility } from './localization.ts';
/**
 * Hand-made abilities built from the catalogue. Until stage 9 writes abilities from the survey
 * stories, the blind draft deals kits from this list (balanced to rolled roles), and the fuzz
 * test and stage 9 fallback can use them too. Most lean on buffs, debuffs and control: Michael
 * wants those in every game.
 */
import { DRAFT_OFFERED, ROLE_BANDS, type Ability, type AbilityInput, type AbilityRole, type StubCard, type RoomLanguage } from '@fp/shared';
import { describeAbility } from './describe.ts';
import { checkKit, kitLinks } from './kit.ts';
import { mustParse } from './parse.ts';
import { balanceToRole, powerScore, rollKitRoles } from './power.ts';

const RAW: AbilityInput[] = [
  { name: 'Spilled Drink', hint: { type: 'projectile', vague: 'Oops, all over you' }, target: 'projectile', cooldown: 7, color: '#3fa7ff',
    effects: [{ kind: 'projectile', damage: 6, speed: 7, path: 'arc', size: 22 }, { kind: 'applyStatus', status: 'Soaked', duration: 5 }, { kind: 'slow', pct: 20, duration: 3 }] },
  { name: 'Karaoke Mic', hint: { type: 'projectile', vague: 'Loud. Very loud.' }, target: 'projectile', cooldown: 9, color: '#ff6fb5',
    effects: [{ kind: 'beam', dps: 9, duration: 1.2 }, { kind: 'stun', duration: 0.8, if: { kind: 'foeHas', status: 'Soaked' } }, { kind: 'applyStatus', status: 'Shocked', duration: 3 }] },
  { name: 'Cold Shower', hint: { type: 'support', vague: 'Wakes everyone up' }, target: 'self', cooldown: 12, color: '#9ad8ff',
    effects: [{ kind: 'cleanse', who: 'both' }, { kind: 'heal', amount: 10 }, { kind: 'applyStatus', status: 'Soaked', duration: 3, on: 'self' }] },
  { name: 'Rage Quit', hint: { type: 'support', vague: 'Controller goes flying' }, target: 'self', cooldown: 14, color: '#e74c3c',
    effects: [{ kind: 'applyStatus', status: 'Enraged', duration: 6, on: 'self' }, { kind: 'damageUp', pct: 25, duration: 6 }, { kind: 'push', strength: 200 }] },
  { name: 'Second Wind', hint: { type: 'support', vague: 'Not dead yet' }, activation: 'passive', trigger: { on: 'belowHp', value: 35 }, target: 'self', cooldown: 20, color: '#2ecc71',
    effects: [{ kind: 'heal', amount: 18 }, { kind: 'regen', hps: 2, duration: 5 }] },
  { name: 'Late Again', story: 'Shows up 40 minutes late to everything', hint: { type: 'movement', vague: 'Gets you somewhere... eventually' }, target: 'opponent', cooldown: 8, color: '#f1c40f',
    effects: [{ kind: 'teleport', to: 'behindOpponent', delay: 1.2 }, { kind: 'strike', damage: 12, reach: 140, delay: 1.3 }, { kind: 'vulnerable', pct: 25, duration: 3 }] },
  { name: 'Group Chat Spam', hint: { type: 'chaos', vague: 'Ping ping ping ping' }, target: 'phone', cooldown: 11, color: '#1abc9c',
    effects: [{ kind: 'phone', trick: 'shuffle', duration: 3 }, { kind: 'silence', duration: 2 }] },
  { name: 'Hangover', hint: { type: 'curse', vague: 'The morning after' }, target: 'areaOpponent', cooldown: 10, color: '#9b59b6',
    effects: [{ kind: 'drunk', duration: 4 }, { kind: 'weaken', pct: 25, duration: 4 }, { kind: 'heavy', duration: 3 }] },
  { name: 'Wrong Way', hint: { type: 'curse', vague: 'Left is right?' }, target: 'projectile', cooldown: 9, color: '#e67e22',
    effects: [{ kind: 'confuse', duration: 3 }, { kind: 'phone', trick: 'flipDpad', duration: 3 }] },
  { name: 'Power Nap', hint: { type: 'curse', vague: 'Just five more minutes' }, target: 'projectile', cooldown: 13, color: '#c9b8ff',
    effects: [{ kind: 'projectile', damage: 4, speed: 4, path: 'homing', size: 20 }, { kind: 'sleep', duration: 2 }] },
  { name: 'Hands Off', hint: { type: 'melee', vague: 'Grabby' }, target: 'opponent', cooldown: 8, color: '#ff9a3c',
    effects: [{ kind: 'grab', damage: 10, throw: 280 }, { kind: 'disarm', duration: 2.5 }] },
  { name: 'Mic Drop', hint: { type: 'melee', vague: 'And that is that' }, target: 'opponent', cooldown: 12, color: '#ffd23f',
    effects: [{ kind: 'groundPound', damage: 12, radius: 170 }, { kind: 'stun', duration: 0.8 }] },
  { name: 'Brain Freeze', hint: { type: 'curse', vague: 'Too much slushie' }, target: 'projectile', cooldown: 11, color: '#7fd6ff',
    effects: [{ kind: 'projectile', damage: 8, speed: 9, path: 'straight', size: 22 }, { kind: 'freeze', duration: 1.2 }] },
  { name: 'Ice Breaker', hint: { type: 'melee', vague: 'Hits harder on the cold' }, target: 'opponent', cooldown: 7, color: '#bfe9ff',
    effects: [{ kind: 'strike', damage: 11, reach: 150 }, { kind: 'execute', damage: 6, bonus: 100, if: { kind: 'foeHas', status: 'Frozen' } }] },
  { name: 'Stink Bomb', hint: { type: 'zone', vague: 'Clears the room' }, target: 'opponent', cooldown: 10, color: '#8bc34a',
    effects: [{ kind: 'bomb', damage: 10, fuse: 1.2, radius: 170, at: 'opponent' }, { kind: 'stinky', dps: 2, duration: 5 }] },
  { name: 'Lighter Trick', hint: { type: 'projectile', vague: 'Do not try this at home' }, target: 'projectile', cooldown: 8, color: '#ff5722',
    effects: [{ kind: 'projectile', damage: 7, speed: 8, path: 'bounce', size: 18 }, { kind: 'dot', dps: 2, duration: 4, status: 'Burning' }] },
  { name: 'Hype Man', hint: { type: 'support', vague: 'Lets gooo' }, target: 'self', cooldown: 12, color: '#ffeb3b',
    effects: [{ kind: 'hyped', pct: 25, duration: 6 }, { kind: 'attackSpeed', pct: 25, duration: 6 }] },
  { name: 'Bouncer', hint: { type: 'defence', vague: 'Not on the list' }, target: 'self', cooldown: 10, color: '#607d8b',
    effects: [{ kind: 'counter', window: 0.7, damage: 14 }, { kind: 'push', strength: 260 }] },
  { name: 'Bubble Wrap', hint: { type: 'defence', vague: 'Pop pop pop' }, target: 'self', cooldown: 11, color: '#b3e5fc',
    effects: [{ kind: 'shield', amount: 22, duration: 6 }, { kind: 'knockbackImmune', duration: 6 }] },
  { name: 'Mirror Selfie', hint: { type: 'defence', vague: 'Looking good' }, target: 'self', cooldown: 9, color: '#e1bee7',
    effects: [{ kind: 'reflect', duration: 2 }, { kind: 'dodge', chance: 25, duration: 4 }] },
  { name: 'Drama Queen', hint: { type: 'curse', vague: 'Everyone look at me' }, target: 'areaSelf', cooldown: 10, color: '#d81b60',
    effects: [{ kind: 'taunt', duration: 2 }, { kind: 'thorns', pct: 30, duration: 4 }, { kind: 'mark', bonus: 8, duration: 5 }] },
  { name: 'Ghosted', hint: { type: 'movement', vague: 'Left on read' }, target: 'self', cooldown: 10, color: '#cfd8dc',
    effects: [{ kind: 'stealth', duration: 2.5 }, { kind: 'intangible', duration: 0.6 }, { kind: 'dash', distance: -200 }] },
  { name: 'Last Orders', hint: { type: 'ultimate', vague: 'Everybody out' }, activation: 'ultimate', target: 'opponent', cooldown: 20, color: '#ff1744',
    effects: [{ kind: 'burst', damage: 22, radius: 260, at: 'self' }, { kind: 'knockUp', height: 220, damage: 6 }, { kind: 'silence', duration: 3 }] },
  { name: 'Sore Loser', hint: { type: 'ultimate', vague: 'Not over until it is over' }, activation: 'ultimate', target: 'self', cooldown: 20, color: '#00e676',
    effects: [{ kind: 'revive', hp: 20 }, { kind: 'rage', pct: 40, duration: 8 }] },
  { name: 'Mystery Shot', hint: { type: 'chaos', vague: 'What is in this?' }, target: 'projectile', cooldown: 9, color: '#ab47bc',
    effects: [{ kind: 'roulette', options: [
      { kind: 'projectile', damage: 14, speed: 8, path: 'straight', size: 24 },
      { kind: 'projectile', damage: 5, speed: 5, path: 'homing', size: 18 },
      { kind: 'projectile', damage: 9, speed: 7, path: 'boomerang', size: 20 },
    ] }, { kind: 'drunk', duration: 3 }] },
  { name: 'Double or Nothing', hint: { type: 'chaos', vague: 'Feeling lucky?' }, target: 'opponent', cooldown: 10, color: '#ffc107',
    effects: [{ kind: 'gamble', options: [{ kind: 'stun', duration: 1.5 }] }, { kind: 'nextHitDouble', duration: 5 }] },
  { name: 'Charged Rant', hint: { type: 'projectile', vague: 'Builds up' }, activation: 'charge', target: 'projectile', cooldown: 10, color: '#ff7043',
    effects: [{ kind: 'projectile', damage: 14, speed: 9, path: 'straight', size: 28 }, { kind: 'push', strength: 160 }, { kind: 'weaken', pct: 20, duration: 3 }] },
  { name: 'Vibe Check', hint: { type: 'zone', vague: 'Bad vibes only' }, target: 'opponent', cooldown: 12, color: '#7e57c2',
    effects: [{ kind: 'cloud', dps: 1, duration: 5, status: 'Slowed' }, { kind: 'cooldownUp', pct: 30, duration: 5 }] },
  { name: 'Spilled Ice', hint: { type: 'zone', vague: 'Watch your step' }, target: 'opponent', cooldown: 11, color: '#80deea',
    effects: [{ kind: 'hazard', dps: 1, width: 220, duration: 5, status: 'Soaked', at: 'opponent' }, { kind: 'slippery', duration: 4 }] },
  { name: 'Trust Fall', hint: { type: 'zone', vague: 'Someone will catch you' }, target: 'self', cooldown: 13, color: '#66bb6a',
    effects: [{ kind: 'healZone', hps: 3, width: 200, duration: 5 }, { kind: 'trapZone', width: 160, duration: 6, root: 1, at: 'self' }] },
  { name: 'Wingman', hint: { type: 'zone', vague: 'Brought backup' }, target: 'self', cooldown: 14, color: '#29b6f6',
    effects: [{ kind: 'minion', hp: 14, damage: 4, duration: 8 }, { kind: 'moveSpeed', pct: 20, duration: 4 }] },
  { name: 'Takeaway Rain', hint: { type: 'projectile', vague: 'Order up' }, target: 'opponent', cooldown: 12, color: '#ffab40',
    effects: [{ kind: 'rain', damage: 3, count: 8, duration: 3 }, { kind: 'root', duration: 1 }] },
  { name: 'Lights Out', hint: { type: 'chaos', vague: 'Who turned off the lights?' }, target: 'arena', cooldown: 15, color: '#455a64',
    effects: [{ kind: 'arena', mode: 'lightsOut', duration: 4 }, { kind: 'stealth', duration: 2 }, { kind: 'fear', duration: 1.5 }] },
  { name: 'Moon Walk', hint: { type: 'movement', vague: 'Smooth' }, target: 'arena', cooldown: 12, color: '#b0bec5',
    effects: [{ kind: 'arena', mode: 'lowGravity', duration: 5 }, { kind: 'airJump', count: 1, duration: 6 }, { kind: 'jumpUp', pct: 30, duration: 6 }] },
  { name: 'Hot Take', hint: { type: 'projectile', vague: 'Spicy opinion' }, activation: 'channel', target: 'projectile', cooldown: 11, color: '#ff3d00',
    effects: [{ kind: 'projectile', damage: 4, speed: 10, path: 'straight', size: 14 }, { kind: 'applyStatus', status: 'Burning', duration: 2 }] },
  { name: 'Gym Bro', hint: { type: 'support', vague: 'Never skips leg day' }, activation: 'toggle', target: 'self', cooldown: 10, color: '#8d6e63',
    effects: [{ kind: 'grow', pct: 20, duration: 1.5 }, { kind: 'armor', duration: 1.5 }] },
  { name: 'Petty Revenge', hint: { type: 'defence', vague: 'Remembers everything' }, activation: 'passive', trigger: { on: 'onHit' }, target: 'opponent', cooldown: 6, color: '#c62828',
    effects: [{ kind: 'mark', bonus: 6, duration: 4 }, { kind: 'damageUp', pct: 15, duration: 3 }] },
  { name: 'Copy Homework', hint: { type: 'chaos', vague: 'Borrowed idea' }, target: 'opponent', cooldown: 12, color: '#90a4ae',
    effects: [{ kind: 'copycat' }, { kind: 'crit', chance: 25, duration: 4 }] },
  { name: 'Giant Mode', hint: { type: 'support', vague: 'Feeling big' }, target: 'self', cooldown: 16, color: '#795548',
    effects: [{ kind: 'transform', form: 'giant', duration: 5 }, { kind: 'lifesteal', pct: 20, duration: 5 }], cost: { hp: 5 } },
  { name: 'Freeze Frame', hint: { type: 'curse', vague: 'Hold that pose' }, target: 'areaOpponent', cooldown: 14, color: '#e0f7fa',
    effects: [{ kind: 'timeStop', duration: 0.8 }, { kind: 'gravityFlip', duration: 1.2, delay: 0.8 }] },
  { name: 'Wall of Text', hint: { type: 'defence', vague: 'TL;DR' }, target: 'self', cooldown: 10, color: '#9e9e9e',
    effects: [{ kind: 'wall', duration: 3 }, { kind: 'turret', damage: 3, rate: 1.2, duration: 4 }] },
  { name: 'Fake Notification', hint: { type: 'chaos', vague: 'Check your phone' }, target: 'phone', cooldown: 8, color: '#26c6da',
    effects: [{ kind: 'phone', trick: 'fakeMessage', duration: 2.5, text: 'Your mum is calling' }, { kind: 'phone', trick: 'hideButton', duration: 3 }, { kind: 'slow', pct: 20, duration: 2 }] },
];

/** The library, parsed (throws at startup if a hand-written entry is broken). */
export const LIBRARY: Ability[] = RAW.map(mustParse);

export interface DraftEntry {
  card: StubCard;
  ability: Ability;
  role: AbilityRole;
  score: number;
}

export function cardFor(a: Ability, id: number, language: RoomLanguage = 'en'): StubCard {
  const type = a.hint.type[0]!.toUpperCase() + a.hint.type.slice(1) + '?';
  return { id, name: a.name, type, cooldown: a.cooldown, hint: a.hint.vague, description: language === 'ru' ? describeRussianAbility(a) : describeAbility(a), activation: a.activation };
}

/**
 * Deals a kit of 5 from the library: roll the roles, find 5 abilities that make a legal kit
 * (synergy and anti-synergy pair), then balance each one into its rolled band.
 */
export function libraryKit(random: () => number, count = DRAFT_OFFERED, language: RoomLanguage = 'en'): DraftEntry[] {
  const roles = rollKitRoles(random, count);
  const { synergy, antiSynergy } = libraryPairs();
  const ultimates = (k: Ability[]) => k.filter((a) => a.activation === 'ultimate').length;
  let pick: Ability[] = [];
  for (let attempt = 0; attempt < 40; attempt++) {
    // Start from one synergy pair and one anti-synergy pair, then fill up at random.
    const chosen = new Set<number>();
    if (count >= 4) {
      for (const pairs of [synergy, antiSynergy]) {
        const [i, j] = pairs[Math.floor(random() * pairs.length)]!;
        chosen.add(i).add(j);
      }
    }
    const rest = LIBRARY.map((_, i) => i).filter((i) => !chosen.has(i));
    while (chosen.size < count && rest.length) chosen.add(rest.splice(Math.floor(random() * rest.length), 1)[0]!);
    pick = [...chosen].slice(0, count).map((i) => LIBRARY[i]!);
    // Shuffle so the pairs don't always sit in the first cards.
    for (let i = pick.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [pick[i], pick[j]] = [pick[j]!, pick[i]!];
    }
    if (ultimates(pick) <= 1 && (count !== 5 || checkKit(pick).ok)) break;
  }
  return pick.map((a, i) => {
    const role = roles[i]!;
    const bal = balanceToRole(language === 'ru' ? localizeLibraryAbility(a) : a, role);
    return { card: cardFor(bal.ability, i, language), ability: bal.ability, role, score: bal.score };
  });
}

let pairCache: { synergy: [number, number][]; antiSynergy: [number, number][] } | null = null;

/** Every pair of library abilities that works together (or against each other). */
export function libraryPairs() {
  if (pairCache) return pairCache;
  const synergy: [number, number][] = [];
  const antiSynergy: [number, number][] = [];
  for (let i = 0; i < LIBRARY.length; i++) {
    for (let j = i + 1; j < LIBRARY.length; j++) {
      const links = kitLinks([LIBRARY[i]!, LIBRARY[j]!]);
      if (links.synergy.length) synergy.push([i, j]);
      if (links.antiSynergy.length) antiSynergy.push([i, j]);
    }
  }
  pairCache = { synergy, antiSynergy };
  return pairCache;
}

/** Library entries with their raw scores, for the README table and tuning. */
export function libraryScores(): { name: string; score: number; band: string }[] {
  return LIBRARY.map((a) => {
    const s = powerScore(a);
    const band = (Object.entries(ROLE_BANDS).find(([, [lo, hi]]) => s >= lo && s <= hi)?.[0]) ?? 'between bands';
    return { name: a.name, score: s, band };
  });
}

/** A kit dealt as-is (tests, presets): no dice, no balancing. */
export function fixedKit(abilities: Ability[]): DraftEntry[] {
  return abilities.map((a, i) => ({ card: cardFor(a, i), ability: a, role: 'normal' as AbilityRole, score: powerScore(a) }));
}
