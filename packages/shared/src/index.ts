/**
 * Shared protocol between the host server, the big screen and the phone controller.
 * Everything that crosses the socket is typed here so all three sides agree.
 */
import { z } from 'zod';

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

export const hostKickSchema = z.object({ playerId: z.string().min(1).max(64) });

/** Round 1 (stub). Later stages add photo upload or a saved preset. */
export const createSubmissionSchema = z.object({
  kind: z.literal('stub'),
  label: z.string().trim().max(40).optional(),
});

/** Round 2: one answer per call, about the assigned friend. */
export const surveySubmissionSchema = z.object({
  questionIndex: z.number().int().min(0).max(20),
  answer: z.string().trim().max(SURVEY_ANSWER_MAX_LENGTH),
});

/** Round 3: keep exactly 3 of the 5 offered cards. */
export const draftSubmissionSchema = z.object({
  picks: z
    .array(z.number().int().min(0).max(DRAFT_OFFERED - 1))
    .length(DRAFT_KEEP)
    .refine((p) => new Set(p).size === p.length, 'Picks must be different cards'),
});

/** Round 4 (stub): a fighter says they are ready for their match. */
export const tournamentSubmissionSchema = z.object({ ready: z.literal(true) });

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
}

export interface StubCard {
  id: number;
  name: string;
  /** Vague type shown in the blind draft, e.g. "Projectile?" */
  type: string;
  cooldown: number;
  hint: string;
}

/** What only one player sees. */
export interface PrivateState {
  playerId: string;
  name: string;
  phase: Phase;
  create: { submitted: boolean } | null;
  survey: {
    targetId: string;
    targetName: string;
    questions: string[];
    answers: (string | null)[];
  } | null;
  draft: { cards: StubCard[]; picks: number[] | null } | null;
  /** Set when this player fights in the current match. */
  match: { index: number; opponentId: string; ready: boolean } | null;
}

/** Extra data the big screen gets (not shown to players). */
export interface HostState {
  surveyAnswers: { authorId: string; targetId: string; question: string; answer: string }[];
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
  'host:resume': (input: HostResumeInput, ack: Ack<HostCreated>) => void;
  'host:start': (ack: Ack) => void;
  'host:skip': (ack: Ack) => void;
  'host:kick': (input: { playerId: string }, ack: Ack) => void;
  'host:restart': (ack: Ack) => void;
  'host:close': (ack: Ack) => void;

  'player:join': (input: PlayerJoinInput, ack: Ack<PlayerJoined>) => void;
  'player:resume': (input: PlayerResumeInput, ack: Ack<PlayerJoined>) => void;
  'player:start': (ack: Ack) => void;
  'player:submit': (input: PlayerSubmitInput, ack: Ack) => void;
  'player:leave': (ack: Ack) => void;

  'time:ping': (clientNow: number, ack: (serverNow: number) => void) => void;
}

export interface ServerToClientEvents {
  'room:state': (state: RoomState) => void;
  'player:private': (state: PrivateState) => void;
  'host:private': (state: HostState) => void;
  /** This session was opened on another tab or device. */
  'session:replaced': () => void;
  'room:closed': (reason: string) => void;
  'player:kicked': () => void;
}
