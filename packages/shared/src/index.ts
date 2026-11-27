/**
 * Shared protocol between the host server, the big screen and the phone controller.
 * Everything that crosses the socket is typed here so all three sides agree.
 */
import { z } from 'zod';
import type { FighterLook } from './look.ts';
import type { PresetFile } from './presets.ts';
import type { Activation, CastCallout, ArenaFx, EntityFrame, FighterExtras, PhoneFx, StatusName } from './abilities.ts';

export * from './look.ts';
export * from './abilities.ts';
export * from './presets.ts';
export * from './learn.ts';
export { RUSSIAN_ACTIVATIONS, RUSSIAN_EFFECTS, RUSSIAN_STATUSES, RUSSIAN_TRIGGERS } from './learn.ru.ts';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const PHASES = ['lobby', 'create', 'survey', 'draft', 'tournament', 'results'] as const;
export type Phase = (typeof PHASES)[number];

/** Phases a game moves through after the lobby, in order. */
export const GAME_PHASES: readonly Phase[] = ['create', 'survey', 'draft', 'tournament', 'results'];

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;

/** Consonants only, so a random code can never spell a word. Also drops look-alikes. */
export const ROOM_CODE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ';
export const ROOM_CODE_LENGTH = 4;

export const NAME_MAX_LENGTH = 16;
export const SURVEY_ANSWER_MAX_LENGTH = 280;

// ---------------------------------------------------------------------------
// Round 2: roast survey (stage 7)
// ---------------------------------------------------------------------------

/** Questions each player answers about the friend they were assigned. */
export const SURVEY_QUESTIONS_PER_PLAYER = 4;

/** How spicy the survey gets. The host picks it in the lobby. */
export const SPICE_LEVELS = ['family', 'pub', 'nolimits'] as const;
export type SpiceLevel = (typeof SPICE_LEVELS)[number];
export const DEFAULT_SPICE: SpiceLevel = 'nolimits';
export const SPICE_LABELS: Record<SpiceLevel, string> = {
  family: 'Family-friendly',
  pub: 'Pub level',
  nolimits: 'No limits',
};

/** The 12 kinds of story the survey digs for (the plan's categories). */
export const SURVEY_CATEGORIES = [
  'nightOut', 'drunk', 'habit', 'catchphrase', 'worstDecision', 'embarrassing',
  'talent', 'food', 'groupChat', 'survival', 'nemesis', 'secretPower',
] as const;
export type SurveyCategory = (typeof SURVEY_CATEGORIES)[number];
export const SURVEY_CATEGORY_LABELS: Record<SurveyCategory, string> = {
  nightOut: 'Legendary night out',
  drunk: 'Drunk behaviour',
  habit: 'Signature habit',
  catchphrase: 'Catchphrase',
  worstDecision: 'Worst decision',
  embarrassing: 'Embarrassing moment',
  talent: 'Hidden talent or obsession',
  food: 'Food and appetite',
  groupChat: 'Group chat persona',
  survival: 'Survival instinct',
  nemesis: 'Rivalry or nemesis',
  secretPower: 'Superpower in disguise',
};

export const PLAYER_COLORS = [
  '#e74c3c', // red
  '#3498db', // blue
  '#2ecc71', // green
  '#f1c40f', // yellow
  '#9b59b6', // purple
  '#e67e22', // orange
  '#1abc9c', // teal
  '#ff6fb5', // pink
] as const;

/** Number of ability cards offered in the draft and how many a player keeps. */
export const DRAFT_OFFERED = 5;
export const DRAFT_KEEP = 3;

// ---------------------------------------------------------------------------
// Fight controls (stage 2). The stage 4 fighting core reuses the same buttons.
// ---------------------------------------------------------------------------

/** Every button on the phone gamepad. ab0-ab2 are the 3 drafted abilities. */
export const FIGHT_BUTTONS = ['left', 'right', 'up', 'down', 'punch', 'kick', 'block', 'ab0', 'ab1', 'ab2'] as const;
export type FightButton = (typeof FIGHT_BUTTONS)[number];

export const FIGHT_MAX_HP = 100;

/** Stage 4: the server simulates fights at 60 ticks/s and sends the big screen 30 frames/s. */
export const FIGHT_TICK_HZ = 60;
/** Fight frames sent to the big screen per second (60 = every tick, the least buffering). */
export const FIGHT_FRAME_HZ = 60;
/** Round length once the 3-2-1 countdown is over. */
export const FIGHT_TIME_S = 90;
/** The arena in big-screen pixels: x runs 0..width, heights are measured up from the floor. */
export const ARENA_WIDTH = 1600;

/** What a fighter is doing, so the screen knows which pose to draw. */
export const FIGHTER_POSES = [
  'idle', 'walk', 'crouch', 'jump', 'block', 'crouchBlock',
  'punch', 'kick', 'backKick', 'lowKick', 'airPunch', 'airKick', 'cast',
  'hit', 'blockHit', 'down', 'ko', 'win',
] as const;
export type FighterPose = (typeof FIGHTER_POSES)[number];

/** Lobby bots ("I need more friends..."): how well they fight and draft. */
export const BOT_LEVELS = ['easy', 'normal', 'hard'] as const;
export type BotLevel = (typeof BOT_LEVELS)[number];
export const BOT_LEVEL_LABELS: Record<BotLevel, string> = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };

/** Emoji players can send to the big screen between fights. */
export const REACTIONS = ['🔥', '😂', '😱', '💀', '👏', '🍿'] as const;
export type Reaction = (typeof REACTIONS)[number];

// ---------------------------------------------------------------------------
// Input schemas (validated on the server for every client message)
// ---------------------------------------------------------------------------

const roomCode = z
  .string()
  .trim()
  .toUpperCase()
  .length(ROOM_CODE_LENGTH)
  .regex(new RegExp(`^[${ROOM_CODE_ALPHABET}]+$`), 'Invalid room code');

const token = z.string().min(16).max(64);

export const playerJoinSchema = z.object({
  roomCode,
  name: z
    .string()
    .trim()
    .min(1, 'Name is required')
    .max(NAME_MAX_LENGTH, `Name must be at most ${NAME_MAX_LENGTH} characters`),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
});
export type PlayerJoinInput = z.input<typeof playerJoinSchema>;

export const playerResumeSchema = z.object({ roomCode, sessionToken: token });
export type PlayerResumeInput = z.input<typeof playerResumeSchema>;

export const hostResumeSchema = z.object({ roomCode, hostToken: token });
export type HostResumeInput = z.input<typeof hostResumeSchema>;

/** A spectator page (/watch) following a room: sees the big screen live, controls nothing. */
export const viewerWatchSchema = z.object({ roomCode });
export type ViewerWatchInput = z.input<typeof viewerWatchSchema>;

export const hostKickSchema = z.object({ playerId: z.string().min(1).max(64) });

/** "I need more friends...": add a bot to the lobby. */
export const hostAddBotSchema = z.object({ level: z.enum(BOT_LEVELS) });
export type HostAddBotInput = z.input<typeof hostAddBotSchema>;

/** Biggest saved-fighter file a phone may load (a fighter with its 5 abilities and art is ~30-60 KB). */
export const PRESET_FILE_MAX_CHARS = 400_000;

/** Biggest photo a phone may send in round 1 (the phone shrinks it to about 150 KB first). */
export const PHOTO_MAX_CHARS = 2_000_000;

/**
 * Round 1: a photo to turn into a fighter, or a random fighter ('stub' is the old name for random).
 * A photo can be sent again (a new try) until the round ends.
 */
export const createSubmissionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('photo'),
    image: z
      .string()
      .max(PHOTO_MAX_CHARS, 'That photo is too big.')
      .regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, 'That is not a photo.'),
  }),
  z.object({ kind: z.literal('random') }),
  /** Same fighter as last game. */
  z.object({ kind: z.literal('keep') }),
  z.object({ kind: z.literal('stub'), label: z.string().trim().max(40).optional() }),
  /** A fighter from the host's saved library (stage 10): skips the photo and their own survey. */
  z.object({ kind: z.literal('preset'), id: z.number().int().positive() }),
  /** A saved fighter file exported from an earlier game (stage 10). */
  z.object({ kind: z.literal('file'), file: z.string().max(PRESET_FILE_MAX_CHARS, 'That file is too big.') }),
]);
export type CreateSubmission = z.infer<typeof createSubmissionSchema>;

/** Round 2: one answer per call, about the assigned friend. */
export const surveySubmissionSchema = z.object({
  questionIndex: z.number().int().min(0).max(20),
  answer: z.string().trim().max(SURVEY_ANSWER_MAX_LENGTH),
  /** "Make something up": the AI invents an answer in the spirit of the question. */
  madeUp: z.boolean().optional(),
});

export const ROOM_LANGUAGES = ['en', 'ru'] as const;
export type RoomLanguage = (typeof ROOM_LANGUAGES)[number];

/**
 * Lag evening-out caps the host can pick (ms). 0 = off: every press lands as soon as it arrives.
 * Higher is fairer between a near and a far player, but the near player's presses feel slower.
 */
export const EVEN_OUT_CHOICES = [0, 50, 100, 200] as const;
export type EvenOutMs = (typeof EVEN_OUT_CHOICES)[number];
export const DEFAULT_EVEN_OUT_MS: EvenOutMs = 100;

/** The roast level and language can change in the lobby. PC controls and pause can change at any time. */
export const hostSettingsSchema = z.object({
  spice: z.enum(SPICE_LEVELS).optional(),
  language: z.enum(ROOM_LANGUAGES).optional(),
  /** Settings (stage 11): PC players may play with a gamepad on the PC play page. */
  gamepad: z.boolean().optional(),
  /** Settings (stage 11): PC players may play with the keyboard. */
  keyboard: z.boolean().optional(),
  /** Settings (stage 12): "Too fast for you buddy? (Enable Pause)". Anyone may pause a live fight. */
  pause: z.boolean().optional(),
  /** Ping settings: the most a fighter's presses may be held back to even out lag (ms, 0 = off). */
  evenOut: z.union([z.literal(0), z.literal(50), z.literal(100), z.literal(200)]).optional(),
});
export type HostSettingsInput = z.input<typeof hostSettingsSchema>;

/** Stage 11: which PC controls a room allows (the host's advanced room settings). Off = ignored. */
export interface RoomControls {
  gamepad: boolean;
  keyboard: boolean;
}
export const DEFAULT_CONTROLS: RoomControls = { gamepad: true, keyboard: true };

/** Stage 12: pause (on = true) or unpause (on = false) the live fight. */
export const pauseSchema = z.object({ on: z.boolean() });
export type PauseInput = z.input<typeof pauseSchema>;

/** Stage 12: after an unpause the fight waits this long (3-2-1) before it runs again. */
export const RESUME_COUNTDOWN_MS = 3000;

/** Stage 11: the PC play page (/pc) attaches to a player who joined in this browser. */
export const padAttachSchema = z.object({ roomCode, sessionToken: token });
export type PadAttachInput = z.input<typeof padAttachSchema>;

/** Where a PC press came from, so the server can drop controls the room doesn't allow. */
export const INPUT_SOURCES = ['gamepad', 'keyboard'] as const;
export type InputSource = (typeof INPUT_SOURCES)[number];

/** Round 3: keep exactly 3 of the 5 offered cards. */
export const draftSubmissionSchema = z.object({
  picks: z
    .array(z.number().int().min(0).max(DRAFT_OFFERED - 1))
    .length(DRAFT_KEEP)
    .refine((p) => new Set(p).size === p.length, 'Picks must be different cards'),
});

/** Round 4 (stub): a fighter says they are ready for their match. */
export const tournamentSubmissionSchema = z.object({ ready: z.literal(true) });

/** One gamepad change: a button pressed (down) or released. Phones send changes only. */
export const fightInputSchema = z.object({
  button: z.enum(FIGHT_BUTTONS),
  down: z.boolean(),
  /** When the finger moved, on the server's clock (the phone keeps its clock in sync). Optional. */
  t: z.number().finite().optional(),
});
export type FightInput = z.infer<typeof fightInputSchema>;

/** The same press or release, from the PC play page's gamepad or keyboard (stage 11). */
export const padInputSchema = fightInputSchema.extend({ source: z.enum(INPUT_SOURCES) });
export type PadInput = z.infer<typeof padInputSchema>;

export const reactionSchema = z.object({ emoji: z.enum(REACTIONS) });

export const playerSubmitSchema = z.discriminatedUnion('phase', [
  z.object({ phase: z.literal('create'), data: createSubmissionSchema }),
  z.object({ phase: z.literal('survey'), data: surveySubmissionSchema }),
  z.object({ phase: z.literal('draft'), data: draftSubmissionSchema }),
  z.object({ phase: z.literal('tournament'), data: tournamentSubmissionSchema }),
]);
export type PlayerSubmitInput = z.input<typeof playerSubmitSchema>;

// ---------------------------------------------------------------------------
// State sent to clients
// ---------------------------------------------------------------------------

export interface PublicPlayer {
  id: string;
  name: string;
  color: string;
  connected: boolean;
  /** First player still in the room; can start the game from their phone. */
  isVip: boolean;
  /** Has finished what the current round asks of them. */
  done: boolean;
  /** Their fighter (stage 6), null until made. Every screen draws the fighter from this. */
  look: FighterLook | null;
  /** A lobby bot (stage 10) and how good it is, or null for a person. */
  bot: BotLevel | null;
  /** Playing a saved fighter this game (its abilities come from the save, nobody is asked about them). */
  saved: boolean;
}

export type MatchStatus = 'waiting' | 'fighting' | 'done';

export interface MatchView {
  index: number;
  a: string;
  b: string;
  status: MatchStatus;
  readyIds: string[];
  winnerId: string | null;
  /** Health left at the end, 0-100, for the standings tie-break. */
  hpLeft: { a: number; b: number } | null;
  /** Live health while the match is being fought, 0-100. */
  hp: { a: number; b: number } | null;
  /** Id of the fight running in this match right now (matches FightFrame.fightId), else null. */
  fightId: number | null;
  /** Buttons each fighter is holding right now (so the big screen can show inputs arrive). */
  held: { a: FightButton[]; b: FightButton[] } | null;
}

export interface Standing {
  playerId: string;
  wins: number;
  losses: number;
  hpLeft: number;
}

export interface TournamentView {
  matches: MatchView[];
  currentIndex: number | null;
  standings: Standing[];
  /** How each drafted ability did this game (filled in on the results screen). */
  abilityStats: AbilityStat[];
}

/** One drafted ability's game: how often it was used and how its owner's fights went. */
export interface AbilityStat {
  playerId: string;
  name: string;
  icon: string[] | null;
  uses: number;
  /** Fights in which it was used at least once, and how many of those its owner won. */
  fights: number;
  wins: number;
}

/** A fighter in the host's saved library, as the phone's "Load saved fighter" list shows it. */
export interface PresetSummary {
  id: number;
  name: string;
  look: FighterLook;
  /** The 5 ability names (the phone shows them once loaded; they were the saver's own). */
  abilities: string[];
  savedAt: number;
  /** In use by someone in this room already. */
  taken: boolean;
}

export interface RoomState {
  code: string;
  phase: Phase;
  /** Epoch ms when the current step times out, or null if it waits for the host. */
  deadline: number | null;
  /** Server clock when this state was sent, so clients can correct for clock skew. */
  serverNow: number;
  players: PublicPlayer[];
  hostConnected: boolean;
  joinUrl: string;
  tournament: TournamentView | null;
  /** How spicy the roast survey gets (host's lobby setting). */
  spice: SpiceLevel;
  language: RoomLanguage;
  /** Settings: which PC controls are allowed on the PC play page (stage 11). */
  controls: RoomControls;
  /** Settings: "Too fast for you buddy? (Enable Pause)" (stage 12). */
  pauseEnabled: boolean;
  /** Settings (ping): the most presses are held back to even out lag, in ms (0 = off). */
  evenOutMs: EvenOutMs;
  /** The live fight is paused (stage 12), else null. */
  pause: PauseView | null;
  /** Round 2 only: 'writing' while the AI still writes questions for someone, then 'answering'. */
  surveyStatus: 'writing' | 'answering' | null;
  /** Round 3 only: 'writing' while the AI still makes someone's abilities, then 'picking'. */
  draftStatus: 'writing' | 'picking' | null;
  /** Players whose ability cards are ready (round 3). */
  kitsReady: string[];
  /** Bumped whenever ability art changes: screens then fetch /api/rooms/CODE/art. */
  artVersion: number;
}

/** Stage 12: a paused fight, as every screen sees it. */
export interface PauseView {
  /** Who paused: a player id, or null for the host. */
  byId: string | null;
  /** Server epoch ms when it was paused (screens freeze their clocks and cooldowns here). */
  at: number;
  /** Server epoch ms when the fight runs again (the 3-2-1 after an unpause), else null. */
  resumeAt: number | null;
  /** Everyone's abilities as far as they are known, the two fighters first. */
  fighters: PausedFighter[];
}

/** One player's abilities on the pause screen: only those already used show what they do. */
export interface PausedFighter {
  playerId: string;
  /** Fighting in the paused match. */
  fighting: boolean;
  /** Abilities used at least once this game (the full description is known for these). */
  known: KnownAbility[];
  /** How many of their 3 abilities nobody has seen yet. */
  hidden: number;
}

export interface KnownAbility {
  name: string;
  type: string;
  activation: Activation;
  cooldown: number;
  description: string;
  icon: string[] | null;
}

export interface StubCard {
  id: number;
  name: string;
  /** Vague type shown in the blind draft, e.g. "Projectile?" */
  type: string;
  cooldown: number;
  hint: string;
  /** Full text, only shown to the owner after they've used it once. */
  description: string;
  /** How it's used: tap, charge (hold), toggle, channel (hold), passive (no button) or ultimate (once). */
  activation?: Activation;
  /** Stage 9: 24x24 AI-drawn icon (palette grid rows), null until drawn or when the AI is off. */
  icon?: string[] | null;
  /** The survey story it was made from (owner only, revealed with the description). */
  story?: string | null;
}

/** One of your 3 drafted abilities, as your phone sees it. */
export interface KitAbility {
  name: string;
  type: string;
  cooldown: number;
  hint: string;
  /** Null until you've used it once in a fight. */
  description: string | null;
  used: boolean;
  activation: Activation;
  /** 24x24 icon (palette grid rows), or null. */
  icon: string[] | null;
  /** The survey story behind it, revealed with the description. */
  story: string | null;
}

/** Your side of the fight you're in right now. */
export interface FightView {
  hp: number;
  opponentHp: number;
  /** Server epoch ms when each ability (ab0-ab2) is ready again; 0 = ready. */
  readyAt: number[];
  /** Server epoch ms when the 3-2-1 countdown ends and inputs start to count. */
  startsAt: number;
  /** Your phone's measured round trip, and the delay added to even out both fighters. */
  pingMs: number | null;
  inputDelayMs: number;
  /** Statuses on you right now, and on the opponent. */
  statuses: StatusName[];
  foeStatuses: StatusName[];
  /** A trick the opponent is playing on your phone (stage 8), or null. */
  phoneFx: PhoneFx | null;
  /** Per ability: on (toggle running / channel or charge held), and spent (ultimate already used). */
  abilityOn: boolean[];
  spent: boolean[];
}

/** One fighter in a fight frame. x is the centre in arena pixels, alt the height of the feet above the floor. */
export interface FighterFrame {
  x: number;
  alt: number;
  /** 1 = facing right, -1 = facing left. */
  face: 1 | -1;
  pose: FighterPose;
  /** Ticks since this pose started (drives the animation). */
  poseTick: number;
  hp: number;
  held: FightButton[];
  /** Measured round trip to this fighter's phone in ms, null until known. */
  ping: number | null;
  /** Extra delay (ms) added to this fighter's presses to even out lag. */
  delay: number;
  /** How their presses reach the host: through the internet tunnel, or directly (same Wi-Fi). */
  via: 'tunnel' | 'direct' | null;
  /** Statuses, size, stealth, shield (stage 8 abilities). */
  ex: FighterExtras;
}

export interface ProjectileFrame {
  id: number;
  x: number;
  alt: number;
  dir: 1 | -1;
  owner: 'a' | 'b';
  /** Radius in arena px. */
  size: number;
  color: string;
  /** shot = thrown by an ability or turret, drop = falling from the sky (rain). */
  kind: 'shot' | 'drop';
  /** Spins / homes / boomerangs: for the look only. */
  path: string;
  /** Key of the ability's AI art (stage 9), if it has any. */
  art?: string;
}

/** Something to flash on screen: a hit spark, a block, a trip. */
export interface FightFx {
  kind: 'hit' | 'block' | 'trip' | 'heal' | 'dodge' | 'immune' | 'shatter' | 'boom';
  x: number;
  alt: number;
  damage: number;
  move: string;
  victim: 'a' | 'b';
  tick: number;
}

/** The big screen gets one of these 30 times a second while a match is fought. */
export interface FightFrame {
  matchIndex: number;
  /** Different for every fight ever started on this server, so screens never mix two fights. */
  fightId: number;
  tick: number;
  /** intro = 3-2-1 countdown, fight, ko / timeup = the slow-motion ending before results. */
  phase: 'intro' | 'fight' | 'ko' | 'timeup';
  /** Ms of fight time left (frozen during the ending). */
  timeLeftMs: number;
  /** Seconds left in the countdown during the intro (3, 2, 1), 0 for FIGHT!. */
  countdown: number | null;
  a: FighterFrame;
  b: FighterFrame;
  projectiles: ProjectileFrame[];
  /** Zones, summons, beams, walls... (stage 8). */
  entities: EntityFrame[];
  /** Arena-wide effect (low gravity, lights out...), or null. */
  arena: ArenaFx | null;
  /** Abilities used since the last frame. */
  callouts: CastCallout[];
  /** Effects that happened since the last frame. */
  fx: FightFx[];
  /** Winner once decided: 'a', 'b' or 'draw'. */
  winner: 'a' | 'b' | 'draw' | null;
  /** Extra delay added to inputs so both fighters' presses take the same time to land. */
  inputDelayMs: number;
  serverNow: number;
}

/**
 * Round 1 on your phone. idle = nothing sent yet; working = the AI is drawing your fighter;
 * ready = done (look is in your PublicPlayer); rejected = the AI could not use the photo (try another).
 */
export interface CreateView {
  submitted: boolean;
  status: 'idle' | 'working' | 'ready' | 'rejected';
  /** A friendly line for the phone: progress, or why a photo was not used. */
  message: string;
  /** What the AI saw, e.g. "a person in a red hoodie" (empty for random fighters). */
  subject: string;
  /** The playful one-liner from the photo. */
  vibe: string;
}

/** What only one player sees. */
export interface PrivateState {
  playerId: string;
  name: string;
  phase: Phase;
  create: CreateView | null;
  survey: {
    targetId: string;
    targetName: string;
    /** 'writing' = the AI is still writing your questions (questions is empty until then). */
    status: 'writing' | 'ready';
    questions: string[];
    /** Category label per question, e.g. "Legendary night out". */
    categories: string[];
    /** null = not answered yet. A "Make something up" answer shows a placeholder until the AI has written it, then its text. */
    answers: (string | null)[];
    /** true where the AI (or the backup list) made the answer up. */
    invented: boolean[];
  } | null;
  /** status 'writing' = the AI is still making your 5 abilities (cards is empty until then). */
  draft: {
    status: 'writing' | 'ready';
    cards: StubCard[];
    picks: number[] | null;
    /** Saved fighters: the 3 picked last time, pre-selected. */
    suggested: number[] | null;
  } | null;
  /** Set when this player fights in the current match. */
  match: { index: number; opponentId: string; ready: boolean } | null;
  /** Your 3 drafted abilities, from the end of the draft onwards. */
  kit: KitAbility[] | null;
  /** Set while your match is being fought. */
  fight: FightView | null;
  /** Your next match if you're not fighting now. */
  nextMatch: { index: number; opponentId: string; fightsUntil: number } | null;
  /** Results screen: whether this fighter can be saved, and its library id once saved. */
  save: { canSave: boolean; presetId: number | null } | null;
}

/** Sent to the fighter who just got hit, so the phone can vibrate. */
export interface HitEvent {
  move: string;
  damage: number;
  blocked: boolean;
  hp: number;
}

/** Extra data the big screen gets (not shown to players). */
export interface HostState {
  surveyAnswers: {
    authorId: string;
    targetId: string;
    category: SurveyCategory;
    question: string;
    answer: string;
    /** true when the AI (or the backup list) made the answer up. */
    invented: boolean;
  }[];
}

// ---------------------------------------------------------------------------
// Socket events
// ---------------------------------------------------------------------------

export type Ack<T = object> = (res: ({ ok: true } & T) | { ok: false; error: string }) => void;

export interface HostCreated {
  roomCode: string;
  hostToken: string;
}
export interface PlayerJoined {
  playerId: string;
  sessionToken: string;
  roomCode: string;
}

export interface ClientToServerEvents {
  'host:create': (ack: Ack<HostCreated>) => void;
  'host:resume': (input: HostResumeInput, ack: Ack<HostCreated & { recovered?: boolean }>) => void;
  'host:start': (ack: Ack) => void;
  'host:skip': (ack: Ack) => void;
  'host:kick': (input: { playerId: string }, ack: Ack) => void;
  'host:restart': (ack: Ack) => void;
  'host:close': (ack: Ack) => void;
  'host:settings': (input: HostSettingsInput, ack: Ack) => void;
  'host:addBot': (input: HostAddBotInput, ack: Ack<{ playerId: string }>) => void;
  /** Stage 12: pause or unpause the live fight from the big screen. */
  'host:pause': (input: PauseInput, ack: Ack) => void;

  'viewer:watch': (input: ViewerWatchInput, ack: Ack) => void;

  /** Stage 11, PC play page: follow the room as this browser's player (big screen + their controls). */
  'pad:attach': (input: PadAttachInput, ack: Ack<{ playerId: string; roomCode: string }>) => void;
  /** A gamepad or keyboard press/release from the PC play page. No ack. */
  'pad:input': (input: PadInput) => void;
  'pad:releaseAll': () => void;
  /** Ready for my match (Start / Enter / the Ready button on the PC play page). */
  'pad:ready': (ack: Ack) => void;
  /** Stage 12: pause / unpause from the PC play page (Start, Esc or the button). */
  'pad:pause': (input: PauseInput, ack: Ack) => void;

  'player:join': (input: PlayerJoinInput, ack: Ack<PlayerJoined>) => void;
  'player:resume': (input: PlayerResumeInput, ack: Ack<PlayerJoined>) => void;
  'player:start': (ack: Ack) => void;
  'player:submit': (input: PlayerSubmitInput, ack: Ack) => void;
  'player:leave': (ack: Ack) => void;
  /** Gamepad press/release. No ack: it has to be as fast as possible. */
  'player:input': (input: FightInput) => void;
  /** Release everything (app went to the background, finger lost). */
  'player:releaseAll': () => void;
  'player:react': (input: { emoji: string }, ack: Ack) => void;
  /** Stage 12: pause / unpause the live fight (when the host's Settings allow pausing). */
  'player:pause': (input: PauseInput, ack: Ack) => void;
  /** The host's saved fighters, for "Load saved fighter" in round 1. */
  'player:presets': (ack: Ack<{ presets: PresetSummary[] }>) => void;
  /** Results: save my fighter to the host's library; the answer carries the file for "Export file". */
  'player:saveFighter': (ack: Ack<{ presetId: number; file: PresetFile }>) => void;

  'time:ping': (clientNow: number, ack: (serverNow: number) => void) => void;
}

export interface ServerToClientEvents {
  'room:state': (state: RoomState) => void;
  'player:private': (state: PrivateState) => void;
  'host:private': (state: HostState) => void;
  /** This session was opened on another tab or device. */
  'session:replaced': () => void;
  /** Stage 11: the PC play page was opened again in another tab; this one stops taking input. */
  'pad:replaced': () => void;
  'room:closed': (reason: string) => void;
  'player:kicked': () => void;
  'fight:hit': (hit: HitEvent) => void;
  /** An emoji a player sent, for the big screen. */
  'room:reaction': (r: { playerId: string; emoji: string }) => void;
  /** Live fight positions for the big screen, 30 times a second. */
  'fight:frame': (frame: FightFrame) => void;
  /** The server measures each phone's round trip during matches; the phone just answers. */
  'net:ping': (ack: () => void) => void;
}
