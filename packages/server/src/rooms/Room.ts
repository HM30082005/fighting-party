import { randomBytes } from 'node:crypto';
import {
  DRAFT_KEEP,
  DRAFT_OFFERED,
  GAME_PHASES,
  MAX_PLAYERS,
  MIN_PLAYERS,
  PLAYER_COLORS,
  type HostState,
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
  playerSubmitSchema,
} from '@fp/shared';
import { roundRobin, surveyLoop } from './schedule.ts';
import { FightSim, TICK_MS, type SimHit } from '../fight/FightSim.ts';
import { LagTracker } from '../fight/lag.ts';
import { photoFromDataUrl, type FighterMakerFn } from '../fighters/FighterMaker.ts';
import { randomLook } from '../fighters/looks.ts';
import {
  STUB_SURVEY_QUESTIONS,
  SURVEY_QUESTIONS_PER_PLAYER,
  pickN,
  stubCards,
} from './stubContent.ts';

export class GameError extends Error {}

export interface Timings {
  createMs: number;
  /** Once everyone's fighter is ready, a short pause so the last one gets seen before round 2. */
  createRevealMs: number;
  surveyPerQuestionMs: number;
  draftMs: number;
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
  draftMs: 90_000,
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
  private surveyTargets = new Map<string, string>();
  private surveyQuestions = new Map<string, string[]>();
  private surveyAnswers = new Map<string, (string | null)[]>();
  private draftCards = new Map<string, StubCard[]>();
  private draftPicks = new Map<string, number[]>();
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
        const answers = this.surveyAnswers.get(playerId)!;
        if (input.data.questionIndex >= answers.length) throw new GameError('No such question.');
        answers[input.data.questionIndex] = input.data.answer || '(left blank)';
        break;
      }
      case 'draft': {
        const cards = this.draftCards.get(playerId)!;
        if (input.data.picks.some((i) => i >= cards.length)) throw new GameError('No such card.');
        if (this.draftPicks.has(playerId)) throw new GameError('Your picks are locked in.');
        this.draftPicks.set(playerId, [...input.data.picks]);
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
      return;
    }
    if (data.kind === 'random' || data.kind === 'stub') {
      this.createJobs.delete(id);
      player.look = randomLook(id + ':' + Date.now() + ':' + this.opts.random(), player.color);
      this.setCreateView(id, { status: 'ready', message: 'A mystery fighter it is!', subject: '', vibe: '' });
      this.createDone.add(id);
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
      this.setCreateView(id, { status: 'ready', message: 'The AI is switched off, so you got a mystery fighter.', subject: '', vibe: '' });
      this.createDone.add(id);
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
          this.setCreateView(id, { status: 'ready', message: res.source === 'ai' ? 'Your fighter is ready!' : res.vibe, subject: res.subject, vibe: res.vibe });
          if (this.phase === 'create') this.createDone.add(id);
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
      };
    });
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
        this.setDeadline(t.createMs);
        break;
      case 'survey':
        this.surveyTargets = surveyLoop(ids, r);
        this.surveyQuestions.clear();
        this.surveyAnswers.clear();
        for (const id of ids) {
          const qs = pickN(STUB_SURVEY_QUESTIONS, SURVEY_QUESTIONS_PER_PLAYER, r);
          this.surveyQuestions.set(id, qs);
          this.surveyAnswers.set(id, qs.map(() => null));
        }
        this.setDeadline(t.surveyPerQuestionMs * SURVEY_QUESTIONS_PER_PLAYER);
        break;
      case 'draft':
        this.draftCards.clear();
        this.draftPicks.clear();
        for (const id of ids) this.draftCards.set(id, stubCards(DRAFT_OFFERED, r));
        this.setDeadline(t.draftMs);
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
            if (!p.look || job === undefined) p.look = randomLook(p.id + ':' + this.gameStartedAt, p.color);
          }
        }
        break;
      case 'survey':
        for (const answers of this.surveyAnswers.values()) {
          answers.forEach((a, i) => {
            if (a === null) answers[i] = '(ran out of time)';
          });
        }
        break;
      case 'draft':
        for (const id of this.players.keys()) {
          if (!this.draftPicks.has(id)) this.draftPicks.set(id, [0, 1, 2].slice(0, DRAFT_KEEP));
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
    this.fight = new FightSim(m.a, m.b, (id) => (this.kit(id) ?? []).map((k) => k.cooldown), {
      introTicks: Math.round(t.fightIntroMs / TICK_MS),
      fightTicks: Math.round(t.fightMs / TICK_MS),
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
      case 'survey':
        return (this.surveyAnswers.get(id) ?? []).every((a) => a !== null);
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
    this.surveyTargets.clear();
    this.surveyQuestions.clear();
    this.surveyAnswers.clear();
    this.draftCards.clear();
    this.draftPicks.clear();
    this.matches = [];
    this.currentMatch = null;
    this.stopFightLoop();
    this.fight = null;
    this.abilityUsed.clear();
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
      survey:
        this.phase === 'survey' && target
          ? {
              targetId: target,
              targetName: this.players.get(target)?.name ?? '???',
              questions: this.surveyQuestions.get(playerId) ?? [],
              answers: this.surveyAnswers.get(playerId) ?? [],
            }
          : null,
      draft:
        this.phase === 'draft'
          ? { cards: this.draftCards.get(playerId) ?? [], picks: this.draftPicks.get(playerId) ?? null }
          : null,
      match: inMatch
        ? { index: this.currentMatch!, opponentId: m.a === playerId ? m.b : m.a, ready: m.ready.has(playerId) }
        : null,
      kit: this.phase === 'tournament' || this.phase === 'results' ? this.kit(playerId) : null,
      fight: inMatch && this.fight ? this.fightView(playerId) : null,
      nextMatch: this.phase === 'tournament' && !inMatch ? this.nextMatchFor(playerId) : null,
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
      readyAt: me.abilityReadyTick.map(ms),
      startsAt: Math.round(this.fightT0 + f.fightStartTick * TICK_MS),
      pingMs: this.lag.ping(playerId),
      inputDelayMs: this.lag.inputDelay(me.id, foe.id),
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
    const surveyAnswers: HostState['surveyAnswers'] = [];
    for (const [authorId, answers] of this.surveyAnswers) {
      const qs = this.surveyQuestions.get(authorId) ?? [];
      answers.forEach((answer, i) => {
        if (answer !== null) {
          surveyAnswers.push({ authorId, targetId: this.surveyTargets.get(authorId)!, question: qs[i]!, answer });
        }
      });
    }
    return { surveyAnswers };
  }
}
