import { randomBytes } from 'node:crypto';
import {
  DRAFT_KEEP,
  DRAFT_OFFERED,
  GAME_PHASES,
  MAX_PLAYERS,
  MIN_PLAYERS,
  PLAYER_COLORS,
  type HostState,
  type FightButton,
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
import { StubFight, type StubHit } from './stubFight.ts';
import {
  STUB_SURVEY_QUESTIONS,
  SURVEY_QUESTIONS_PER_PLAYER,
  pickN,
  stubCards,
} from './stubContent.ts';

export class GameError extends Error {}

export interface Timings {
  createMs: number;
  surveyPerQuestionMs: number;
  draftMs: number;
  /** How long fighters get to press Ready before a match starts anyway. */
  matchReadyMs: number;
  /** Fight time limit; when it runs out, more health left wins. */
  fightMs: number;
  betweenMatchesMs: number;
  /** A player who drops out of the lobby is removed after this long. */
  lobbyDisconnectGraceMs: number;
}

export const DEFAULT_TIMINGS: Timings = {
  createMs: 180_000,
  surveyPerQuestionMs: 60_000,
  draftMs: 90_000,
  matchReadyMs: 30_000,
  fightMs: 60_000,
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
  onHit?: (hit: StubHit) => void;
}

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
  private surveyTargets = new Map<string, string>();
  private surveyQuestions = new Map<string, string[]>();
  private surveyAnswers = new Map<string, (string | null)[]>();
  private draftCards = new Map<string, StubCard[]>();
  private draftPicks = new Map<string, number[]>();
  private matches: Match[] = [];
  private currentMatch: number | null = null;
  private fight: StubFight | null = null;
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
        this.createDone.add(playerId);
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
    if (this.phase !== 'tournament' && this.everyoneDone()) this.finishPhase();
  }

  /** A gamepad press or release from a fighter in the current match. Ignored otherwise. */
  input(playerId: string, button: FightButton, down: boolean): void {
    if (this.closed || this.phase !== 'tournament' || !this.fight) return;
    if (this.current()?.status !== 'fighting') return;
    const hit = this.fight.input(playerId, button, down);
    if (hit && hit.abilitySlot !== null) {
      const used = this.abilityUsed.get(playerId) ?? [false, false, false];
      used[hit.abilitySlot] = true;
      this.abilityUsed.set(playerId, used);
    }
    this.touch();
    if (hit) this.opts.onHit?.(hit);
    if (this.fight.over) this.endFight();
  }

  releaseAll(playerId: string): void {
    if (!this.fight?.side(playerId)) return;
    this.fight.releaseAll(playerId);
    this.touch();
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
    m.status = 'fighting';
    this.fight = new StubFight(m.a, m.b, (id) => (this.kit(id) ?? []).map((k) => k.cooldown));
    this.setDeadline(this.opts.timings.fightMs);
    this.touch();
  }

  /** KO or time up: more health left wins; a draw is a coin flip. */
  private endFight(): void {
    const m = this.current()!;
    const f = this.fight;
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
    this.surveyTargets.clear();
    this.surveyQuestions.clear();
    this.surveyAnswers.clear();
    this.draftCards.clear();
    this.draftPicks.clear();
    this.matches = [];
    this.currentMatch = null;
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
          held:
            index === this.currentMatch && this.fight
              ? { a: [...this.fight.a.held], b: [...this.fight.b.held] }
              : null,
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
      create: this.phase === 'create' ? { submitted: this.createDone.has(playerId) } : null,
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

  private fightView(playerId: string) {
    const f = this.fight!;
    const me = f.side(playerId)!;
    return { hp: me.hp, opponentHp: f.other(playerId).hp, readyAt: [...me.readyAt] };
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
