import type { RoomLanguage } from './index.ts';
import { russianLearnBook } from './learn.ru.ts';
/**
 * Stage 12: the Learn pages. Every effect in the game and how effects interact, in plain words.
 *
 * Phones, the PC play page and the big screen all show this (the server sends it at /api/learn).
 * Every English sentence the Learn pages show lives in this one file, so stage 13 can translate it
 * in one place. The effect list itself comes from the stage 8 catalogue (abilities.ts), so a new
 * effect added there shows up here too (with its catalogue line until it gets a nicer name).
 */
import {
  ACTIVATIONS, EFFECT_FAMILIES, EFFECT_KINDS, EFFECT_SPECS, STATUSES, STATUS_ICONS, STATUS_TEXT, TRIGGERS,
  type Activation, type EffectFamily, type EffectKind, type TriggerKind,
} from './abilities.ts';

export interface LearnEntry {
  /** Stable id (for search and links), e.g. "status:Soaked", "effect:strike", "combo:zap". */
  id: string;
  icon: string;
  name: string;
  text: string;
  /** Short tags shown under the text, e.g. "ultimate only". */
  tags?: string[];
}

export interface LearnSection {
  id: string;
  title: string;
  icon: string;
  intro: string;
  /** Groups inside a section (e.g. effect families). One untitled group for flat sections. */
  groups: { title: string; entries: LearnEntry[] }[];
}

export interface LearnBook {
  title: string;
  searchPlaceholder: string;
  noResults: string;
  close: string;
  sections: LearnSection[];
}

// ---------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------

const BASICS: LearnEntry[] = [
  { id: 'basic:move', icon: '🕹', name: 'Move, jump, crouch', text: 'Left and right walk. Up jumps (hold a direction to jump that way). Down crouches.' },
  { id: 'basic:punch', icon: '👊', name: 'Punch and kick', text: 'Punch is quick and short. Kick reaches further and hits harder but is slower. Down + kick is a low kick that trips the opponent. In the air they become air attacks; kick while holding away is a back kick.' },
  { id: 'basic:block', icon: '🛡', name: 'Block', text: 'Hold Block while facing the attacker and standing on the floor: you take only 20% of the damage. Grabs, poison, burning and other damage over time ignore blocking.' },
  { id: 'basic:abilities', icon: '✨', name: 'Your 3 abilities', text: 'The 3 abilities you picked in the blind draft sit on the 3 round buttons. Each has a cooldown: after using it, the button refills before you can use it again.' },
  { id: 'basic:reveal', icon: '🔍', name: 'What does it do?', text: 'In the draft you only see a vague hint and the cooldown. After you use an ability once, its full description (and the story behind it) appears. Hold an ability button on the phone to read it.' },
  { id: 'basic:hp', icon: '❤️', name: 'Health and time', text: 'Everyone starts at 100 HP. A fight lasts 90 seconds; a KO ends it at once. At time up, more health left wins.' },
  { id: 'basic:pause', icon: '⏸', name: 'Pause', text: 'If the host switched on "Too fast for you buddy? (Enable Pause)" in Settings, anyone can pause a fight. The player who paused or the host unpauses, then a 3-2-1 countdown runs before the fight goes on.' },
];

const ACTIVATION_WORDS: Record<Activation, [string, string, string]> = {
  tap: ['👆', 'Tap', 'Press to use it once.'],
  charge: ['✊', 'Charge', 'Hold the button up to 2 seconds and let go to fire. The longer you hold, the stronger it is.'],
  toggle: ['🔁', 'Toggle', 'Press to switch it on, press again to switch it off. While on it pulses every second and drains 1 HP a second (never below 1 HP). It turns off by itself after 8 seconds.'],
  channel: ['🌀', 'Channel', "Keeps pulsing while you hold the button, up to 3 seconds. You can't walk while channelling."],
  passive: ['⚙️', 'Passive', 'No button: it goes off by itself when its trigger happens.'],
  ultimate: ['⭐', 'Ultimate', 'Very strong, but only once per fight.'],
};

const TRIGGER_WORDS: Record<TriggerKind, string> = {
  onHit: 'when you get hit',
  onLandHit: 'when you hit the opponent',
  onBlock: 'when you block a hit',
  onJump: 'when you jump',
  onLand: 'when you land after a jump',
  belowHp: 'once, when your HP drops below a certain amount',
  every: 'every few seconds',
  onFoeAbility: 'when the opponent uses an ability',
  onStatus: 'when a status is put on you',
};

const FAMILY_WORDS: Record<EffectFamily, [string, string]> = {
  damage: ['💥', 'Damage'],
  movement: ['💨', 'Movement'],
  defence: ['🛡', 'Defence and healing'],
  buff: ['💪', 'Buffs (on you)'],
  debuff: ['🥀', 'Debuffs (on the opponent)'],
  control: ['⛓', 'Control'],
  summon: ['🪤', 'Summons and zones'],
  chaos: ['🎲', 'Chaos'],
};

/** Friendly names and fuller explanations for the catalogue's effects. */
const EFFECT_WORDS: Partial<Record<EffectKind, [string, string, string]>> = {
  strike: ['👊', 'Strike', 'A melee hit in front of you.'],
  projectile: ['☄️', 'Projectile', 'Throws something. It can fly straight, arc, home in, bounce or come back like a boomerang.'],
  beam: ['🔦', 'Beam', 'A ray straight ahead that hurts every moment it touches. You stand still while it fires.'],
  burst: ['💥', 'Burst', 'An explosion around you or right on the opponent.'],
  multiHit: ['🥊', 'Flurry', 'Several small hits in front of you, one after another.'],
  bomb: ['💣', 'Bomb', 'A mine or timed charge left on the floor. It goes off after its fuse.'],
  dot: ['🔥', 'Burn or poison', 'Puts Burning or Poisoned on the opponent: damage every second.'],
  execute: ['🪓', 'Execute', 'Extra damage, up to double when the opponent is below 25% HP.'],
  percentDamage: ['✂️', 'Percent damage', "Takes a share of the opponent's current HP: great against healthy opponents."],
  counter: ['🤺', 'Counter', 'A parry stance. If they hit you during it, you take nothing and strike back.'],
  recoil: ['🤕', 'Recoil', 'A big hit that also hurts you.'],
  dash: ['💨', 'Dash', 'A quick dash forward (or backward).'],
  teleport: ['🌀', 'Teleport', 'Appear behind the opponent, at a random spot or in the far corner.'],
  superJump: ['🦘', 'Super jump', 'A much higher jump.'],
  airJump: ['🪽', 'Air jump', 'Extra jumps in mid-air for a while.'],
  hover: ['🎈', 'Hover', 'Float in the air for a moment.'],
  groundPound: ['🦶', 'Ground pound', 'Slam into the floor, hurting whoever is close.'],
  wallBounce: ['🧱', 'Wall bounce', 'Sends the opponent flying. If they hit the wall, it hurts.'],
  pull: ['🧲', 'Pull', 'Yanks the opponent toward you.'],
  push: ['🌬', 'Push', 'Shoves the opponent away.'],
  swap: ['🔄', 'Swap', 'You and the opponent swap places.'],
  intangible: ['👻', 'Intangible', 'Attacks pass straight through you for a moment.'],
  speedBurst: ['⚡', 'Speed burst', 'Run faster for a moment.'],
  shield: ['🛡️', 'Shield', 'Gives you Shielded: a shield that soaks up damage before your HP.'],
  blockBoost: ['🧱', 'Block boost', 'Blocking stops even more damage.'],
  invulnerable: ['✨', 'Invulnerable', 'Take no damage at all for a moment. Debuffs and statuses bounce off too.'],
  reflect: ['🪞', 'Reflect', 'Projectiles bounce back at whoever threw them.'],
  dodge: ['🍃', 'Dodge', 'A chance to dodge each punch, kick or projectile completely.'],
  armor: ['🦾', 'Super armour', "Hits still hurt, but they don't make you flinch: you keep doing what you were doing."],
  thorns: ['🌵', 'Thorns', 'Anyone who hits you up close takes part of that damage back.'],
  heal: ['💚', 'Heal', 'Heal some HP at once.'],
  regen: ['💗', 'Regeneration', 'Heal a little every second.'],
  lifesteal: ['🧛', 'Lifesteal', 'Heal by part of the damage you deal.'],
  cleanse: ['🧼', 'Cleanse', 'Wipes statuses off you (the bad ones), the opponent (all of them), or both.'],
  revive: ['🕊', 'Revive', 'Once per fight: when you are knocked out, you get back up with some HP.'],
  damageUp: ['💪', 'Damage up', 'Your hits do more damage.'],
  attackSpeed: ['⏩', 'Attack speed', 'Your punches and kicks come out faster.'],
  moveSpeed: ['🏃', 'Move speed', 'You walk faster.'],
  jumpUp: ['⤴️', 'Jump up', 'You jump higher.'],
  grow: ['🦖', 'Grow', 'You get bigger and stronger, but easier to hit.'],
  shrink: ['🐭', 'Shrink', 'You get smaller and faster, but weaker.'],
  cooldownDown: ['⏱', 'Faster cooldowns', 'Your abilities recharge faster.'],
  crit: ['🎯', 'Critical hits', 'Each hit has a chance to do double damage.'],
  nextHitDouble: ['✌️', 'Next hit double', 'Your next hit that lands does double damage.'],
  rage: ['😤', 'Rage', 'The lower your HP, the harder you hit.'],
  stealth: ['🫥', 'Stealth', 'You fade from the screen, so nobody can see where you are.'],
  hyped: ['🤩', 'Hyped', 'Gives you Hyped: a little better at everything.'],
  knockbackImmune: ['🪨', 'Unpushable', "Hits can't push you around."],
  slow: ['🐌', 'Slow', 'Puts Slowed on the opponent.'],
  weaken: ['🥀', 'Weaken', 'Puts Weakened on the opponent: they deal less damage.'],
  vulnerable: ['🎯', 'Vulnerable', 'Puts Vulnerable on the opponent: they take more damage.'],
  heavy: ['🏋️', 'Heavy', "The opponent can't jump."],
  silence: ['🤐', 'Silence', "Puts Silenced on the opponent: they can't use abilities."],
  disarm: ['🙅', 'Disarm', "The opponent can't punch or kick (abilities still work)."],
  root: ['🌱', 'Root', "Puts Rooted on the opponent: they can't walk or jump."],
  cooldownUp: ['🐢', 'Slower cooldowns', "The opponent's abilities recharge slower."],
  shrinkFoe: ['🤏', 'Shrink opponent', 'Shrinks the opponent: weaker and slower.'],
  mark: ['❌', 'Mark', 'Puts Marked on the opponent: the next hit on them does bonus damage.'],
  confuse: ['😵‍💫', 'Confuse', 'Puts Confused on the opponent: left and right are swapped.'],
  drunk: ['🍺', 'Drunk', 'Puts Drunk on the opponent: their walking wobbles and drifts.'],
  slippery: ['🧊', 'Slippery', 'The opponent slides around like on ice.'],
  sleep: ['😴', 'Sleep', "The opponent falls asleep: they can't act until they get hit or it wears off."],
  fear: ['😱', 'Fear', 'The opponent is forced to walk away from you.'],
  taunt: ['🤬', 'Taunt', 'The opponent is forced to walk toward you.'],
  stinky: ['🦨', 'Stink', 'Puts Stinky on the opponent: it hurts them and anyone standing close to them.'],
  stun: ['💫', 'Stun', "Puts Stunned on the opponent: they can't act."],
  freeze: ['🧊', 'Freeze', "Puts Frozen on the opponent: they can't act, and a heavy hit shatters the ice."],
  knockUp: ['🚀', 'Knock up', 'Launches the opponent into the air.'],
  grab: ['🤼', 'Grab', 'Grab and throw. Short range, but it goes straight through blocking.'],
  trapZone: ['🪤', 'Trap', 'A trap on the floor. Whoever steps in is rooted for a moment.'],
  wall: ['🧱', 'Wall', 'A wall in front of you that stops bodies and projectiles.'],
  timeStop: ['⏸', 'Time stop', 'Time stops for the opponent for a moment.'],
  gravityFlip: ['🙃', 'Gravity flip', 'The opponent falls upward for a while.'],
  minion: ['👾', 'Minion', 'A little helper that walks over and hits the opponent. Hit it to get rid of it.'],
  turret: ['🗼', 'Turret', 'A turret that keeps shooting at the opponent.'],
  decoy: ['🎭', 'Decoy', 'A clone of you takes a hit while you fade out of sight.'],
  hazard: ['☣️', 'Hazard', 'A puddle or hazard on the floor that hurts whoever stands in it (and may give a status).'],
  healZone: ['⛲', 'Healing spot', 'A spot on the floor that heals you while you stand in it.'],
  rain: ['🌧', 'Rain', 'Things fall from the sky around the opponent.'],
  cloud: ['☁️', 'Cloud', 'A cloud that follows the opponent around, hurting them or giving a status.'],
  roulette: ['🎰', 'Roulette', 'Picks one of 3 effects at random every time you use it.'],
  gamble: ['🎲', 'Gamble', '50% chance it works, 50% chance it backfires on you.'],
  hpSwap: ['🔁', 'HP swap', 'Swap HP with the opponent (only a limited number of points can change hands).'],
  copycat: ['🦜', 'Copycat', "Uses the opponent's last ability, as if it were yours."],
  transform: ['🦋', 'Transform', 'Turn giant, tiny or into another form for a while.'],
  arena: ['🌍', 'Arena', 'Changes the whole arena for a while: low gravity, lights out, screen shake, a tilted floor or slow motion.'],
  phone: ['📱', 'Phone trick', "Messes with the opponent's phone: it buzzes, hides a button, shuffles the ability buttons, flips the D-pad or shows a fake message. Never the Block button, never more than 4 seconds."],
  applyStatus: ['🏷', 'Status', 'Puts any status on the opponent (or on yourself).'],
};

const COMBOS: LearnEntry[] = [
  { id: 'combo:zap', icon: '💧⚡', name: 'Soaked + Shocked = Zap!', text: 'Electricity and water: the Shocked is used up and the fighter is Stunned for 1 second.' },
  { id: 'combo:steam', icon: '💧🔥', name: 'Soaked + Burning = Steam', text: 'Water puts the fire out: both go away and a cloud of steam rises.' },
  { id: 'combo:deepfreeze', icon: '💧🧊', name: 'Soaked + Frozen = Deep freeze', text: 'Wet fighters freeze for twice as long (still never past the control limit below).' },
  { id: 'combo:stinkbomb', icon: '🦨🔥', name: 'Stinky + Burning = Stink explosion', text: 'The stink catches fire and explodes: 10 damage to the stinky fighter AND to the other one.' },
  { id: 'combo:scrambled', icon: '🍺😵‍💫', name: 'Drunk + Confused = Scrambled', text: 'Both at once and the controls get scrambled for a second.' },
  { id: 'combo:calm', icon: '🥀😡', name: 'Weakened + Enraged cancel out', text: 'Rage and weakness wipe each other off.' },
  { id: 'combo:shatter', icon: '🧊💥', name: 'Frozen + a heavy hit = Shatter', text: 'A hit of 10 damage or more on a Frozen fighter breaks the ice and does 50% more damage.' },
  { id: 'combo:mark', icon: '❌', name: 'Marked: the next hit counts double-ish', text: 'The next hit that lands adds the Mark\'s bonus damage, then the Mark is gone.' },
  { id: 'combo:poisonheal', icon: '☠️💚', name: 'Poisoned halves healing', text: 'Every heal, regeneration and lifesteal heals only half while Poisoned.' },
  { id: 'combo:rageheal', icon: '😡💚', name: "Enraged can't heal", text: 'Enraged fighters hit harder but get no healing at all.' },
  { id: 'combo:sleep', icon: '😴👊', name: 'Asleep wakes up when hit', text: 'Any hit that does damage wakes a sleeping fighter. Best to hit them hard the first time.' },
  { id: 'combo:shield', icon: '🛡️', name: 'Shield first, then HP', text: 'Damage goes into the shield before your HP. When the shield is used up, Shielded goes away.' },
  { id: 'combo:counter', icon: '🤺', name: 'Counter beats any attack', text: 'Hitting someone in a counter stance does nothing to them and gets you struck back. Watch for the stance and wait it out.' },
  { id: 'combo:grabblock', icon: '🤼🛡', name: 'Grab beats block', text: 'Grabs go through blocking. Blocking is still great against everything else (you take only 20%).' },
  { id: 'combo:invuln', icon: '✨', name: 'Invulnerable and Intangible', text: 'Invulnerable takes no damage from anything. Intangible lets attacks pass through, but burns and poison still tick. Neither can be given bad statuses meanwhile.' },
  { id: 'combo:dodge', icon: '🍃', name: 'Dodge, thorns and reflect have limits', text: 'Dodge only works on punches, kicks and projectiles. Thorns only hurts attackers up close. Reflect only sends back projectiles.' },
  { id: 'combo:silence', icon: '🤐', name: 'Silence stops what is running', text: 'Being Silenced switches your toggles off and cuts a channel short.' },
  { id: 'combo:cleanse', icon: '🧼', name: 'Cleanse', text: 'Cleansing yourself removes your bad statuses and debuffs; cleansing the opponent removes all of theirs, good ones too.' },
  { id: 'combo:stink', icon: '🦨', name: 'Stinky hurts neighbours', text: 'A Stinky fighter also hurts the other fighter while they stand close. Keep your distance.' },
  { id: 'combo:conditions', icon: '❓', name: 'Abilities that check things', text: 'Some abilities only do part of their job "if the opponent is Soaked", "if your HP is below 30%", "if airborne" or by chance. Set up the right status first and they hit much harder.' },
  { id: 'combo:costs', icon: '💸', name: 'Costs', text: 'Some abilities cost HP or put a status on yourself when you use them.' },
  { id: 'combo:passives', icon: '⚙️', name: 'Passives react to each other', text: 'A passive that fires "when the opponent uses an ability" or "when a status is put on you" can be set off by the other fighter\'s moves on purpose.' },
];

const LIMIT_RULES: LearnEntry[] = [
  { id: 'rule:cc', icon: '⛓', name: 'Nobody gets locked forever', text: 'Stuns, freezes, sleep, time stop and the like can lock you out for at most 2 seconds in any 5 seconds. Then you break free and are immune to them for 1.5 seconds. After any stun ends you are also immune for 1.5 seconds.' },
  { id: 'rule:maxhit', icon: '💯', name: 'Biggest hit', text: 'No single hit does more than 40 damage, whatever the abilities say.' },
  { id: 'rule:maxhp', icon: '❤️', name: 'Overheal', text: 'Heals can take you above 100 HP, up to 150.' },
  { id: 'rule:stats', icon: '📊', name: 'Stat limits', text: 'Speed, damage and the like can go up or down by at most 60%, however many buffs or debuffs stack.' },
  { id: 'rule:stacking', icon: '🔁', name: 'Same status twice', text: 'Getting a status you already have keeps whichever lasts longer and is stronger. It does not add up.' },
  { id: 'rule:summons', icon: '👾', name: 'Summon limits', text: 'Each fighter has at most 1 minion, and the arena holds a handful of zones and projectiles at once: the oldest go first.' },
  { id: 'rule:ultimate', icon: '⭐', name: 'Ultimates', text: 'Some effects (Revive, HP swap) only ever come on an ultimate: once per fight.' },
];

// ---------------------------------------------------------------------------
// The book
// ---------------------------------------------------------------------------

function effectEntry(kind: EffectKind): LearnEntry {
  const spec = EFFECT_SPECS[kind];
  const words = EFFECT_WORDS[kind];
  const tags: string[] = [];
  if (spec.ultimateOnly) tags.push('ultimate only');
  return {
    id: `effect:${kind}`,
    icon: words?.[0] ?? FAMILY_WORDS[spec.family][0],
    name: words?.[1] ?? kind.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()),
    text: words?.[2] ?? `${spec.about}.`,
    tags: tags.length ? tags : undefined,
  };
}

export function buildLearnBook(language: RoomLanguage = 'en'): LearnBook {
  const book: LearnBook = {
    title: 'Learn',
    searchPlaceholder: 'Search: soaked, shield, stun…',
    noResults: 'Nothing found. Try another word.',
    close: 'Close',
    sections: [
      {
        id: 'basics', title: 'Basics', icon: '🎮',
        intro: 'How a fight works.',
        groups: [{ title: '', entries: BASICS }],
      },
      {
        id: 'abilities', title: 'Abilities', icon: '✨',
        intro: 'How abilities are used, and what sets passives off.',
        groups: [
          {
            title: 'How you use them',
            entries: ACTIVATIONS.map((a) => ({ id: `activation:${a}`, icon: ACTIVATION_WORDS[a][0], name: ACTIVATION_WORDS[a][1], text: ACTIVATION_WORDS[a][2] })),
          },
          {
            title: 'What sets a passive off',
            entries: TRIGGERS.map((t) => ({ id: `trigger:${t}`, icon: '⚙️', name: TRIGGER_WORDS[t].replace(/^./, (c) => c.toUpperCase()), text: `A passive with this trigger goes off ${TRIGGER_WORDS[t]}.` })),
          },
        ],
      },
      {
        id: 'statuses', title: 'Statuses', icon: '🏷',
        intro: 'Statuses are the shared words abilities use: one fighter\'s Soaked is the other\'s chance to zap. They show as small icons over the fighters and on your phone.',
        groups: [
          { title: 'Bad for you', entries: STATUSES.filter((s) => !['Enraged', 'Hyped', 'Shielded'].includes(s)).map(statusEntry) },
          { title: 'Good for you', entries: (['Enraged', 'Hyped', 'Shielded'] as const).map(statusEntry) },
        ],
      },
      {
        id: 'combos', title: 'Combos', icon: '⚗️',
        intro: 'How effects interact. Set one up, then cash it in.',
        groups: [{ title: '', entries: COMBOS }],
      },
      {
        id: 'effects', title: 'Every effect', icon: '📚',
        intro: 'Every ability in the game is built out of these pieces (one to four of them), with its own numbers.',
        groups: EFFECT_FAMILIES.map((fam) => ({
          title: `${FAMILY_WORDS[fam][0]} ${FAMILY_WORDS[fam][1]}`,
          entries: EFFECT_KINDS.filter((k) => EFFECT_SPECS[k].family === fam).map(effectEntry),
        })),
      },
      {
        id: 'rules', title: 'Limits', icon: '⚖️',
        intro: 'Rules that hold whatever the abilities say, so no fight gets silly for too long.',
        groups: [{ title: '', entries: LIMIT_RULES }],
      },
    ],
  };
  return language === 'ru' ? russianLearnBook(book) : book;
}

function statusEntry(s: (typeof STATUSES)[number]): LearnEntry {
  const text = STATUS_TEXT[s];
  return { id: `status:${s}`, icon: STATUS_ICONS[s], name: s, text: text.charAt(0).toUpperCase() + text.slice(1) + '.' };
}
