import { randomBytes } from 'node:crypto';
import {
  DEFAULT_SPICE,
  DRAFT_KEEP,
  DRAFT_OFFERED,
  GAME_PHASES,
  MAX_PLAYERS,
  MIN_PLAYERS,
  PLAYER_COLORS,
  SURVEY_CATEGORY_LABELS,
  SURVEY_QUESTIONS_PER_PLAYER,
  hostSettingsSchema,
  type HostSettingsInput,
  type HostState,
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
  type MatchView,
  type Phase,
  type PlayerSubmitInput,
  type PrivateState,
  type PublicPlayer,
  type RoomState,
  type Standing,
  type StubCard,
  type TournamentView,
  type Ability,
  type AbilityArt,
  playerSubmitSchema,
} from '@fp/shared';
import { roundRobin, surveyLoop } from './schedule.ts';
import { FightSim, TICK_MS, type SimHit } from '../fight/FightSim.ts';
import { LagTracker } from '../fight/lag.ts';
import { photoFromDataUrl, type FighterMakerFn } from '../fighters/FighterMaker.ts';
import { randomLook } from '../fighters/looks.ts';
import { libraryKit, type DraftEntry } from '../abilities/library.ts';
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
  /** A player who drops out of the lobby is removed after this long. */
  lobbyDisconnectGraceMs: number;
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
  players: { id: string; name: string }[];
  standings: Standing[];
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
  readonly hostToken = newToken();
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
  private kits = new Map<string, { entries: DraftEntry[]; source: 'ai' | 'library' }>();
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

  constructor(
    readonly code: string,
    private readonly opts: RoomOptions,
  ) {}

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
    };
    this.players.set(player.id, player);
    this.touch();
    return player;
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

  setHostSocket(socketId: string | null): void {
    this.hostSocketId = socketId;
    this.hostDisconnectedAt = socketId ? null : Date.now();
    this.touch();
  }

  /** VIP = longest-standing connected player (falls back to longest-standing player). */
  vipId(): string | null {
    const sorted = [...this.players.values()].sort((a, b) => a.joinedAt - b.joinedAt);
    return (sorted.find((p) => p.connected) ?? sorted[0])?.id ?? null;
  }

  /** Drop lobby players who have been gone too long. Returns true if anything changed. */
  pruneDisconnected(now = Date.now()): boolean {
    if (this.phase !== 'lobby') return false;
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
    return this.hostSocketId !== null || [...this.players.values()].some((p) => p.connected);
  }

  // -------------------------------------------------------------------------
  // Flow control
  // -------------------------------------------------------------------------

  start(): void {
    this.assertOpen();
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
    this.closed = true;
  }

  /** Host settings (lobby only, so a game's questions all use one spice level). */
  setSettings(raw: HostSettingsInput): void {
    this.assertOpen();
    const parsed = hostSettingsSchema.safeParse(raw);
    if (!parsed.success) throw new GameError('Unknown setting.');
    if (parsed.data.spice !== this.spice && this.phase !== 'lobby') throw new GameError('The roast level can only be changed in the lobby.');
    this.spice = parsed.data.spice;
    this.touch();
  }

  get isClosed(): boolean {
    return this.closed;
  }

  submit(playerId: string, raw: PlayerSubmitInput): void {
    this.assertOpen();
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
    maker({ photo, playerName: player.name, seed: id + ':' + job, color: player.color }, progress)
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
    if (!player) return;
    const categories = pickCategories(this.spice, this.opts.random);
    const ai = this.opts.survey;
    if (!ai) return this.useBank(targetId, categories);
    const job = ++this.jobCounter;
    const game = this.gameNo;
    this.questionJobs.set(targetId, job);
    const current = () => !this.closed && this.gameNo === game && this.questionJobs.get(targetId) === job;
    ai.writeQuestions({ name: player.name, about: player.about, spice: this.spice, categories })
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
    this.targetQuestions.set(targetId, { questions: bankQuestions(name, categories, this.spice, this.opts.random, this.usedBank), source: 'bank' });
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
    return { text: madeUpAnswer(q?.category ?? 'habit', this.opts.random, this.usedBank), invented: true, pending: !!this.opts.survey };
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
      .inventAnswers({ name: target.name, about: target.about, spice: this.spice, questions: todo })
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
    if (this.current()?.status !== 'fighting') return;
    const me = this.fight.side(playerId);
    if (!me) return;
    const foe = this.fight.foe(me);
    const at = this.lag.applyAt(playerId, foe.id, now, stamp);
    this.fight.queueInput(playerId, button, down, (at - this.fightT0) / TICK_MS);
    // Run the loop now in case this press is due already (keeps the delay as small as possible).
    this.runFight();
  }

  releaseAll(playerId: string): void {
    if (!this.fight?.side(playerId)) return;
    this.fight.releaseAll(playerId);
  }

  /** The transport measured a round trip to this player's phone. */
  notePing(playerId: string, rttMs: number): void {
    const before = this.lag.ping(playerId);
    this.lag.addSample(playerId, rttMs);
    const after = this.lag.ping(playerId);
    // Phones show their ping during a fight; only resend when it moved noticeably.
    if (this.fight && (before === null || Math.abs((after ?? 0) - before) >= 5)) this.touch();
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
    for (const [author, answers] of this.surveyAnswers) {
      const target = this.surveyTargets.get(author);
      if (!target || this.kits.has(target) || this.kitJobs.has(target)) continue;
      if (answers.every((a) => a !== null && !a.pending)) this.startKit(target);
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
    ai.makeKit({ name: p.name, about: p.about, signature: p.look?.signature ?? '', spice: this.spice, stories, random: this.opts.random })
      .then((entries) => {
        if (!stale()) this.kits.set(targetId, { entries, source: 'ai' });
      })
      .catch((e: Error) => {
        if (stale()) return;
        this.opts.log?.(`Abilities for ${p.name}: using the hand-made library (${e.message.slice(0, 300)})`);
        this.kits.set(targetId, { entries: libraryKit(this.opts.random, DRAFT_OFFERED), source: 'library' });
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
    this.drawIcons(id);
    if (this.phase === 'draft' && !this.draftCards.has(id)) {
      this.dealCards(id);
      this.checkDraftWriting();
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
      kit.entries.map((k, i) => ({ ...k.card, icon: this.art.get(this.artKey(id, i))?.icon ?? null, story: k.ability.story ?? null })),
    );
  }

  /** Anyone still waiting on the AI gets a library kit (draft wait over, or round skipped). */
  private dealMissingKits(): void {
    for (const id of this.players.keys()) {
      if (this.draftCards.has(id)) continue;
      if (!this.kits.has(id)) {
        this.kitJobs.delete(id);
        this.kits.set(id, { entries: libraryKit(this.opts.random, DRAFT_OFFERED), source: 'library' });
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
    ai.drawEffects(chosen)
      .then((sprites) => {
        if (this.gameNo !== game || this.closed) return;
        chosen.forEach((a, i) => a.art && sprites[i] && this.setArt(a.art, sprites[i]!));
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
  kitSource(id: string): 'ai' | 'library' | null {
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
        this.setDeadline(t.createMs);
        break;
      case 'survey':
        this.surveyTargets = surveyLoop(ids, r);
        this.surveyAnswers.clear();
        for (const id of ids) if (!this.targetQuestions.has(id) && !this.questionJobs.has(id)) this.prepareQuestions(id);
        this.surveyWriting = true;
        this.assignQuestions();
        // Still waiting on the AI for someone: give it a little while, then use the backup bank.
        if (this.surveyWriting) this.setDeadline(t.surveyQuestionWaitMs);
        break;
      case 'draft':
        this.draftCards.clear();
        this.draftPicks.clear();
        this.draftAbilities.clear();
        if (this.opts.dealKit || !this.opts.abilities) {
          for (const id of ids) {
            const kit = this.opts.dealKit?.(id, r) ?? libraryKit(r, DRAFT_OFFERED);
            this.kits.set(id, { entries: kit, source: 'library' });
            this.dealCards(id);
          }
          this.setDeadline(t.draftMs);
          break;
        }
        // Stage 9: kits the AI finished during round 2 are dealt now, the rest as they arrive.
        for (const id of ids) if (this.kits.has(id)) this.dealCards(id);
        this.maybeStartKits();
        this.draftWriting = ids.some((id) => !this.draftCards.has(id));
        this.setDeadline(this.draftWriting ? t.draftAiWaitMs : t.draftMs);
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
        this.setDeadline(t.matchReadyMs);
        break;
      case 'results':
        this.deadline = null;
        this.currentMatch = null;
        this.opts.onGameEnd?.({
          roomCode: this.code,
          startedAt: this.gameStartedAt,
          endedAt: Date.now(),
          players: [...this.players.values()].map((p) => ({ id: p.id, name: p.name })),
          standings: this.standings(),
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
    if (!f || this.closed) return;
    const target = Math.floor((now - this.fightT0) / TICK_MS);
    let changed = false;
    const wasDecided = f.decided;
    while (f.tick < target && !f.over) {
      const { hits, casts } = f.step();
      for (const c of casts) {
        const id = c.side === 'a' ? f.a.id : f.b.id;
        const used = this.abilityUsed.get(id) ?? [false, false, false];
        used[c.slot] = true;
        this.abilityUsed.set(id, used);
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
    if (f.tick - this.lastFrameTick >= 2 || f.over) {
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
      a: f.fighterFrame(f.a, this.lag.ping(f.a.id)),
      b: f.fighterFrame(f.b, this.lag.ping(f.b.id)),
      projectiles: f.projectileFrames(),
      entities: f.engine.entityFrames(),
      arena: f.engine.arenaFrame(),
      callouts: f.engine.takeCallouts(),
      fx: f.takeFx(),
      winner: f.winner,
      inputDelayMs: Math.max(this.lag.inputDelay(f.a.id, f.b.id), this.lag.inputDelay(f.b.id, f.a.id)),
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
    const hpA = f?.a.hp ?? 100;
    const hpB = f?.b.hp ?? 100;
    const aWins = hpA === hpB ? this.opts.random() < 0.5 : hpA > hpB;
    m.status = 'done';
    m.winnerId = aWins ? m.a : m.b;
    m.hpLeft = { a: hpA, b: hpB };
    this.fight = null;
    this.setDeadline(this.opts.timings.betweenMatchesMs);
    this.touch();
  }

  private nextMatch(): void {
    const nextIdx = (this.currentMatch ?? -1) + 1;
    if (nextIdx >= this.matches.length) return this.enterPhase('results');
    this.currentMatch = nextIdx;
    this.setDeadline(this.opts.timings.matchReadyMs);
    this.touch();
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
    this.fight = null;
    this.abilityUsed.clear();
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
        connected: p.connected,
        isVip: p.id === vip,
        done: this.isDone(p.id),
        look: p.look,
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
            }
          : null,
      match: inMatch
        ? { index: this.currentMatch!, opponentId: m.a === playerId ? m.b : m.a, ready: m.ready.has(playerId) }
        : null,
      kit: this.phase === 'tournament' || this.phase === 'results' ? this.kit(playerId) : null,
      fight: inMatch && this.fight ? this.fightView(playerId) : null,
      nextMatch: this.phase === 'tournament' && !inMatch ? this.nextMatchFor(playerId) : null,
    };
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
      inputDelayMs: this.lag.inputDelay(me.id, foe.id),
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
