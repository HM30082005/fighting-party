import { randomBytes } from 'node:crypto';
import {
  DEFAULT_CONTROLS,
  DEFAULT_EVEN_OUT_MS,
  EVEN_OUT_CHOICES,
  type EvenOutMs,
  DEFAULT_SPICE,
  DRAFT_KEEP,
  DRAFT_OFFERED,
  FIGHT_FRAME_HZ,
  FIGHT_TICK_HZ,
  GAME_PHASES,
  MAX_PLAYERS,
  MIN_PLAYERS,
  PLAYER_COLORS,
  RESUME_COUNTDOWN_MS,
  SURVEY_CATEGORY_LABELS,
  SURVEY_QUESTIONS_PER_PLAYER,
  hostSettingsSchema,
  type HostSettingsInput,
  type HostState,
  type InputSource,
  type RoomControls,
  type SpiceLevel,
  type SurveyCategory,
  type CreateSubmission,
  type CreateView,
  type FighterLook,
  type FightButton,
  type FightFrame,
  type FightView,
  type HitEvent,
  type KitAbility,
  type KnownAbility,
  type PauseView,
  type PausedFighter,
  type MatchView,
  type Phase,
  type PlayerSubmitInput,
  type PrivateState,
  type PublicPlayer,
  type RoomState,
  type RoomLanguage,
  type Standing,
  type StubCard,
  type TournamentView,
  type Ability,
  type AbilityArt,
  type AbilityStat,
  type BotLevel,
  type PresetFile,
  type PresetSummary,
  playerSubmitSchema,
} from '@fp/shared';
import { roundRobin, surveyAssign } from './schedule.ts';
import { BotBrain } from '../bots/BotBrain.ts';
import { botName, botPicks, type BotFighterFn } from '../bots/bots.ts';
import { loadPreset, makePresetFile, readPresetText, summary, type LoadedPreset, type PresetLibrary } from '../presets/presets.ts';
import { FightSim, TICK_MS, type SimHit } from '../fight/FightSim.ts';
import { LagTracker } from '../fight/lag.ts';
import { photoFromDataUrl, type FighterMakerFn } from '../fighters/FighterMaker.ts';
import { randomLook } from '../fighters/looks.ts';
import { cardFor, libraryKit, type DraftEntry } from '../abilities/library.ts';
import type { AbilityAI } from '../abilities/AbilityMaker.ts';
import { bankQuestions, madeUpAnswer, pickCategories, type SurveyQuestion } from '../survey/questionBank.ts';
import type { SurveyAI } from '../survey/SurveyWriter.ts';

/** What the author's phone shows while the AI is still making an answer up. */
export const MADE_UP_PLACEHOLDER = '🎲 The AI is making something up…';

/** One survey answer, kept for the ability rounds (stages 8 and 9). */
export interface SurveyStory {
  authorId: string;
  targetId: string;
  category: SurveyCategory;
  question: string;
  answer: string;
  /** Made up by the AI (or the backup list) instead of written by the author. */
  invented: boolean;
}

interface SurveyAnswer {
  text: string;
  invented: boolean;
  /** An invented answer the AI is still writing (text holds the backup until then). */
  pending: boolean;
  /** The AI has been asked for it already. */
  asked?: boolean;
}

export class GameError extends Error {}

export interface Timings {
  createMs: number;
  /** Once everyone's fighter is ready, a short pause so the last one gets seen before round 2. */
  createRevealMs: number;
  surveyPerQuestionMs: number;
  /** Round 2: longest wait for the AI's questions before the backup bank is used. */
  surveyQuestionWaitMs: number;
  draftMs: number;
  /** Round 3: longest wait for the AI's abilities before the hand-made library deals the rest. */
  draftAiWaitMs: number;
  /** How long fighters get to press Ready before a match starts anyway. */
  matchReadyMs: number;
  /** Fight time limit (after the countdown); when it runs out, more health left wins. */
  fightMs: number;
  /** The 3-2-1 countdown before inputs count. */
  fightIntroMs: number;
  betweenMatchesMs: number;
  /** Bot vs bot: how long the matchup shows before the fight starts by itself. */
  botMatchMs: number;
  /** A player who drops out of the lobby is removed after this long. */
  lobbyDisconnectGraceMs: number;
  /** Stage 12: the 3-2-1 after an unpause before the fight runs again (default RESUME_COUNTDOWN_MS). */
  resumeMs?: number;
}

export const DEFAULT_TIMINGS: Timings = {
  createMs: 180_000,
  createRevealMs: 6_000,
  surveyPerQuestionMs: 60_000,
  surveyQuestionWaitMs: 20_000,
  draftMs: 90_000,
  draftAiWaitMs: 150_000,
  matchReadyMs: 30_000,
  fightMs: 90_000,
  fightIntroMs: 3_000,
  betweenMatchesMs: 5_000,
  botMatchMs: 4_000,
  lobbyDisconnectGraceMs: 120_000,
};

export interface Player {
  id: string;
  name: string;
  color: string;
  sessionToken: string;
  joinedAt: number;
  connected: boolean;
  socketId: string | null;
  disconnectedAt: number | null;
  /** Their fighter (stage 6). Kept between games so "Keep my fighter" works. */
  look: FighterLook | null;
  /** What the AI saw in their photo ("a person in a red hoodie; Here for the snacks"), for the survey questions. */
  about: string;
  /** A lobby bot (stage 10) and its difficulty, or null for a person. */
  bot: BotLevel | null;
  /** The saved fighter played this game (stage 10): its look and abilities come from the save. */
  preset: LoadedPreset | null;
  /** Library id of the fighter this player saved this game (saving again updates it). */
  savedPresetId: number | null;
}

interface Match {
  a: string;
  b: string;
  status: MatchView['status'];
  ready: Set<string>;
  winnerId: string | null;
  hpLeft: { a: number; b: number } | null;
}

export interface GameSummary {
  roomCode: string;
  startedAt: number;
  endedAt: number;
  players: { id: string; name: string; bot?: BotLevel | null }[];
  standings: Standing[];
  /** How each drafted ability did (stage 10). */
  abilities?: AbilityStat[];
}

export interface RoomOptions {
  timings: Timings;
  random: () => number;
  /** Called (synchronously) whenever anything clients can see has changed. */
  onChange: (room: Room) => void;
  onGameEnd?: (summary: GameSummary) => void;
  /** A fight attack landed (the transport tells the victim's phone to vibrate). */
  onHit?: (hit: FightHit) => void;
  /** A new frame of the current fight for the big screen (30 per second). */
  onFrame?: (frame: FightFrame) => void;
  /** Turns a round 1 photo into a fighter (stage 6). Without it photos give random fighters. */
  makeFighter?: FighterMakerFn;
  /** Writes round 2 questions and made-up answers (stage 7). Without it the backup bank is used. */
  survey?: SurveyAI;
  /**
   * Deals one player's 5 draft cards with the abilities behind them. Default: a balanced kit
   * from the hand-made library (stage 8); stage 9 plugs the AI in here.
   */
  dealKit?: (playerId: string, random: () => number) => DraftEntry[];
  /** Makes abilities, icons and effect art with the AI (stage 9). Ignored when dealKit is given. */
  abilities?: AbilityAI;
  /** The host's saved fighters (stage 10). Without it nothing can be saved or loaded. */
  presets?: PresetLibrary;
  /** Invents a bot's fighter when the library is empty (stage 10). Without it bots get random fighters. */
  botFighter?: BotFighterFn;
  log?: (msg: string) => void;
}

export interface FightHit {
  attackerId: string;
  victimId: string;
  hit: HitEvent;
  /** Ability slot the attacker used (0-2), if any. */
  abilitySlot: number | null;
}

/** How often the fight loop wakes up to catch the simulation up with the clock. */
const LOOP_MS = 5;
/** Send a fight frame every this many ticks (1 = 60 frames a second). */
const FRAME_EVERY_TICKS = Math.max(1, Math.round(FIGHT_TICK_HZ / FIGHT_FRAME_HZ));
/** Counts every fight started on this server (see FightFrame.fightId). */
let fightCounter = 0;

export const newToken = () => randomBytes(18).toString('base64url');
const newPlayerId = () => 'p_' + randomBytes(5).toString('hex');

/**
 * One game room: players, the round-by-round state machine and the stub rounds.
 * Pure game logic, no sockets: the transport layer calls these methods and
 * broadcasts the views when onChange fires.
 */
export class Room {
  readonly hostToken: string;
  private recovery: { remaining: number | null; replay: boolean } | null = null;
  hostSocketId: string | null = null;
  hostDisconnectedAt: number | null = Date.now();
  readonly players = new Map<string, Player>();
  phase: Phase = 'lobby';
  deadline: number | null = null;
  lastActivity = Date.now();

  private timer: NodeJS.Timeout | null = null;
  private gameStartedAt = 0;
  private closed = false;

  // Round data, reset for every game.
  private createDone = new Set<string>();
  /** Round 1 progress per player, for their phone. */
  private createViews = new Map<string, CreateView>();
  /** Bumped for every photo, so a late answer for an old photo (or an old game) is ignored. */
  private createJobs = new Map<string, number>();
  private jobCounter = 0;
  /** Host's lobby setting: how spicy the survey gets. */
  spice: SpiceLevel = DEFAULT_SPICE;
  language: RoomLanguage = 'en';
  /** Advanced room settings (stage 11): which PC controls the PC play page may use. */
  controls: RoomControls = { ...DEFAULT_CONTROLS };
  /** Settings (stage 12): "Too fast for you buddy? (Enable Pause)". Off until the host switches it on. */
  pauseEnabled = false;
  /** Settings (ping): the most a fighter's presses are held back to even out lag (ms, 0 = off). */
  evenOutMs: EvenOutMs = DEFAULT_EVEN_OUT_MS;
  /** How each player's presses reach us (tunnel or same Wi-Fi), from the socket that sent them. */
  private via = new Map<string, 'tunnel' | 'direct'>();
  /**
   * Stage 12: the live fight is paused. by = the player who paused (null = the host), at = when.
   * resumeAt is set during the 3-2-1 after an unpause. The fight's clock (fightT0) and the round's
   * deadline are moved on by the paused time when it runs again, so nothing counts down meanwhile.
   */
  private paused: { by: string | null; at: number; resumeAt: number | null; deadlineLeft: number | null } | null = null;
  private resumeTimer: NodeJS.Timeout | null = null;
  /** PC play pages (stage 11): player → the socket of their /pc page (one per player, newest wins). */
  private pads = new Map<string, string>();
  /** Player → the socket their last fight input came from (the phone or the PC play page), to measure lag there. */
  private inputSockets = new Map<string, string>();
  /** Bumped for every game, so a late AI answer from an earlier game is ignored. */
  private gameNo = 0;
  /** Round 2: author → the friend they write about. */
  private surveyTargets = new Map<string, string>();
  /** Round 2: the questions about each friend (written by the AI during round 1, or from the bank). */
  private targetQuestions = new Map<string, { questions: SurveyQuestion[]; source: 'ai' | 'bank' }>();
  /** Question sets the AI is writing: friend → job number. */
  private questionJobs = new Map<string, number>();
  /** Bank questions given out this game, so two friends don't get the very same one. */
  private usedBank = new Set<string>();
  /** True at the start of round 2 while someone's questions are still being written. */
  private surveyWriting = false;
  /** Author → their answers (exists once their questions are in). */
  private surveyAnswers = new Map<string, (SurveyAnswer | null)[]>();
  /** "Make something up" answers the AI is writing. */
  private inventions = new Set<Promise<void>>();
  private draftCards = new Map<string, StubCard[]>();
  /** The real abilities behind each player's draft cards (stage 8: from the library; stage 9: the AI). */
  private draftAbilities = new Map<string, Ability[]>();
  private draftPicks = new Map<string, number[]>();
  /** Stage 9: each fighter's 5 abilities once made (by the AI, or the library when it failed). */
  private kits = new Map<string, { entries: DraftEntry[]; source: 'ai' | 'library' | 'preset' }>();
  /** Kits the AI is making: fighter → job number. */
  private kitJobs = new Map<string, number>();
  /** True in round 3 while someone's abilities are still being made. */
  private draftWriting = false;
  /** Ability art (icons, effect sprites) by art key. */
  private art = new Map<string, AbilityArt>();
  /** Bumped when art changes, so screens know to fetch it again. */
  private artVersion = 0;
  /** Fighters whose effect art has been asked for. */
  private effectsAsked = new Set<string>();
  private matches: Match[] = [];
  private currentMatch: number | null = null;
  private fight: FightSim | null = null;
  /** Server clock at sim tick 0 of the current fight. */
  private fightT0 = 0;
  private fightId = 0;
  private fightLoop: NodeJS.Timeout | null = null;
  private lastFrameTick = -1;
  /** Round trips to each phone, measured by the transport during matches. */
  readonly lag = new LagTracker();
  /** Which of their 3 abilities each player has used at least once this game. */
  private abilityUsed = new Map<string, boolean[]>();
  /** Stage 10: per drafted ability ("playerId:slot") how often it was used and how its fights went. */
  private abilityTally = new Map<string, { uses: number; fights: number; wins: number }>();
  /** Slots each fighter used in the current fight. */
  private fightUsed = new Map<string, Set<number>>();
  /** Lobby bots fighting in the current match. */
  private brains: BotBrain[] = [];

  constructor(
    readonly code: string,
    private readonly opts: RoomOptions,
    hostToken = newToken(),
  ) { this.hostToken = hostToken; }

  /**
   * Durable game state. An interrupted fight is replayed from this match's ready screen.
   * Network connections, running AI jobs and the live simulation are held in memory.
   */
  checkpoint() {
    return {
      version: 1 as const, code: this.code, hostToken: this.hostToken, phase: this.phase,
      gameNo: this.gameNo, gameStartedAt: this.gameStartedAt,
      replaying: this.recovery?.replay ?? false,
      remaining: this.recovery ? this.recovery.remaining : this.deadline === null ? null : Math.max(0, this.deadline - Date.now()),
      spice: this.spice, language: this.language, controls: this.controls, pauseEnabled: this.pauseEnabled, evenOutMs: this.evenOutMs,
      players: [...this.players.values()].map(({ socketId: _socket, connected: _connected, disconnectedAt: _away, ...player }) => player),
      createDone: [...this.createDone], createViews: [...this.createViews],
      surveyTargets: [...this.surveyTargets], targetQuestions: [...this.targetQuestions],
      usedBank: [...this.usedBank], surveyWriting: this.surveyWriting, surveyAnswers: [...this.surveyAnswers],
      draftCards: [...this.draftCards], draftAbilities: [...this.draftAbilities], draftPicks: [...this.draftPicks],
      kits: [...this.kits], draftWriting: this.draftWriting, art: [...this.art], artVersion: this.artVersion,
      matches: this.matches.map((match) => ({ ...match, ready: [...match.ready] })), currentMatch: this.currentMatch,
      abilityUsed: [...this.abilityUsed], abilityTally: [...this.abilityTally],
    };
  }

  /** The ID changes once per live match; its first checkpoint captures pre-fight ability use and totals. */
  get checkpointFightId(): number | null {
    return this.fight ? this.fightId : null;
  }

  restore(checkpoint: RoomCheckpoint): void {
    const now = Date.now();
    this.phase = checkpoint.phase;
    this.gameNo = checkpoint.gameNo;
    this.gameStartedAt = checkpoint.gameStartedAt;
    this.spice = checkpoint.spice;
    this.language = checkpoint.language;
    this.controls = checkpoint.controls;
    this.pauseEnabled = checkpoint.pauseEnabled;
    // Rooms saved before the ping setting existed get the default.
    this.evenOutMs = (EVEN_OUT_CHOICES as readonly number[]).includes(checkpoint.evenOutMs as number) ? checkpoint.evenOutMs : DEFAULT_EVEN_OUT_MS;
    for (const player of checkpoint.players) {
      this.players.set(player.id, { ...player, socketId: null, connected: false, disconnectedAt: player.bot ? null : now });
    }
    this.createDone = new Set(checkpoint.createDone);
    this.createViews = new Map(checkpoint.createViews.map(([id, view]) => [
      id, view.status === 'working' ? { ...view, status: 'idle', message: '' } : view,
    ]));
    this.surveyTargets = new Map(checkpoint.surveyTargets);
    this.targetQuestions = new Map(checkpoint.targetQuestions);
    this.usedBank = new Set(checkpoint.usedBank);
    this.surveyWriting = checkpoint.surveyWriting;
    this.surveyAnswers = new Map(checkpoint.surveyAnswers.map(([id, answers]) => [
      id, answers.map((answer) => answer && { ...answer, pending: false }),
    ]));
    this.draftCards = new Map(checkpoint.draftCards);
    this.draftAbilities = new Map(checkpoint.draftAbilities);
    this.draftPicks = new Map(checkpoint.draftPicks);
    this.kits = new Map(checkpoint.kits);
    this.draftWriting = checkpoint.draftWriting;
    this.art = new Map(checkpoint.art);
    this.artVersion = checkpoint.artVersion + 1;
    this.matches = checkpoint.matches.map((match) => ({ ...match, ready: new Set(match.ready) }));
    this.currentMatch = checkpoint.currentMatch;
    this.abilityUsed = new Map(checkpoint.abilityUsed);
    this.abilityTally = new Map(checkpoint.abilityTally);

    const match = this.current();
    const replay = match?.status === 'fighting' || checkpoint.replaying === true;
    if (match?.status === 'fighting') {
      match.status = 'waiting';
      match.ready.clear();
    }
    this.recovery = { remaining: checkpoint.remaining, replay };
  }

  private resumeCheckpoint(): void {
    const checkpoint = this.recovery;
    if (!checkpoint) return;
    this.recovery = null;
    if (checkpoint.replay) {
      this.readyBots();
      return;
    }
    if (checkpoint.remaining !== null) this.setDeadline(checkpoint.remaining);
    if (this.phase === 'create') {
      for (const player of this.players.values()) {
        if (!this.createDone.has(player.id) && player.bot) this.setupBot(player);
        if (this.createDone.has(player.id) && !this.targetQuestions.has(player.id)) this.prepareQuestions(player.id);
      }
      this.maybeFinishCreate();
    } else if (this.phase === 'survey' && this.surveyWriting) {
      this.fillMissingQuestions();
      this.assignQuestions();
    } else if (this.phase === 'draft' && this.draftWriting) {
      this.dealMissingKits();
      this.checkDraftDone();
    }
  }

  get awaitingRecovery(): boolean {
    return this.recovery !== null;
  }

  // -------------------------------------------------------------------------
  // Players
  // -------------------------------------------------------------------------

  addPlayer(name: string, color?: string): Player {
    this.assertOpen();
    if (this.phase !== 'lobby') throw new GameError('This game has already started. Wait for the next one!');
    if (this.players.size >= MAX_PLAYERS) throw new GameError(`The room is full (${MAX_PLAYERS} players max).`);
    const lower = name.toLowerCase();
    if ([...this.players.values()].some((p) => p.name.toLowerCase() === lower)) {
      throw new GameError('Someone in the room already has that name.');
    }
    const used = new Set([...this.players.values()].map((p) => p.color.toLowerCase()));
    const chosen =
      color && !used.has(color.toLowerCase())
        ? color
        : PLAYER_COLORS.find((c) => !used.has(c.toLowerCase()))!;
    const player: Player = {
      id: newPlayerId(),
      name,
      color: chosen,
      sessionToken: newToken(),
      joinedAt: Date.now(),
      connected: false,
      socketId: null,
      disconnectedAt: null,
      look: null,
      about: '',
      bot: null,
      preset: null,
      savedPresetId: null,
    };
    this.players.set(player.id, player);
    this.touch();
    return player;
  }

  /** "I need more friends...": a bot joins the lobby (counts toward the 8). */
  addBot(level: BotLevel): Player {
    const taken = new Set([...this.players.values()].map((p) => p.name.toLowerCase()));
    const bot = this.addPlayer(botName(taken, this.opts.random));
    bot.bot = level;
    bot.connected = true;
    this.touch();
    return bot;
  }

  private humans(): Player[] {
    return [...this.players.values()].filter((p) => !p.bot);
  }

  findBySession(token: string): Player | undefined {
    for (const p of this.players.values()) if (p.sessionToken === token) return p;
    return undefined;
  }

  /** Remove a player (lobby only: mid-game removal would break survey loops and brackets). */
  removePlayer(playerId: string): void {
    if (!this.players.has(playerId)) throw new GameError('No such player.');
    if (this.phase !== 'lobby') throw new GameError('Players can only be removed in the lobby.');
    this.players.delete(playerId);
    this.pads.delete(playerId);
    this.inputSockets.delete(playerId);
    this.touch();
  }

  bindSocket(playerId: string, socketId: string): void {
    const p = this.players.get(playerId);
    if (!p) return;
    p.socketId = socketId;
    p.connected = true;
    p.disconnectedAt = null;
    this.touch();
  }

  unbindSocket(playerId: string, socketId: string): void {
    const p = this.players.get(playerId);
    if (!p || p.socketId !== socketId) return; // an older socket closing after a resume
    p.socketId = null;
    p.connected = false;
    p.disconnectedAt = Date.now();
    this.fight?.releaseAll(playerId);
    this.touch();
  }

  /** A PC play page attached for this player. Returns the socket of the page it replaces, if any. */
  bindPad(playerId: string, socketId: string): string | null {
    if (!this.players.has(playerId)) return null;
    const old = this.pads.get(playerId) ?? null;
    this.pads.set(playerId, socketId);
    this.touch();
    return old !== socketId ? old : null;
  }

  unbindPad(playerId: string, socketId: string): void {
    if (this.pads.get(playerId) !== socketId) return;
    this.pads.delete(playerId);
    if (this.inputSockets.get(playerId) === socketId) this.inputSockets.delete(playerId);
    this.fight?.releaseAll(playerId);
    this.touch();
  }

  padSocket(playerId: string): string | null {
    return this.pads.get(playerId) ?? null;
  }

  /**
   * A press from the PC play page's gamepad or keyboard. Dropped when the room doesn't allow that
   * control (a release always goes through, so nothing stays held when the host switches it off).
   * It then counts exactly like a phone press, so the fight doesn't know the difference.
   */
  padInput(playerId: string, source: InputSource, button: FightButton, down: boolean, stamp?: number, socketId?: string): boolean {
    if (down && !this.controls[source]) return false;
    if (socketId) this.inputSockets.set(playerId, socketId);
    this.input(playerId, button, down, stamp);
    return true;
  }

  /** The phone sent a fight input: measure its lag again. */
  notePhoneInput(playerId: string, socketId: string): void {
    this.inputSockets.set(playerId, socketId);
  }

  /** The socket to measure this player's lag on: where their presses come from right now. */
  pingSocket(playerId: string): string | null {
    const p = this.players.get(playerId);
    const last = this.inputSockets.get(playerId);
    if (last && (last === p?.socketId || last === this.pads.get(playerId))) return last;
    return p?.socketId ?? this.pads.get(playerId) ?? null;
  }

  setHostSocket(socketId: string | null): void {
    this.hostSocketId = socketId;
    this.hostDisconnectedAt = socketId ? null : Date.now();
    if (socketId) this.resumeCheckpoint();
    this.touch();
  }

  /** VIP = longest-standing connected player (falls back to longest-standing player). */
  vipId(): string | null {
    const sorted = this.humans().sort((a, b) => a.joinedAt - b.joinedAt);
    return (sorted.find((p) => p.connected) ?? sorted[0])?.id ?? null;
  }

  /** Drop lobby players who have been gone too long. Returns true if anything changed. */
  pruneDisconnected(now = Date.now()): boolean {
    if (this.phase !== 'lobby' || this.recovery) return false;
    let changed = false;
    for (const p of [...this.players.values()]) {
      if (!p.connected && p.disconnectedAt && now - p.disconnectedAt > this.opts.timings.lobbyDisconnectGraceMs) {
        this.players.delete(p.id);
        changed = true;
      }
    }
    if (changed) this.touch();
    return changed;
  }

  hasAnyoneConnected(): boolean {
    return this.hostSocketId !== null || this.humans().some((p) => p.connected);
  }

  // -------------------------------------------------------------------------
  // Flow control
  // -------------------------------------------------------------------------

  start(): void {
    this.assertOpen();
    this.assertRecovered();
    if (this.phase !== 'lobby') throw new GameError('The game is already running.');
    if (this.players.size < MIN_PLAYERS) throw new GameError(`Need at least ${MIN_PLAYERS} players to start.`);
    this.gameStartedAt = Date.now();
    this.gameNo++;
    this.enterPhase('create');
  }

  /** Host skip: in the tournament it moves the current match on, otherwise ends the round. */
  skip(): void {
    this.assertOpen();
    if (this.phase === 'lobby') return this.start();
    if (this.phase === 'results') throw new GameError('The game is over. Start a new one instead.');
    if (this.phase === 'tournament') return this.stepMatch();
    this.finishPhase();
  }

  /** Back to the lobby with the same players for another game. */
  restart(): void {
    this.assertOpen();
    this.clearTimer();
    this.resetRoundData();
    this.phase = 'lobby';
    this.deadline = null;
    this.touch();
  }

  close(): void {
    this.clearTimer();
    this.stopFightLoop();
    this.dropPause();
    this.closed = true;
  }

  /** Host settings (lobby only, so a game's questions all use one spice level). */
  setSettings(raw: HostSettingsInput): void {
    this.assertOpen();
    const parsed = hostSettingsSchema.safeParse(raw);
    if (!parsed.success) throw new GameError('Unknown setting.');
    const { spice, gamepad, keyboard, pause, language, evenOut } = parsed.data;
    if (spice !== undefined && spice !== this.spice && this.phase !== 'lobby') throw new GameError('The roast level can only be changed in the lobby.');
    if (language !== undefined && language !== this.language && this.phase !== 'lobby') throw new GameError('The room language can only be changed in the lobby.');
    if (spice !== undefined) this.spice = spice;
    if (language !== undefined) this.language = language;
    // Advanced room settings work any time: a control switched off mid-fight lets go of what it held.
    if (gamepad !== undefined || keyboard !== undefined) {
      const before = this.controls;
      this.controls = { gamepad: gamepad ?? before.gamepad, keyboard: keyboard ?? before.keyboard };
      const turnedOff = (before.gamepad && !this.controls.gamepad) || (before.keyboard && !this.controls.keyboard);
      if (turnedOff && this.fight) for (const id of this.pads.keys()) this.fight.side(id) && this.fight.releaseAll(id);
    }
    // Ping setting: works any time, from the next press on.
    if (evenOut !== undefined) this.evenOutMs = evenOut;
    if (pause !== undefined) {
      this.pauseEnabled = pause;
      // Switched off while a fight is paused: it goes on (after the 3-2-1).
      if (!pause && this.paused && this.paused.resumeAt === null) this.startResume();
    }
    this.touch();
  }

  // -------------------------------------------------------------------------
  // Stage 12: pause
  // -------------------------------------------------------------------------

  get isPaused(): boolean {
    return this.paused !== null;
  }

  /** Can the live fight be paused right now? (Not during the KO slow motion: it's over anyway.) */
  private pausable(): boolean {
    const m = this.current();
    return this.phase === 'tournament' && !!this.fight && m?.status === 'fighting' && !this.fight.over && !this.fight.decided;
  }

  /**
   * Pause (on) or unpause (off) the live fight. by = a player id, or null for the host.
   * Any player may pause when the room allows it; only the one who paused or the host unpauses.
   * Pausing again during the 3-2-1 stops the countdown.
   */
  setPause(by: string | null, on: boolean): void {
    this.assertOpen();
    if (by !== null && !this.players.has(by)) throw new GameError('You are not in this room.');
    if (on) {
      if (!this.pauseEnabled) throw new GameError('Pausing is off in this room. The host can switch it on in Settings.');
      if (this.paused) {
        if (this.paused.resumeAt === null) return;
        // Stopped the 3-2-1: paused again, by whoever pressed it now.
        this.clearResumeTimer();
        this.paused.resumeAt = null;
        this.paused.by = by;
        this.touch();
        return;
      }
      if (!this.pausable()) throw new GameError('There is no fight to pause right now.');
      this.stopFightLoop();
      // Everyone lets go: nothing stays held through the pause.
      this.paused = { by, at: Date.now(), resumeAt: null, deadlineLeft: this.deadline === null ? null : Math.max(0, this.deadline - Date.now()) };
      const f = this.fight!;
      f.releaseAll(f.a.id);
      f.releaseAll(f.b.id);
      this.deadline = null;
      this.touch();
      return;
    }
    if (!this.paused) return;
    if (this.paused.resumeAt !== null) return;
    if (by !== null && by !== this.paused.by) {
      const who = this.paused.by === null ? 'the host' : (this.players.get(this.paused.by)?.name ?? 'whoever paused');
      throw new GameError(`Only ${who} or the host can unpause.`);
    }
    this.startResume();
  }

  /** The 3-2-1 after an unpause, then the fight runs again. */
  private startResume(): void {
    if (!this.paused) return;
    const ms = this.opts.timings.resumeMs ?? RESUME_COUNTDOWN_MS;
    this.paused.resumeAt = Date.now() + ms;
    this.clearResumeTimer();
    if (ms <= 0) return this.resumeNow();
    this.resumeTimer = setTimeout(() => this.resumeNow(), ms);
    this.resumeTimer.unref?.();
    this.touch();
  }

  private resumeNow(): void {
    this.clearResumeTimer();
    const p = this.paused;
    if (!p || this.closed) return;
    this.paused = null;
    if (!this.fight) return this.touch();
    const now = Date.now();
    const gap = now - p.at;
    // The fight's clock skips the paused time: cooldowns, statuses and the round clock carry on where they were.
    this.fightT0 += gap;
    this.deadline = p.deadlineLeft === null ? null : now + p.deadlineLeft;
    this.lastFrameTick = -1;
    this.stopFightLoop();
    this.fightLoop = setInterval(() => this.runFight(), LOOP_MS);
    this.fightLoop.unref?.();
    this.touch();
    this.runFight();
  }

  private clearResumeTimer(): void {
    if (this.resumeTimer) clearTimeout(this.resumeTimer);
    this.resumeTimer = null;
  }

  /** The fight ended (or the game moved on) while paused: forget the pause. */
  private dropPause(): void {
    this.clearResumeTimer();
    this.paused = null;
  }

  /** What the pause screens show: everyone's abilities as far as they're known. */
  private pauseView(): PauseView | null {
    const p = this.paused;
    if (!p) return null;
    const m = this.current();
    const fighting = new Set(m ? [m.a, m.b] : []);
    const ids = [...this.players.values()].sort((a, b) => a.joinedAt - b.joinedAt).map((x) => x.id);
    ids.sort((a, b) => Number(fighting.has(b)) - Number(fighting.has(a)));
    const fighters: PausedFighter[] = ids.map((id) => {
      const picks = this.draftPicks.get(id) ?? [];
      const cards = this.draftCards.get(id) ?? [];
      const used = this.abilityUsed.get(id) ?? [];
      const known: KnownAbility[] = [];
      picks.forEach((i, slot) => {
        const c = cards[i];
        if (!c || !used[slot]) return;
        known.push({ name: c.name, type: c.type, activation: c.activation ?? 'tap', cooldown: c.cooldown, description: c.description, icon: c.icon ?? null });
      });
      return { playerId: id, fighting: fighting.has(id), known, hidden: Math.max(0, picks.length - known.length) };
    });
    return { byId: p.by, at: p.at, resumeAt: p.resumeAt, fighters };
  }

  get isClosed(): boolean {
    return this.closed;
  }

  submit(playerId: string, raw: PlayerSubmitInput): void {
    this.assertOpen();
    this.assertRecovered();
    const player = this.players.get(playerId);
    if (!player) throw new GameError('You are not in this room.');
    const parsed = playerSubmitSchema.safeParse(raw);
    if (!parsed.success) throw new GameError(parsed.error.issues[0]?.message ?? 'Invalid submission.');
    const input = parsed.data;
    if (input.phase !== this.phase) throw new GameError(`That was for the ${input.phase} round, but we are in ${this.phase}.`);

    switch (input.phase) {
      case 'create':
        this.submitCreate(player, input.data);
        break;
      case 'survey': {
        const answers = this.surveyAnswers.get(playerId);
        if (!answers) throw new GameError('Your questions are still being written. Hang on!');
        const i = input.data.questionIndex;
        if (i >= answers.length) throw new GameError('No such question.');
        const text = input.data.answer.trim();
        answers[i] = input.data.madeUp || !text ? this.madeUp(playerId, i) : { text, invented: false, pending: false };
        // "Make something up" asks the AI straight away, so the author sees what it wrote on their phone.
        if (input.data.madeUp || answers.every((a) => a !== null)) this.inventFor(playerId);
        this.maybeStartKits();
        break;
      }
      case 'draft': {
        const cards = this.draftCards.get(playerId);
        if (!cards) throw new GameError('Your abilities are still being made. Hang on!');
        if (input.data.picks.some((i) => i >= cards.length)) throw new GameError('No such card.');
        if (this.draftPicks.has(playerId)) throw new GameError('Your picks are locked in.');
        this.draftPicks.set(playerId, [...input.data.picks]);
        this.startEffects(playerId);
        break;
      }
      case 'tournament': {
        const m = this.current();
        if (!m || (m.a !== playerId && m.b !== playerId)) throw new GameError("You're not in the current match.");
        if (m.status !== 'waiting') throw new GameError('The match has already started.');
        m.ready.add(playerId);
        if (m.ready.has(m.a) && m.ready.has(m.b)) {
          this.beginFight();
          return;
        }
        break;
      }
    }
    this.touch();
    if (this.phase === 'create') this.maybeFinishCreate();
    else if (this.phase !== 'tournament' && this.everyoneDone()) this.finishPhase();
  }

  // -------------------------------------------------------------------------
  // Round 1: fighters from photos (stage 6)
  // -------------------------------------------------------------------------

  private submitCreate(player: Player, data: CreateSubmission): void {
    const id = player.id;
    const view = this.createViews.get(id);
    if (data.kind === 'preset' || data.kind === 'file') return this.loadSaved(player, data);
    // Anything else means a new fighter with abilities from the survey.
    if (player.preset) this.dropPreset(player);
    if (data.kind === 'keep') {
      if (!player.look) throw new GameError("You don't have a fighter to keep yet.");
      this.createJobs.delete(id);
      this.setCreateView(id, { status: 'ready', message: 'Same fighter as last game.', subject: view?.subject ?? '', vibe: view?.vibe ?? '' });
      this.createDone.add(id);
      this.prepareQuestions(id);
      return;
    }
    if (data.kind === 'random' || data.kind === 'stub') {
      this.createJobs.delete(id);
      player.look = randomLook(id + ':' + Date.now() + ':' + this.opts.random(), player.color);
      player.about = '';
      this.setCreateView(id, { status: 'ready', message: 'A mystery fighter it is!', subject: '', vibe: '' });
      this.createDone.add(id);
      this.prepareQuestions(id);
      return;
    }
    if (view?.status === 'working') throw new GameError('Still drawing your last photo. Hang on!');
    let photo;
    try {
      photo = photoFromDataUrl(data.image);
    } catch {
      throw new GameError('That is not a photo.');
    }
    const maker = this.opts.makeFighter;
    if (!maker) {
      player.look = randomLook(id + ':' + Date.now(), player.color);
      player.about = '';
      this.setCreateView(id, { status: 'ready', message: 'The AI is switched off, so you got a mystery fighter.', subject: '', vibe: '' });
      this.createDone.add(id);
      this.prepareQuestions(id);
      return;
    }
    const job = ++this.jobCounter;
    this.createJobs.set(id, job);
    this.createDone.delete(id);
    this.setCreateView(id, { status: 'working', message: 'Sending your photo to the AI…', subject: '', vibe: '' });
    const current = () => !this.closed && this.createJobs.get(id) === job && this.players.has(id);
    const progress = (message: string) => {
      if (!current() || this.phase !== 'create') return;
      this.setCreateView(id, { ...this.createViews.get(id)!, message });
      this.touch();
    };
    maker({ photo, playerName: player.name, seed: id + ':' + job, color: player.color, language: this.language }, progress)
      .catch((e: Error): Awaited<ReturnType<FighterMakerFn>> => {
        this.opts.log?.(`Fighter for ${player.name} failed: ${e.message}`);
        return { ok: true, look: randomLook(id + ':' + job, player.color), subject: '', vibe: 'Something went wrong, so you got a mystery fighter.', source: 'random' };
      })
      .then((res) => {
        if (!current()) return;
        this.createJobs.delete(id);
        if (!res.ok) {
          this.setCreateView(id, { status: 'rejected', message: res.reason, subject: '', vibe: '' });
        } else {
          player.look = res.look;
          player.about = res.subject ? [res.subject, res.source !== 'random' ? res.vibe : ''].filter(Boolean).join('; ') : '';
          this.setCreateView(id, { status: 'ready', message: res.source === 'ai' ? 'Your fighter is ready!' : res.vibe, subject: res.subject, vibe: res.vibe });
          if (this.phase === 'create') {
            this.createDone.add(id);
            this.prepareQuestions(id);
          }
        }
        this.touch();
        if (this.phase === 'create') this.maybeFinishCreate();
      });
  }

  /** Round 1: play a saved fighter (from the library, or a file from an earlier game). */
  private loadSaved(player: Player, data: Extract<CreateSubmission, { kind: 'preset' | 'file' }>): void {
    const lib = this.opts.presets;
    let loaded: LoadedPreset;
    if (data.kind === 'preset') {
      if (!lib) throw new GameError('This host has no saved fighters.');
      const holder = [...this.players.values()].find((p) => p.id !== player.id && p.preset?.id === data.id);
      // A bot hands it over and gets another fighter; a person keeps it.
      if (holder && !holder.bot) throw new GameError('Someone else is playing that fighter already.');
      const file = lib.get(data.id);
      if (!file) throw new GameError('That saved fighter is gone.');
      loaded = loadPreset(file, data.id);
    } else {
      let file: PresetFile;
      try {
        file = readPresetText(data.file);
      } catch (e) {
        throw new GameError(`Can't load that: ${(e as Error).message}.`);
      }
      // Into the host's library too, so it can be picked again (and by bots).
      loaded = loadPreset(file, lib ? lib.put(file) : null);
    }
    this.createJobs.delete(player.id);
    this.applyPreset(player, loaded);
    this.setCreateView(player.id, { status: 'ready', message: `${loaded.file.name} is back!`, subject: '', vibe: '' });
    this.createDone.add(player.id);
    for (const bot of [...this.players.values()]) {
      if (bot.bot && bot.preset && bot.preset.id === loaded.id) {
        this.dropPreset(bot);
        this.createDone.delete(bot.id);
        const taken = new Set([...this.players.values()].filter((p) => p.id !== bot.id).map((p) => p.name.toLowerCase()));
        bot.name = botName(taken, this.opts.random);
        this.setupBot(bot);
      }
    }
  }

  private presetTaken(presetId: number, exceptId: string): boolean {
    return [...this.players.values()].some((p) => p.id !== exceptId && p.preset?.id === presetId);
  }

  /** A saved fighter's look and its 5 abilities (with their art) for this game. */
  private applyPreset(player: Player, loaded: LoadedPreset): void {
    const id = player.id;
    player.preset = loaded;
    player.look = loaded.file.look;
    player.about = loaded.file.about;
    // Nobody writes about a saved fighter, so drop any questions already being written.
    this.questionJobs.delete(id);
    this.targetQuestions.delete(id);
    this.kitJobs.delete(id);
    this.kits.set(id, { entries: loaded.entries, source: 'preset' });
    loaded.file.abilities.forEach((a, i) => this.setArt(this.artKey(id, i), { icon: a.icon, thing: a.thing, impact: a.impact }));
  }

  private dropPreset(player: Player): void {
    player.preset = null;
    if (this.kits.get(player.id)?.source === 'preset') this.kits.delete(player.id);
  }

  /** Who gets asked about in round 2: people playing a new fighter (not bots, not saved fighters). */
  private isSurveyTarget(id: string): boolean {
    const p = this.players.get(id);
    return !!p && !p.bot && !p.preset;
  }

  /** Round 1 for a bot: a saved fighter from the library, else an invented one. */
  private setupBot(bot: Player): void {
    const id = bot.id;
    const lib = this.opts.presets;
    // Never someone's own saved fighter (same name as a person in the room), never one in use.
    const people = new Set(this.humans().map((p) => p.name.toLowerCase()));
    const free = (lib?.list() ?? []).filter((x) => !this.presetTaken(x.id, id) && !people.has(x.file.name.toLowerCase()));
    if (free.length) {
      const pick = free[Math.floor(this.opts.random() * free.length)]!;
      this.applyPreset(bot, loadPreset(pick.file, pick.id));
      // "Robo-Misha": the bot takes the saved fighter's name when it's free.
      const name = `Robo-${pick.file.name}`.slice(0, 16);
      if (![...this.players.values()].some((p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase())) bot.name = name;
      this.createDone.add(id);
      this.kitArrived(id);
      return;
    }
    const maker = this.opts.botFighter;
    const fallback = () => randomLook(`${id}:${this.gameNo}:${this.opts.random()}`, bot.color);
    if (!maker) {
      bot.look = fallback();
      bot.about = '';
      this.createDone.add(id);
      return;
    }
    const job = ++this.jobCounter;
    const game = this.gameNo;
    this.createJobs.set(id, job);
    maker(bot.name, `${id}:${job}`, bot.color, this.opts.random, this.language)
      .catch((e: Error) => {
        this.opts.log?.(`Fighter for bot ${bot.name} failed: ${e.message}`);
        return { look: fallback(), about: '' };
      })
      .then((res) => {
        if (this.closed || this.gameNo !== game || this.createJobs.get(id) !== job || !this.players.has(id)) return;
        this.createJobs.delete(id);
        bot.look = res.look;
        bot.about = res.about;
        if (this.phase === 'create') this.createDone.add(id);
        // Its abilities come from its character alone, so they can start right away.
        if (this.opts.abilities && !this.opts.dealKit && !this.kits.has(id) && !this.kitJobs.has(id)) this.startKit(id);
        this.touch();
        if (this.phase === 'create') this.maybeFinishCreate();
      });
  }

  /** Everyone has a fighter: show them off for a moment, then on to round 2. */
  private maybeFinishCreate(): void {
    if (!this.everyoneDone()) return;
    const reveal = this.opts.timings.createRevealMs;
    if (reveal <= 0) return this.finishPhase();
    if (this.deadline === null || this.deadline - Date.now() > reveal) {
      this.setDeadline(reveal);
      this.touch();
    }
  }

  private setCreateView(id: string, v: Omit<CreateView, 'submitted'>): void {
    this.createViews.set(id, { submitted: false, ...v });
  }

  private createView(id: string): CreateView {
    const v = this.createViews.get(id) ?? { submitted: false, status: 'idle', message: '', subject: '', vibe: '' };
    return { ...v, submitted: this.createDone.has(id) };
  }

  // -------------------------------------------------------------------------
  // Round 2: roast survey (stage 7)
  // -------------------------------------------------------------------------

  /**
   * Starts writing the questions about one friend. Called as soon as their fighter is ready in
   * round 1 (so the questions are usually waiting when round 2 starts), and at the start of round 2
   * for anyone still missing. Without the AI, the backup bank answers at once.
   */
  private prepareQuestions(targetId: string): void {
    if (this.phase !== 'create' && this.phase !== 'survey') return;
    if (this.phase === 'survey' && this.targetQuestions.has(targetId)) return;
    const player = this.players.get(targetId);
    if (!player || !this.isSurveyTarget(targetId)) return;
    // Alone with bots: nobody would write about them, so round 2 is skipped.
    if (this.humans().length < 2) return;
    const categories = pickCategories(this.spice, this.opts.random);
    const ai = this.opts.survey;
    if (!ai) return this.useBank(targetId, categories);
    const job = ++this.jobCounter;
    const game = this.gameNo;
    this.questionJobs.set(targetId, job);
    const current = () => !this.closed && this.gameNo === game && this.questionJobs.get(targetId) === job;
    ai.writeQuestions({ name: player.name, about: player.about, spice: this.spice, language: this.language, categories })
      .then((questions) => {
        if (!current()) return;
        this.questionJobs.delete(targetId);
        // Once round 2 handed out backup questions for this friend, a late answer is not used.
        if (this.phase === 'survey' && this.targetQuestions.has(targetId)) return;
        if (this.phase !== 'create' && this.phase !== 'survey') return;
        this.targetQuestions.set(targetId, { questions, source: 'ai' });
        if (this.phase === 'survey') {
          this.assignQuestions();
          this.touch();
        }
      })
      .catch((e: Error) => {
        if (!current()) return;
        this.questionJobs.delete(targetId);
        this.opts.log?.(`Survey questions about ${player.name}: using the backup bank (${e.message.slice(0, 300)})`);
        if (this.phase === 'create' || (this.phase === 'survey' && !this.targetQuestions.has(targetId))) {
          this.useBank(targetId, categories);
          if (this.phase === 'survey') {
            this.assignQuestions();
            this.touch();
          }
        }
      });
  }

  private useBank(targetId: string, categories = pickCategories(this.spice, this.opts.random)): void {
    const name = this.players.get(targetId)?.name ?? 'your friend';
    this.questionJobs.delete(targetId);
    this.targetQuestions.set(targetId, { questions: bankQuestions(name, categories, this.spice, this.opts.random, this.usedBank, this.language), source: 'bank' });
  }

  /** Gives each author their questions once the set about their friend is in. */
  private assignQuestions(): void {
    for (const [author, target] of this.surveyTargets) {
      const set = this.targetQuestions.get(target);
      if (set && !this.surveyAnswers.has(author)) this.surveyAnswers.set(author, set.questions.map(() => null));
    }
    if (this.surveyWriting && this.surveyAnswers.size === this.surveyTargets.size) this.startAnswering();
  }

  /** Everyone has questions: the answer clock starts. */
  private startAnswering(): void {
    this.surveyWriting = false;
    this.setDeadline(this.opts.timings.surveyPerQuestionMs * SURVEY_QUESTIONS_PER_PLAYER);
  }

  /** Waited long enough for the AI: everyone still missing questions gets the backup bank. */
  private fillMissingQuestions(): void {
    for (const target of this.surveyTargets.values()) {
      if (!this.targetQuestions.has(target)) this.useBank(target);
    }
  }

  private questionsFor(authorId: string): SurveyQuestion[] {
    const target = this.surveyTargets.get(authorId);
    return (target && this.targetQuestions.get(target)?.questions) || [];
  }

  /** A "Make something up" (or blank, or timed-out) answer: the backup now, the AI's version later. */
  private madeUp(authorId: string, index: number): SurveyAnswer {
    const q = this.questionsFor(authorId)[index];
    return { text: madeUpAnswer(q?.category ?? 'habit', this.opts.random, this.usedBank, this.language), invented: true, pending: !!this.opts.survey };
  }

  /** Asks the AI to invent every pending answer of one author, in one call. */
  private inventFor(authorId: string): void {
    const ai = this.opts.survey;
    const answers = this.surveyAnswers.get(authorId);
    const targetId = this.surveyTargets.get(authorId);
    const target = targetId ? this.players.get(targetId) : undefined;
    if (!ai || !answers || !target) return;
    const questions = this.questionsFor(authorId);
    const todo = answers.flatMap((a, index) => (a?.pending && !a.asked ? [{ index, category: questions[index]!.category, text: questions[index]!.text }] : []));
    if (!todo.length) return;
    for (const { index } of todo) answers[index]!.asked = true;
    const game = this.gameNo;
    const job = ai
      .inventAnswers({ name: target.name, about: target.about, spice: this.spice, language: this.language, questions: todo })
      .then((made) => {
        if (this.gameNo !== game) return;
        for (const { index } of todo) {
          const a = answers[index];
          const text = made.get(index);
          if (a?.pending && text) answers[index] = { text, invented: true, pending: false };
        }
      })
      .catch((e: Error) => this.opts.log?.(`Made-up answers about ${target.name}: using the backup list (${e.message.slice(0, 300)})`))
      .finally(() => {
        // Whatever happened, the backup text stands now.
        for (const { index } of todo) {
          const a = answers[index];
          if (a?.pending) answers[index] = { ...a, pending: false };
        }
        this.inventions.delete(job);
        if (this.gameNo === game && !this.closed) {
          this.maybeStartKits();
          this.touch();
        }
      });
    this.inventions.add(job);
  }

  /** Resolves once every made-up answer is written (the ability rounds wait for this). */
  async surveyStoriesReady(): Promise<void> {
    while (this.inventions.size) await Promise.allSettled([...this.inventions]);
  }

  /**
   * Round 2's answers, for the ability rounds (stages 8 and 9): every story about one friend, or
   * about everyone. Kept until the next game starts.
   */
  surveyStories(targetId?: string): SurveyStory[] {
    const out: SurveyStory[] = [];
    for (const [authorId, answers] of this.surveyAnswers) {
      const t = this.surveyTargets.get(authorId)!;
      if (targetId && t !== targetId) continue;
      const qs = this.questionsFor(authorId);
      answers.forEach((a, i) => {
        if (a) out.push({ authorId, targetId: t, category: qs[i]!.category, question: qs[i]!.text, answer: a.text, invented: a.invented });
      });
    }
    return out;
  }

  /**
   * A gamepad press or release from a fighter in the current match. Ignored otherwise.
   * It lands in the simulation a little later, so both fighters' presses take equally long.
   * `stamp` is when the finger moved on the server's clock, if the phone sent it.
   */
  input(playerId: string, button: FightButton, down: boolean, stamp?: number, now = Date.now()): void {
    if (this.closed || this.phase !== 'tournament' || !this.fight) return;
    if (this.current()?.status !== 'fighting' || this.paused) return;
    const me = this.fight.side(playerId);
    if (!me) return;
    const foe = this.fight.foe(me);
    const at = this.lag.applyAt(playerId, foe.id, now, stamp, this.evenOutMs);
    this.fight.queueInput(playerId, button, down, (at - this.fightT0) / TICK_MS);
    // Run the loop now in case this press is due already (keeps the delay as small as possible).
    this.runFight();
  }

  releaseAll(playerId: string): void {
    if (!this.fight?.side(playerId)) return;
    this.fight.releaseAll(playerId);
  }

  /** The transport measured a round trip to this player's phone. */
  notePing(playerId: string, rttMs: number, via?: 'tunnel' | 'direct'): void {
    if (via) this.via.set(playerId, via);
    const before = this.lag.ping(playerId);
    this.lag.addSample(playerId, rttMs);
    const after = this.lag.ping(playerId);
    // Phones show their ping during a fight; only resend when it moved noticeably.
    if (this.fight && (before === null || Math.abs((after ?? 0) - before) >= 5)) this.touch();
  }

  /** Ping breakdown for one fighter on the big screen: round trip, added delay, and the road. */
  private netOf(playerId: string, foeId: string) {
    return {
      ping: this.lag.ping(playerId),
      delay: this.lag.extraDelay(playerId, foeId, this.evenOutMs),
      via: this.via.get(playerId) ?? null,
    };
  }

  /** Players whose phones should be pinged now: the two fighters of the current match. */
  pingTargets(): string[] {
    if (this.phase !== 'tournament') return [];
    const m = this.current();
    return m && m.status !== 'done' ? [m.a, m.b] : [];
  }

  /** The 3 abilities a player drafted (available from the tournament on). */
  kit(playerId: string): KitAbility[] | null {
    const picks = this.draftPicks.get(playerId);
    const cards = this.draftCards.get(playerId);
    if (!picks || !cards) return null;
    const used = this.abilityUsed.get(playerId) ?? [];
    return picks.map((i, slot) => {
      const c = cards[i]!;
      return {
        name: c.name,
        type: c.type,
        cooldown: c.cooldown,
        hint: c.hint,
        used: !!used[slot],
        description: used[slot] ? c.description : null,
        activation: c.activation ?? 'tap',
        icon: c.icon ?? null,
        story: used[slot] ? (c.story ?? null) : null,
      };
    });
  }

  /** The 3 drafted abilities a fighter takes into a fight. */
  kitAbilities(playerId: string): Ability[] {
    const picks = this.draftPicks.get(playerId);
    const abilities = this.draftAbilities.get(playerId);
    if (!picks || !abilities) return [];
    return picks.map((i) => abilities[i]!).filter(Boolean);
  }

  // -------------------------------------------------------------------------
  // Round 3: abilities from the stories (stage 9)
  // -------------------------------------------------------------------------

  /**
   * Starts the AI on a fighter's abilities as soon as every story about them is final (all 4
   * answers in and no made-up answer still being written), often while others still answer.
   */
  private maybeStartKits(): void {
    if (!this.opts.abilities || this.opts.dealKit) return;
    if (this.phase !== 'survey' && this.phase !== 'draft') return;
    // A fighter's kit starts once every story about them is final (they can have several writers).
    const writers = new Map<string, string[]>();
    for (const [author, target] of this.surveyTargets) writers.set(target, [...(writers.get(target) ?? []), author]);
    for (const [target, authors] of writers) {
      if (this.kits.has(target) || this.kitJobs.has(target)) continue;
      const final = authors.every((a) => {
        const answers = this.surveyAnswers.get(a);
        return !!answers && answers.every((x) => x !== null && !x.pending);
      });
      if (final) this.startKit(target);
    }
    // Nobody wrote about this fighter (e.g. round 2 skipped before questions arrived): stories are made up.
    if (this.phase === 'draft') {
      const written = new Set(this.surveyTargets.values());
      for (const id of this.players.keys()) if (!written.has(id) && !this.kits.has(id) && !this.kitJobs.has(id)) this.startKit(id);
    }
  }

  private startKit(targetId: string): void {
    const ai = this.opts.abilities;
    const p = this.players.get(targetId);
    if (!ai || !p) return;
    const job = ++this.jobCounter;
    const game = this.gameNo;
    this.kitJobs.set(targetId, job);
    const stories = this.surveyStories(targetId).map((s) => ({
      question: s.question,
      answer: s.answer,
      invented: s.invented,
      by: this.players.get(s.authorId)?.name ?? 'a friend',
    }));
    const stale = () => this.gameNo !== game || this.closed || this.kitJobs.get(targetId) !== job;
    ai.makeKit({ name: p.name, about: p.about, signature: p.look?.signature ?? '', spice: this.spice, language: this.language, stories, random: this.opts.random })
      .then((entries) => {
        if (!stale()) this.kits.set(targetId, { entries, source: 'ai' });
      })
      .catch((e: Error) => {
        if (stale()) return;
        this.opts.log?.(`Abilities for ${p.name}: using the hand-made library (${e.message.slice(0, 300)})`);
        this.kits.set(targetId, { entries: libraryKit(this.opts.random, DRAFT_OFFERED, this.language), source: 'library' });
      })
      .finally(() => {
        if (stale()) return;
        this.kitJobs.delete(targetId);
        this.kitArrived(targetId);
      });
  }

  /** A kit is ready: draw its icons, and deal it if the draft is on. */
  private kitArrived(id: string): void {
    const kit = this.kits.get(id);
    if (!kit) return;
    // A saved fighter brings its icons; only draw them if it was saved before they arrived.
    if (kit.source !== 'preset' || kit.entries.some((_, i) => !this.art.get(this.artKey(id, i))?.icon)) this.drawIcons(id);
    if (this.phase === 'draft' && !this.draftCards.has(id)) {
      this.dealCards(id);
      this.checkDraftWriting();
      this.checkDraftDone();
    }
    this.touch();
  }

  /** The art key of a fighter's card i in this game. */
  private artKey(id: string, i: number): string {
    return `g${this.gameNo}-${id}-${i}`;
  }

  /** Puts a ready kit on the fighter's draft cards. */
  private dealCards(id: string): void {
    const kit = this.kits.get(id);
    if (!kit) return;
    const abilities = kit.entries.map((k, i) => ({ ...k.ability, art: this.artKey(id, i) }));
    this.draftAbilities.set(id, abilities);
    this.draftCards.set(
      id,
      kit.entries.map((k, i) => ({ ...k.card, description: kit.source === 'preset' && this.language === 'ru' ? cardFor(k.ability, i, this.language).description : k.card.description, icon: this.art.get(this.artKey(id, i))?.icon ?? null, story: k.ability.story ?? null })),
    );
    // Bots pick as soon as they see their cards.
    const bot = this.players.get(id)?.bot;
    if (bot && this.phase === 'draft' && !this.draftPicks.has(id)) {
      this.draftPicks.set(id, botPicks(bot, kit.entries, this.opts.random));
      this.startEffects(id);
    }
  }

  /** Round 3 ends as soon as everyone has picked (bots pick at once). */
  private checkDraftDone(): void {
    if (this.phase === 'draft' && !this.draftWriting && this.everyoneDone()) this.finishPhase();
  }

  /** Anyone still waiting on the AI gets a library kit (draft wait over, or round skipped). */
  private dealMissingKits(): void {
    for (const id of this.players.keys()) {
      if (this.draftCards.has(id)) continue;
      if (!this.kits.has(id)) {
        this.kitJobs.delete(id);
        this.kits.set(id, { entries: libraryKit(this.opts.random, DRAFT_OFFERED, this.language), source: 'library' });
        this.drawIcons(id);
      }
      this.dealCards(id);
    }
    this.checkDraftWriting();
  }

  /** Once every fighter has cards, the picking clock starts. */
  private checkDraftWriting(): void {
    if (this.phase !== 'draft' || !this.draftWriting) return;
    if ([...this.players.keys()].every((id) => this.draftCards.has(id))) {
      this.draftWriting = false;
      this.setDeadline(this.opts.timings.draftMs);
    }
  }

  private setArt(key: string, part: Partial<AbilityArt>): void {
    const old = this.art.get(key) ?? { icon: null, thing: null, impact: null };
    this.art.set(key, { ...old, ...part });
    this.artVersion++;
  }

  /** Asks the AI for a kit's 5 icons (phones show emoji until they arrive). */
  private drawIcons(id: string): void {
    const ai = this.opts.abilities;
    const kit = this.kits.get(id);
    if (!ai || !kit) return;
    const game = this.gameNo;
    const entries = kit.entries;
    ai.drawIcons(entries.map((k) => k.ability))
      .then((icons) => {
        if (this.gameNo !== game || this.closed || this.kits.get(id)?.entries !== entries) return;
        icons.forEach((icon, i) => this.setArt(this.artKey(id, i), { icon }));
        const cards = this.draftCards.get(id);
        if (cards) this.draftCards.set(id, cards.map((c, i) => ({ ...c, icon: icons[i] ?? c.icon ?? null })));
        this.refreshSaved(id);
        this.touch();
      })
      .catch((e: Error) => this.opts.log?.(`Icons for ${this.players.get(id)?.name ?? id}: none (${e.message.slice(0, 300)})`));
  }

  /** After the picks: the AI draws effect sprites for the 3 abilities (fights use plain visuals until then). */
  private startEffects(id: string): void {
    const ai = this.opts.abilities;
    const picks = this.draftPicks.get(id);
    const abilities = this.draftAbilities.get(id);
    if (!ai || !picks || !abilities || this.effectsAsked.has(id)) return;
    this.effectsAsked.add(id);
    const game = this.gameNo;
    const chosen = picks.map((i) => abilities[i]!).filter(Boolean);
    // A saved fighter brings its art along; only draw what it never had.
    if (chosen.every((a) => a.art && (this.art.get(a.art)?.thing || this.art.get(a.art)?.impact))) return;
    ai.drawEffects(chosen)
      .then((sprites) => {
        if (this.gameNo !== game || this.closed) return;
        chosen.forEach((a, i) => a.art && sprites[i] && this.setArt(a.art, sprites[i]!));
        this.refreshSaved(id);
        this.touch();
      })
      .catch((e: Error) => this.opts.log?.(`Effect art for ${this.players.get(id)?.name ?? id}: plain visuals (${e.message.slice(0, 300)})`));
  }

  /** Art of the drafted abilities, for the big screen: art key → grids. */
  artFor(): Record<string, AbilityArt> {
    const out: Record<string, AbilityArt> = {};
    for (const [id, picks] of this.draftPicks) {
      const abilities = this.draftAbilities.get(id) ?? [];
      for (const i of picks) {
        const key = abilities[i]?.art;
        const art = key ? this.art.get(key) : undefined;
        if (key && art) out[key] = art;
      }
    }
    return out;
  }

  /** Where each fighter's abilities came from this game (for logs and tests). */
  kitSource(id: string): 'ai' | 'library' | 'preset' | null {
    return this.kits.get(id)?.source ?? null;
  }

  // -------------------------------------------------------------------------
  // Phase machine
  // -------------------------------------------------------------------------

  private enterPhase(phase: Phase): void {
    this.clearTimer();
    this.phase = phase;
    const ids = [...this.players.keys()];
    const t = this.opts.timings;
    const r = this.opts.random;

    switch (phase) {
      case 'create':
        this.createDone.clear();
        this.createViews.clear();
        this.createJobs.clear();
        this.clearSurvey();
        for (const p of this.players.values()) {
          // A saved fighter is picked again every game (or "Keep my fighter" for just the look).
          p.preset = null;
          p.savedPresetId = null;
        }
        this.setDeadline(t.createMs);
        for (const p of this.players.values()) if (p.bot) this.setupBot(p);
        if (this.everyoneDone()) this.maybeFinishCreate();
        break;
      case 'survey': {
        // Only people with a new fighter get asked about; bots and saved fighters skip it.
        const authors = ids.filter((id) => !this.players.get(id)!.bot);
        const targets = authors.filter((id) => this.isSurveyTarget(id));
        this.surveyTargets = surveyAssign(authors, targets, r);
        this.surveyAnswers.clear();
        if (this.surveyTargets.size === 0) {
          // Nobody to write about (e.g. one person and bots): straight to the abilities.
          this.finishPhase();
          return;
        }
        for (const id of new Set(this.surveyTargets.values())) if (!this.targetQuestions.has(id) && !this.questionJobs.has(id)) this.prepareQuestions(id);
        this.surveyWriting = true;
        this.assignQuestions();
        // Still waiting on the AI for someone: give it a little while, then use the backup bank.
        if (this.surveyWriting) this.setDeadline(t.surveyQuestionWaitMs);
        break;
      }
      case 'draft':
        this.draftCards.clear();
        this.draftPicks.clear();
        this.draftAbilities.clear();
        if (this.opts.dealKit || !this.opts.abilities) {
          for (const id of ids) {
            // Saved fighters bring their own abilities.
            if (!this.kits.has(id)) {
              const kit = this.opts.dealKit?.(id, r) ?? libraryKit(r, DRAFT_OFFERED, this.language);
              this.kits.set(id, { entries: kit, source: 'library' });
            }
            this.dealCards(id);
          }
          this.draftWriting = false;
          this.setDeadline(t.draftMs);
          this.checkDraftDone();
          break;
        }
        // Stage 9: kits the AI finished during round 2 are dealt now, the rest as they arrive.
        for (const id of ids) if (this.kits.has(id)) this.dealCards(id);
        this.maybeStartKits();
        this.draftWriting = ids.some((id) => !this.draftCards.has(id));
        this.setDeadline(this.draftWriting ? t.draftAiWaitMs : t.draftMs);
        this.checkDraftDone();
        break;
      case 'tournament':
        this.matches = roundRobin(ids).map(([a, b]) => ({
          a,
          b,
          status: 'waiting',
          ready: new Set(),
          winnerId: null,
          hpLeft: null,
        }));
        this.currentMatch = 0;
        this.abilityTally.clear();
        this.readyBots();
        break;
      case 'results':
        this.deadline = null;
        this.currentMatch = null;
        this.opts.onGameEnd?.({
          roomCode: this.code,
          startedAt: this.gameStartedAt,
          endedAt: Date.now(),
          players: [...this.players.values()].map((p) => ({ id: p.id, name: p.name, bot: p.bot })),
          standings: this.standings(),
          abilities: this.abilityStats(),
        });
        break;
      case 'lobby':
        this.deadline = null;
        break;
    }
    this.touch();
  }

  /** End the current round: fill in anything missing with defaults, then move on. */
  private finishPhase(): void {
    switch (this.phase) {
      case 'create':
        // Time's up: anyone without a fighter gets a random one. A photo still being drawn
        // replaces it when it arrives.
        for (const p of this.players.values()) {
          if (!this.createDone.has(p.id) || !p.look) {
            const job = this.createJobs.get(p.id);
            if (!p.look || job === undefined) {
              p.look = randomLook(p.id + ':' + this.gameStartedAt, p.color);
              p.about = '';
            }
          }
        }
        break;
      case 'survey':
        // Skipped or out of time: missing questions come from the bank and every unanswered
        // question is made up, so each fighter still has 4 stories for their abilities.
        this.surveyWriting = false;
        this.fillMissingQuestions();
        this.assignQuestions();
        for (const [author, answers] of this.surveyAnswers) {
          answers.forEach((a, i) => {
            if (a === null) answers[i] = this.madeUp(author, i);
          });
          this.inventFor(author);
        }
        break;
      case 'draft':
        this.dealMissingKits();
        for (const id of this.players.keys()) {
          if (!this.draftPicks.has(id)) {
            this.draftPicks.set(id, [0, 1, 2].slice(0, DRAFT_KEEP));
            this.startEffects(id);
          }
        }
        break;
      default:
        break;
    }
    const idx = GAME_PHASES.indexOf(this.phase);
    const next = GAME_PHASES[idx + 1];
    if (next) this.enterPhase(next);
  }

  private current(): Match | null {
    return this.currentMatch === null ? null : (this.matches[this.currentMatch] ?? null);
  }

  /** Move the current match one step: waiting -> fighting -> done -> next match. */
  private stepMatch(): void {
    const m = this.current();
    if (!m) return this.enterPhase('results');
    if (m.status === 'waiting') return this.beginFight();
    if (m.status === 'fighting') return this.endFight();
    return this.nextMatch();
  }

  private beginFight(): void {
    const m = this.current()!;
    const t = this.opts.timings;
    m.status = 'fighting';
    this.fight = new FightSim(m.a, m.b, (id) => this.kitAbilities(id), {
      introTicks: Math.round(t.fightIntroMs / TICK_MS),
      fightTicks: Math.round(t.fightMs / TICK_MS),
      seed: Math.floor(this.opts.random() * 2 ** 31),
    });
    this.fightT0 = Date.now();
    this.fightId = ++fightCounter;
    this.lastFrameTick = -1;
    this.fightUsed = new Map([[m.a, new Set()], [m.b, new Set()]]);
    this.brains = [m.a, m.b].flatMap((id) => {
      const level = this.players.get(id)?.bot;
      return level ? [new BotBrain(id, level, this.kitAbilities(id), this.opts.random)] : [];
    });
    // The loop ends the fight itself (KO or time up, then a short slow-motion ending).
    this.clearTimer();
    this.deadline = this.fightT0 + t.fightIntroMs + t.fightMs;
    this.stopFightLoop();
    this.fightLoop = setInterval(() => this.runFight(), LOOP_MS);
    this.fightLoop.unref?.();
    this.touch();
    this.runFight();
  }

  /** Catch the simulation up with the clock, then send a frame if one is due. */
  private runFight(now = Date.now()): void {
    const f = this.fight;
    if (!f || this.closed || this.paused) return;
    const target = Math.floor((now - this.fightT0) / TICK_MS);
    let changed = false;
    const wasDecided = f.decided;
    while (f.tick < target && !f.over) {
      for (const brain of this.brains) brain.think(f);
      const { hits, casts } = f.step();
      for (const c of casts) {
        const id = c.side === 'a' ? f.a.id : f.b.id;
        const used = this.abilityUsed.get(id) ?? [false, false, false];
        used[c.slot] = true;
        this.abilityUsed.set(id, used);
        this.fightUsed.get(id)?.add(c.slot);
        const tally = this.tally(id, c.slot);
        tally.uses++;
        changed = true;
      }
      for (const h of hits) {
        changed = true;
        this.opts.onHit?.(this.toFightHit(h));
      }
    }
    // Statuses, phone tricks and toggles show on the phones: resend when they change.
    const sig = this.fightSignature(f);
    if (sig !== this.lastFightSig) {
      this.lastFightSig = sig;
      changed = true;
    }
    if (f.decided && !wasDecided) {
      // Freeze the clock on screens at the moment of the KO.
      this.deadline = null;
      changed = true;
    }
    // Every tick (60 a second): the big screen draws closer to now with less buffering.
    if (f.tick - this.lastFrameTick >= FRAME_EVERY_TICKS || f.over) {
      this.lastFrameTick = f.tick;
      this.opts.onFrame?.(this.fightFrame());
    }
    if (f.over) return this.endFight();
    if (changed) this.touch();
  }

  private lastFightSig = '';

  private fightSignature(f: FightSim): string {
    const one = (x: typeof f.a) =>
      `${[...x.statuses.keys()].join(',')}|${x.phoneFx?.id ?? 0}|${x.toggleStart.map((t) => (t >= 0 ? 1 : 0)).join('')}|${x.hold?.slot ?? '-'}|${x.spent.map(Number).join('')}`;
    return `${one(f.a)}#${one(f.b)}`;
  }

  private toFightHit(h: SimHit): FightHit {
    const f = this.fight!;
    const att = h.attacker === 'a' ? f.a : f.b;
    const vic = h.victim === 'a' ? f.a : f.b;
    return {
      attackerId: att.id,
      victimId: vic.id,
      abilitySlot: h.abilitySlot,
      hit: { move: h.move, damage: h.damage, blocked: h.blocked, hp: h.hp },
    };
  }

  fightFrame(): FightFrame {
    const f = this.fight!;
    const introLeft = f.fightStartTick - f.tick;
    return {
      matchIndex: this.currentMatch ?? 0,
      fightId: this.fightId,
      tick: f.tick,
      phase: f.phase === 'over' ? (f.winner && f.a.hp > 0 && f.b.hp > 0 ? 'timeup' : 'ko') : f.phase,
      timeLeftMs: Math.round(f.timeLeftTicks * TICK_MS),
      countdown: f.phase === 'intro' ? Math.ceil((introLeft * TICK_MS) / 1000) : f.tick - f.fightStartTick < 45 ? 0 : null,
      a: f.fighterFrame(f.a, this.netOf(f.a.id, f.b.id)),
      b: f.fighterFrame(f.b, this.netOf(f.b.id, f.a.id)),
      projectiles: f.projectileFrames(),
      entities: f.engine.entityFrames(),
      arena: f.engine.arenaFrame(),
      callouts: f.engine.takeCallouts(),
      fx: f.takeFx(),
      winner: f.winner,
      inputDelayMs: Math.max(this.lag.inputDelay(f.a.id, f.b.id, this.evenOutMs), this.lag.inputDelay(f.b.id, f.a.id, this.evenOutMs)),
      serverNow: Date.now(),
    };
  }

  private stopFightLoop(): void {
    if (this.fightLoop) clearInterval(this.fightLoop);
    this.fightLoop = null;
  }

  /** KO or time up: more health left wins; a draw is a coin flip. */
  private endFight(): void {
    const m = this.current()!;
    const f = this.fight;
    this.stopFightLoop();
    this.dropPause();
    const hpA = f?.a.hp ?? 100;
    const hpB = f?.b.hp ?? 100;
    const aWins = hpA === hpB ? this.opts.random() < 0.5 : hpA > hpB;
    m.status = 'done';
    m.winnerId = aWins ? m.a : m.b;
    m.hpLeft = { a: hpA, b: hpB };
    for (const [id, slots] of this.fightUsed) {
      for (const slot of slots) {
        const tally = this.tally(id, slot);
        tally.fights++;
        if (m.winnerId === id) tally.wins++;
      }
    }
    this.fightUsed.clear();
    this.brains = [];
    this.fight = null;
    this.setDeadline(this.opts.timings.betweenMatchesMs);
    this.touch();
  }

  private tally(id: string, slot: number) {
    const key = `${id}:${slot}`;
    let t = this.abilityTally.get(key);
    if (!t) this.abilityTally.set(key, (t = { uses: 0, fights: 0, wins: 0 }));
    return t;
  }

  /** How every drafted ability did this game, best first. */
  abilityStats(): AbilityStat[] {
    const out: AbilityStat[] = [];
    for (const id of this.players.keys()) {
      this.kitAbilities(id).forEach((a, slot) => {
        const t = this.abilityTally.get(`${id}:${slot}`) ?? { uses: 0, fights: 0, wins: 0 };
        out.push({ playerId: id, name: a.name, icon: (a.art && this.art.get(a.art)?.icon) || null, ...t });
      });
    }
    return out.sort((x, y) => y.wins - x.wins || y.fights - x.fights || y.uses - x.uses);
  }

  private nextMatch(): void {
    const nextIdx = (this.currentMatch ?? -1) + 1;
    if (nextIdx >= this.matches.length) return this.enterPhase('results');
    this.currentMatch = nextIdx;
    this.readyBots();
    this.touch();
  }

  /** Bots are always ready. Bot vs bot starts by itself after a short look at the matchup. */
  private readyBots(): void {
    const m = this.current();
    if (!m) return;
    for (const id of [m.a, m.b]) if (this.players.get(id)?.bot) m.ready.add(id);
    const both = m.ready.has(m.a) && m.ready.has(m.b);
    this.setDeadline(both ? this.opts.timings.botMatchMs : this.opts.timings.matchReadyMs);
  }

  private onTimeout(): void {
    this.timer = null;
    if (this.closed) return;
    if (this.phase === 'survey' && this.surveyWriting) {
      this.fillMissingQuestions();
      this.assignQuestions();
      this.touch();
      return;
    }
    if (this.phase === 'draft' && this.draftWriting) {
      // The AI took too long for someone: the hand-made library deals their cards.
      this.dealMissingKits();
      this.touch();
      return;
    }
    if (this.phase === 'tournament') this.stepMatch();
    else this.finishPhase();
  }

  private everyoneDone(): boolean {
    return [...this.players.keys()].every((id) => this.isDone(id));
  }

  private isDone(id: string): boolean {
    switch (this.phase) {
      case 'create':
        return this.createDone.has(id);
      case 'survey': {
        // Bots, and anyone with nobody to write about, sit this round out.
        if (!this.surveyTargets.has(id)) return true;
        const answers = this.surveyAnswers.get(id);
        return !!answers && answers.every((a) => a !== null);
      }
      case 'draft':
        return this.draftPicks.has(id);
      case 'tournament': {
        const m = this.current();
        return !!m && (m.a === id || m.b === id) && (m.status !== 'waiting' || m.ready.has(id));
      }
      default:
        return false;
    }
  }

  private setDeadline(ms: number): void {
    this.clearTimer();
    this.deadline = Date.now() + ms;
    this.timer = setTimeout(() => this.onTimeout(), ms);
    this.timer.unref?.();
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private resetRoundData(): void {
    this.createDone.clear();
    this.createViews.clear();
    this.createJobs.clear();
    this.clearSurvey();
    this.gameNo++;
    this.draftCards.clear();
    this.draftAbilities.clear();
    this.draftPicks.clear();
    this.matches = [];
    this.currentMatch = null;
    this.stopFightLoop();
    this.dropPause();
    this.fight = null;
    this.brains = [];
    this.abilityUsed.clear();
    this.abilityTally.clear();
  }

  private clearKits(): void {
    this.kits.clear();
    this.kitJobs.clear();
    this.draftWriting = false;
    this.effectsAsked.clear();
    if (this.art.size) {
      this.art.clear();
      this.artVersion++;
    }
  }

  private clearSurvey(): void {
    this.clearKits();
    this.surveyTargets.clear();
    this.targetQuestions.clear();
    this.questionJobs.clear();
    this.usedBank.clear();
    this.surveyAnswers.clear();
    this.surveyWriting = false;
  }

  private touch(): void {
    this.lastActivity = Date.now();
    if (!this.closed) this.opts.onChange(this);
  }

  private assertRecovered(): void {
    if (this.recovery) throw new GameError('Waiting for the host to resume the recovered room.');
  }

  private assertOpen(): void {
    if (this.closed) throw new GameError('This room has been closed.');
  }

  // -------------------------------------------------------------------------
  // Views
  // -------------------------------------------------------------------------

  standings(): Standing[] {
    const table = new Map<string, Standing>();
    for (const id of this.players.keys()) table.set(id, { playerId: id, wins: 0, losses: 0, hpLeft: 0 });
    for (const m of this.matches) {
      if (m.status !== 'done' || !m.winnerId || !m.hpLeft) continue;
      const loser = m.winnerId === m.a ? m.b : m.a;
      const w = table.get(m.winnerId);
      const l = table.get(loser);
      if (w) {
        w.wins++;
        w.hpLeft += m.winnerId === m.a ? m.hpLeft.a : m.hpLeft.b;
      }
      if (l) l.losses++;
    }
    return [...table.values()].sort((x, y) => y.wins - x.wins || y.hpLeft - x.hpLeft);
  }

  publicState(joinUrl: string): RoomState {
    const vip = this.vipId();
    const players: PublicPlayer[] = [...this.players.values()]
      .sort((a, b) => a.joinedAt - b.joinedAt)
      .map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        // A PC player may keep only the PC play page open during the fights.
        connected: p.connected || this.pads.has(p.id),
        isVip: p.id === vip,
        done: this.isDone(p.id),
        look: p.look,
        bot: p.bot,
        saved: !!p.preset,
      }));
    let tournament: TournamentView | null = null;
    if (this.phase === 'tournament' || this.phase === 'results') {
      tournament = {
        currentIndex: this.currentMatch,
        standings: this.standings(),
        matches: this.matches.map((m, index) => ({
          index,
          a: m.a,
          b: m.b,
          status: m.status,
          readyIds: [...m.ready],
          winnerId: m.winnerId,
          hpLeft: m.hpLeft,
          hp: index === this.currentMatch && this.fight ? { a: this.fight.a.hp, b: this.fight.b.hp } : null,
          fightId: index === this.currentMatch && this.fight ? this.fightId : null,
          // Held buttons travel in fight frames now (30/s); room states only go out on changes.
          held: null,
        })),
        abilityStats: this.abilityStats(),
      };
    }
    return {
      code: this.code,
      phase: this.phase,
      deadline: this.deadline,
      serverNow: Date.now(),
      players,
      hostConnected: this.hostSocketId !== null,
      joinUrl,
      tournament,
      spice: this.spice,
      language: this.language,
      controls: { ...this.controls },
      pauseEnabled: this.pauseEnabled,
      evenOutMs: this.evenOutMs,
      pause: this.pauseView(),
      surveyStatus: this.phase === 'survey' ? (this.surveyWriting ? 'writing' : 'answering') : null,
      draftStatus: this.phase === 'draft' ? (this.draftWriting ? 'writing' : 'picking') : null,
      kitsReady: this.phase === 'draft' ? [...this.draftCards.keys()] : [],
      artVersion: this.artVersion,
    };
  }

  privateState(playerId: string): PrivateState | null {
    const p = this.players.get(playerId);
    if (!p) return null;
    const target = this.surveyTargets.get(playerId);
    const m = this.current();
    const inMatch = this.phase === 'tournament' && m && (m.a === playerId || m.b === playerId);
    return {
      playerId,
      name: p.name,
      phase: this.phase,
      create: this.phase === 'create' ? this.createView(playerId) : null,
      survey: this.phase === 'survey' && target ? this.surveyView(playerId, target) : null,
      draft:
        this.phase === 'draft'
          ? {
              status: this.draftCards.has(playerId) ? 'ready' : 'writing',
              cards: (this.draftCards.get(playerId) ?? []).map((c) => ({ ...c, description: '', story: null })),
              picks: this.draftPicks.get(playerId) ?? null,
              suggested: p.preset?.file.picks ?? null,
            }
          : null,
      match: inMatch
        ? { index: this.currentMatch!, opponentId: m.a === playerId ? m.b : m.a, ready: m.ready.has(playerId) }
        : null,
      kit: this.phase === 'tournament' || this.phase === 'results' ? this.kit(playerId) : null,
      fight: inMatch && this.fight ? this.fightView(playerId) : null,
      nextMatch: this.phase === 'tournament' && !inMatch ? this.nextMatchFor(playerId) : null,
      save: this.phase === 'results' && !p.bot ? { canSave: this.canSave(playerId), presetId: p.savedPresetId } : null,
    };
  }

  // -------------------------------------------------------------------------
  // Saved fighters (stage 10)
  // -------------------------------------------------------------------------

  private canSave(id: string): boolean {
    const p = this.players.get(id);
    return !!this.opts.presets && !!p && !p.bot && !!p.look && this.kits.has(id) && this.draftPicks.has(id);
  }

  /** The player's fighter as a saved-fighter file: look, 5 abilities with their art, last picks. */
  presetFile(playerId: string): PresetFile {
    const p = this.players.get(playerId);
    const kit = this.kits.get(playerId);
    const picks = this.draftPicks.get(playerId);
    if (!p || !p.look || !kit || !picks) throw new GameError('There is no fighter to save yet.');
    return makePresetFile({
      name: p.name,
      look: p.look,
      about: p.about.slice(0, 300),
      abilities: kit.entries.map((e, i) => {
        const art = this.art.get(this.artKey(playerId, i));
        const { art: _key, ...ability } = e.ability;
        return { ability, icon: art?.icon ?? null, thing: art?.thing ?? null, impact: art?.impact ?? null };
      }),
      picks: [...picks],
    });
  }

  /** Results: saves the fighter to the host's library (again = update). */
  saveFighter(playerId: string): { presetId: number; file: PresetFile } {
    this.assertOpen();
    const lib = this.opts.presets;
    if (!lib) throw new GameError('Saving is not available on this host.');
    if (this.phase !== 'results') throw new GameError('Fighters can be saved once the tournament is over.');
    const p = this.players.get(playerId);
    if (!p || p.bot) throw new GameError('You are not in this room.');
    const file = this.presetFile(playerId);
    // Saving your own saved fighter again updates it; anything else is a new entry.
    const id = p.savedPresetId ?? (p.preset && p.preset.file.name.toLowerCase() === p.name.toLowerCase() ? p.preset.id : null);
    p.savedPresetId = lib.put(file, id);
    this.touch();
    return { presetId: p.savedPresetId, file };
  }

  /** Art that arrives after the player saved goes into their saved fighter too. */
  private refreshSaved(id: string): void {
    const p = this.players.get(id);
    if (!p || p.savedPresetId == null || !this.opts.presets || this.phase !== 'results') return;
    try {
      this.opts.presets.put(this.presetFile(id), p.savedPresetId);
    } catch (e) {
      this.opts.log?.(`Could not update ${p.name}'s saved fighter: ${(e as Error).message}`);
    }
  }

  /** The library for a phone's "Load saved fighter" list. */
  presetList(playerId: string): PresetSummary[] {
    // A bot playing one hands it over, so only people count as taken.
    const held = new Set(this.humans().filter((p) => p.id !== playerId && p.preset).map((p) => p.preset!.id));
    return (this.opts.presets?.list() ?? []).map(({ id, file }) => summary(id, file, held.has(id)));
  }

  private surveyView(playerId: string, target: string): NonNullable<PrivateState['survey']> {
    const answers = this.surveyAnswers.get(playerId);
    const qs = answers ? this.questionsFor(playerId) : [];
    return {
      targetId: target,
      targetName: this.players.get(target)?.name ?? '???',
      status: answers ? 'ready' : 'writing',
      questions: qs.map((q) => q.text),
      categories: qs.map((q) => SURVEY_CATEGORY_LABELS[q.category]),
      // Made-up answers show the AI's text once it is written (the author can see what it said).
      answers: (answers ?? []).map((a) => (a === null ? null : a.pending ? MADE_UP_PLACEHOLDER : a.text)),
      invented: (answers ?? []).map((a) => !!a?.invented),
    };
  }

  private fightView(playerId: string): FightView {
    const f = this.fight!;
    const me = f.side(playerId)!;
    const foe = f.foe(me);
    const ms = (tick: number) => (tick > f.tick ? Math.round(this.fightT0 + tick * TICK_MS) : 0);
    return {
      hp: me.hp,
      opponentHp: foe.hp,
      readyAt: me.abilityReadyTick.map((t) => (t >= Number.MAX_SAFE_INTEGER ? 0 : ms(t))),
      startsAt: Math.round(this.fightT0 + f.fightStartTick * TICK_MS),
      pingMs: this.lag.ping(playerId),
      inputDelayMs: this.lag.inputDelay(me.id, foe.id, this.evenOutMs),
      statuses: [...me.statuses.keys()],
      foeStatuses: [...foe.statuses.keys()],
      phoneFx: f.engine.phoneFx(me, (tick) => Math.round(this.fightT0 + tick * TICK_MS)),
      abilityOn: me.kit.map((_, i) => me.toggleStart[i]! >= 0 || me.hold?.slot === i),
      spent: me.kit.map((_, i) => !!me.spent[i]),
    };
  }

  private nextMatchFor(playerId: string) {
    const from = this.currentMatch ?? 0;
    for (let i = from; i < this.matches.length; i++) {
      const m = this.matches[i]!;
      if (m.status === 'done' || (i === from && m.status !== 'waiting')) continue;
      if (m.a === playerId || m.b === playerId) {
        return { index: i, opponentId: m.a === playerId ? m.b : m.a, fightsUntil: i - from };
      }
    }
    return null;
  }

  hostState(): HostState {
    return { surveyAnswers: this.surveyStories() };
  }
}

export type RoomCheckpoint = ReturnType<Room['checkpoint']>;
