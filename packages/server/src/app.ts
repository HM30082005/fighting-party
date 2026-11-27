import { networkInterfaces } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import {
  type ClientToServerEvents,
  type HostSettingsInput,
  PLAYER_COLORS,
  fightInputSchema,
  reactionSchema,
  type ServerToClientEvents,
  hostKickSchema,
  hostAddBotSchema,
  hostResumeSchema,
  padAttachSchema,
  padInputSchema,
  pauseSchema,
  buildLearnBook,
  playerJoinSchema,
  playerResumeSchema,
  viewerWatchSchema,
} from '@fp/shared';
import Fastify from 'fastify';
import QRCode from 'qrcode';
import { Server, type Socket } from 'socket.io';
import { AIService } from './ai/AIService.ts';
import { registerAIRoutes } from './ai/routes.ts';
import { registerLauncherRoutes } from './launcherStatus.ts';
import { createFighterMaker } from './fighters/FighterMaker.ts';
import { createAbilityAI } from './abilities/AbilityMaker.ts';
import { createSurveyAI } from './survey/SurveyWriter.ts';
import { DEFAULT_TIMINGS, GameError, type Room, type RoomOptions, type Timings } from './rooms/Room.ts';
import { RoomManager } from './rooms/RoomManager.ts';
import { Storage } from './storage.ts';
import { storageLibrary } from './presets/presets.ts';
import { registerPresetRoutes } from './presets/routes.ts';
import { createBotFighterMaker } from './bots/bots.ts';

export interface GameServerOptions {
  port?: number;
  host?: string;
  dbPath?: string;
  timings?: Partial<Timings>;
  random?: () => number;
  roomIdleMs?: number;
  sweepEveryMs?: number;
  /** How often fighters' phones are pinged to measure lag. */
  pingEveryMs?: number;
  logger?: boolean;
  /** The AI layer (stage 5). Default: settings and cache in the database's folder (memory only for an in-memory db). */
  ai?: AIService;
  /** Deals draft cards (tests use fixed kits). Default: balanced kits from the ability library. */
  dealKit?: RoomOptions['dealKit'];
  /** Invents bots' fighters (tests pass a quick one). Default: the AI (invent-character + dress-fighter). */
  botFighter?: RoomOptions['botFighter'];
}

interface SocketData {
  /** pad = the PC play page (stage 11): watches like a viewer, plays as its player. */
  role?: 'host' | 'player' | 'viewer' | 'pad';
  roomCode?: string;
  playerId?: string;
}

type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));
/** Free pixel fonts (SIL Open Font License), served from npm packages so the game works offline. */
const require = createRequire(import.meta.url);
const FONT_DIRS = {
  'press-start-2p': dirname(require.resolve('@fontsource/press-start-2p/package.json')),
  vt323: dirname(require.resolve('@fontsource/vt323/package.json')),
};
/** The phone controller (packages/controller), served at / and /c/. */
const CONTROLLER_DIR = fileURLToPath(new URL('../../controller/public', import.meta.url));

/** Best guess at the laptop's address on the home network, for friends on the same Wi-Fi. */
export function lanAddress(): string | null {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  return null;
}

/** Small token bucket per socket so one misbehaving phone can't flood the host. */
function rateLimiter(perSecond: number, burst: number) {
  let tokens = burst;
  let last = Date.now();
  return () => {
    const now = Date.now();
    tokens = Math.min(burst, tokens + ((now - last) / 1000) * perSecond);
    last = now;
    if (tokens < 1) return false;
    tokens -= 1;
    return true;
  };
}

export async function createGameServer(options: GameServerOptions = {}) {
  const timings: Timings = { ...DEFAULT_TIMINGS, ...options.timings };
  const storage = new Storage(options.dbPath ?? ':memory:');
  const dbPath = options.dbPath ?? ':memory:';
  const ai =
    options.ai ??
    new AIService({ dataDir: dbPath === ':memory:' ? null : dirname(resolve(dbPath)), log: (m) => console.log(`[party] ${m}`) });
  const app = Fastify({ logger: options.logger ?? false });

  let publicBaseUrl = '';
  const joinUrlFor = (code: string) => `${publicBaseUrl}/?room=${code}`;

  // Coalesce many changes in one tick into a single broadcast per room.
  const dirty = new Set<Room>();
  let flushScheduled = false;
  const markDirty = (room: Room) => {
    dirty.add(room);
    if (!flushScheduled) {
      flushScheduled = true;
      queueMicrotask(flush);
    }
  };

  const persistRooms = dbPath !== ':memory:';
  const checkpointedFight = new WeakMap<Room, number>();
  function saveCheckpoint(room: Room) {
    if (!persistRooms) return;
    const fightId = room.checkpointFightId;
    if (fightId !== null && checkpointedFight.get(room) === fightId) return;
    try {
      storage.saveRoom(room.checkpoint());
      if (fightId !== null) checkpointedFight.set(room, fightId);
      else checkpointedFight.delete(room);
    } catch (error) {
      app.log.error(error, 'Failed to save room checkpoint');
    }
  }

  const manager = new RoomManager({
    timings,
    random: options.random ?? Math.random,
    roomIdleMs: options.roomIdleMs ?? 30 * 60_000,
    onChange: (room) => {
      saveCheckpoint(room);
      markDirty(room);
    },
    onDelete: persistRooms ? (code) => storage.deleteRoom(code) : undefined,
    makeFighter: createFighterMaker(ai, (m) => console.log(`[party] ${m}`)),
    survey: createSurveyAI(ai, (m) => console.log(`[party] ${m}`)),
    dealKit: options.dealKit,
    abilities: createAbilityAI(ai, (m) => console.log(`[party] ${m}`)),
    presets: storageLibrary(storage, (m) => console.log(`[party] ${m}`)),
    botFighter: options.botFighter ?? createBotFighterMaker(ai, (m) => console.log(`[party] ${m}`)),
    log: (m) => console.log(`[party] ${m}`),
    onHit: (room, { victimId, hit }) => {
      const sid = room.players.get(victimId)?.socketId;
      const pad = room.padSocket(victimId);
      // The phone vibrates; the PC play page rumbles the gamepad.
      if (sid || pad) io.to([sid, pad].filter((x): x is string => !!x)).emit('fight:hit', hit);
    },
    // Fight frames go to the big screen only; phones get health and cooldowns via their private state.
    onFrame: (room, frame) => {
      const to = io.to(`watch:${room.code}`);
      (room.hostSocketId ? to.to(room.hostSocketId) : to).volatile.emit('fight:frame', frame);
    },
    onGameEnd: (summary) => {
      try {
        storage.recordCompletedGame(summary);
      } catch (e) {
        app.log.error(e, 'Failed to record game');
      }
    },
  });

  if (persistRooms) {
    for (const checkpoint of storage.loadRooms((code) => app.log.error({ code }, 'Invalid room checkpoint'))) {
      try {
        manager.restore(checkpoint);
      } catch (error) {
        app.log.error(error, 'Failed to restore room checkpoint');
      }
    }
  }

  await app.register(fastifyStatic, { root: PUBLIC_DIR, index: false });
  // no-cache: phones always check for a newer controller, so a reload picks up changes.
  await app.register(fastifyStatic, {
    root: CONTROLLER_DIR,
    prefix: '/c/',
    decorateReply: false,
    cacheControl: false,
    setHeaders: (reply) => void reply.header('cache-control', 'no-cache'),
  });
  for (const [name, root] of Object.entries(FONT_DIRS)) {
    await app.register(fastifyStatic, { root, prefix: `/fonts/${name}/`, decorateReply: false, allowedPath: (p) => /^\/(index\.css|files\/[\w.-]+\.woff2?)$/.test(p) });
  }
  app.get('/', (_req, reply) => reply.header('cache-control', 'no-cache').sendFile('index.html', CONTROLLER_DIR));
  /** Colours already taken, so the join screen can grey them out. */
  app.get<{ Params: { code: string } }>('/api/rooms/:code', (req, reply) => {
    const room = manager.get(req.params.code);
    if (!room) return reply.code(404).send({ ok: false, error: 'No such room' });
    const taken = [...room.players.values()].map((p) => p.color.toLowerCase());
    return { ok: true, code: room.code, phase: room.phase, language: room.language, players: room.players.size, colors: PLAYER_COLORS, taken };
  });
  app.get('/host', (_req, reply) => reply.sendFile('host.html'));
  registerAIRoutes(app, ai);
  registerLauncherRoutes(app, { manager, publicUrl: () => publicBaseUrl, joinUrl: joinUrlFor });
  registerPresetRoutes(app, storage, manager);
  // Spectator page for friends far away: the same big screen, live from the server (no stream delay).
  app.get('/watch', (_req, reply) => reply.sendFile('host.html'));
  // Stage 11: the PC play page. The same live big screen, plus this browser's player's gamepad / keyboard.
  app.get('/pc', (_req, reply) => reply.header('cache-control', 'no-cache').sendFile('pc.html'));
  /** AI-drawn art of the drafted abilities (stage 9), fetched by the big screen when artVersion changes. */
  app.get<{ Params: { code: string } }>('/api/rooms/:code/art', (req, reply) => {
    const room = manager.get(req.params.code);
    if (!room) return reply.code(404).send({ ok: false, error: 'No such room' });
    return reply.header('cache-control', 'no-store').send({ ok: true, art: room.artFor() });
  });
  /** All-time ability results (stage 10): how often each ability was used and won. */
  app.get('/api/stats/abilities', () => ({ ok: true, abilities: storage.abilityStats(100) }));
  /** Stage 12: the Learn pages (every effect and how effects interact), for phones, PCs and the big screen. */
  const learnBooks = { en: buildLearnBook(), ru: buildLearnBook('ru') };
  app.get<{ Querystring: { lang?: string } }>('/api/learn', (req, reply) =>
    reply.header('cache-control', 'no-cache').send({ ok: true, book: learnBooks[req.query.lang === 'ru' ? 'ru' : 'en'] }));
  app.get('/api/health', () => ({ ok: true, game: 'party-fighter', rooms: manager.all().length }));
  app.get<{ Params: { code: string } }>('/api/rooms/:code/qr.svg', async (req, reply) => {
    const room = manager.get(req.params.code);
    if (!room) return reply.code(404).send('No such room');
    const svg = await QRCode.toString(joinUrlFor(room.code), { type: 'svg', margin: 1 });
    return reply.type('image/svg+xml').send(svg);
  });

  const io = new Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>(app.server, {
    // Phones lock their screens; keep the session alive a bit longer than the default.
    pingInterval: 10_000,
    pingTimeout: 20_000,
    connectionStateRecovery: { maxDisconnectionDuration: 2 * 60_000 },
    // Round 1 photos (the phone shrinks them to about 150 KB; the schema allows up to 2 MB of text).
    maxHttpBufferSize: 3e6,
  });

  function flush() {
    flushScheduled = false;
    for (const room of dirty) {
      if (room.isClosed) continue;
      io.to(`room:${room.code}`).emit('room:state', room.publicState(joinUrlFor(room.code)));
      for (const p of room.players.values()) {
        const pad = room.padSocket(p.id);
        if (!p.socketId && !pad) continue;
        const priv = room.privateState(p.id);
        if (!priv) continue;
        if (p.socketId) io.to(p.socketId).emit('player:private', priv);
        if (pad) io.to(pad).emit('player:private', priv);
      }
      if (room.hostSocketId) io.to(room.hostSocketId).emit('host:private', room.hostState());
    }
    dirty.clear();
  }

  /** Wrap a handler so errors (including GameError) come back as { ok: false }. */
  // Typed loosely on purpose: every input is validated with Zod inside the handler.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function handle(fn: (...args: any[]) => object | void): (...args: any[]) => void {
    const allow = rateLimiter(20, 40);
    return (...args: unknown[]) => {
      const ack = args[args.length - 1];
      const reply = typeof ack === 'function' ? (ack as (r: unknown) => void) : () => {};
      if (!allow()) return reply({ ok: false, error: 'Slow down!' });
      try {
        const result = fn(...args.slice(0, -1));
        reply({ ok: true, ...(result ?? {}) });
      } catch (e) {
        if (!(e instanceof GameError)) app.log.error(e);
        const msg = e instanceof GameError ? e.message : 'Something went wrong on the host.';
        reply({ ok: false, error: msg });
      }
    };
  }

  function requireRoom(socket: GameSocket): Room {
    const room = socket.data.roomCode ? manager.get(socket.data.roomCode) : undefined;
    if (!room || room.isClosed) throw new GameError('You are not in a room.');
    return room;
  }

  function requireHost(socket: GameSocket): Room {
    if (socket.data.role !== 'host') throw new GameError('Only the host can do that.');
    return requireRoom(socket);
  }

  function attachHost(socket: GameSocket, room: Room) {
    if (room.hostSocketId && room.hostSocketId !== socket.id) {
      io.to(room.hostSocketId).emit('session:replaced');
      io.sockets.sockets.get(room.hostSocketId)?.disconnect(true);
    }
    socket.data = { role: 'host', roomCode: room.code };
    void socket.join(`room:${room.code}`);
    room.setHostSocket(socket.id);
  }

  function attachPlayer(socket: GameSocket, room: Room, playerId: string) {
    const p = room.players.get(playerId)!;
    if (p.socketId && p.socketId !== socket.id) {
      // Same player opened the game on another tab/phone: newest wins.
      io.to(p.socketId).emit('session:replaced');
      io.sockets.sockets.get(p.socketId)?.disconnect(true);
    }
    socket.data = { role: 'player', roomCode: room.code, playerId };
    void socket.join(`room:${room.code}`);
    room.bindSocket(playerId, socket.id);
  }

  function parse<T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { issues: { message: string }[] } } }, v: unknown): T {
    const r = schema.safeParse(v);
    if (!r.success) throw new GameError(r.error.issues[0]?.message ?? 'Invalid input.');
    return r.data;
  }

  io.on('connection', (socket: GameSocket) => {
    if (socket.recovered && socket.data.roomCode) {
      // Socket.IO restored the session after a short drop; re-mark as connected.
      const room = manager.get(socket.data.roomCode);
      if (room && socket.data.role === 'host') room.setHostSocket(socket.id);
      if (room && socket.data.role === 'player' && socket.data.playerId) room.bindSocket(socket.data.playerId, socket.id);
      if (room && socket.data.role === 'pad' && socket.data.playerId) room.bindPad(socket.data.playerId, socket.id);
    }

    socket.on('time:ping', (_clientNow, ack) => typeof ack === 'function' && ack(Date.now()));

    // ---------------- host ----------------
    socket.on(
      'host:create',
      handle(() => {
        const room = manager.create();
        attachHost(socket, room);
        return { roomCode: room.code, hostToken: room.hostToken };
      }),
    );

    socket.on(
      'host:resume',
      handle((input: unknown) => {
        const { roomCode, hostToken } = parse(hostResumeSchema, input);
        const room = manager.get(roomCode);
        if (!room || room.hostToken !== hostToken) throw new GameError('That room no longer exists.');
        const recovered = room.awaitingRecovery;
        attachHost(socket, room);
        return { roomCode: room.code, hostToken: room.hostToken, recovered };
      }),
    );

    socket.on('host:start', handle(() => void requireHost(socket).start()));
    socket.on('host:skip', handle(() => void requireHost(socket).skip()));
    socket.on('host:restart', handle(() => void requireHost(socket).restart()));
    socket.on('host:settings', handle((input: unknown) => void requireHost(socket).setSettings(input as HostSettingsInput)));
    socket.on('host:pause', handle((input: unknown) => void requireHost(socket).setPause(null, parse(pauseSchema, input).on)));
    socket.on(
      'host:addBot',
      handle((input: unknown) => {
        const room = requireHost(socket);
        const { level } = parse(hostAddBotSchema, input);
        if (room.phase !== 'lobby') throw new GameError('Bots can only join in the lobby.');
        return { playerId: room.addBot(level).id };
      }),
    );
    socket.on(
      'host:kick',
      handle((input: unknown) => {
        const room = requireHost(socket);
        const { playerId } = parse(hostKickSchema, input);
        const sid = room.players.get(playerId)?.socketId;
        room.removePlayer(playerId);
        if (sid) {
          io.to(sid).emit('player:kicked');
          io.sockets.sockets.get(sid)?.leave(`room:${room.code}`);
        }
      }),
    );
    socket.on(
      'host:close',
      handle(() => {
        const room = requireHost(socket);
        io.to(`room:${room.code}`).emit('room:closed', 'The host closed the room.');
        io.in(`room:${room.code}`).socketsLeave(`room:${room.code}`);
        manager.delete(room.code);
      }),
    );

    // ---------------- players ----------------
    socket.on(
      'player:join',
      handle((input: unknown) => {
        const { roomCode, name, color } = parse(playerJoinSchema, input);
        const room = manager.get(roomCode);
        if (!room) throw new GameError(`No room with code ${roomCode}. Check the big screen!`);
        const player = room.addPlayer(name, color);
        attachPlayer(socket, room, player.id);
        return { playerId: player.id, sessionToken: player.sessionToken, roomCode: room.code };
      }),
    );

    socket.on(
      'player:resume',
      handle((input: unknown) => {
        const { roomCode, sessionToken } = parse(playerResumeSchema, input);
        const room = manager.get(roomCode);
        const player = room?.findBySession(sessionToken);
        if (!room || !player) throw new GameError('Your old session has ended. Join again!');
        attachPlayer(socket, room, player.id);
        return { playerId: player.id, sessionToken: player.sessionToken, roomCode: room.code };
      }),
    );

    socket.on(
      'player:start',
      handle(() => {
        const room = requireRoom(socket);
        if (socket.data.role !== 'player' || room.vipId() !== socket.data.playerId) {
          throw new GameError('Only the VIP (first player) can start from their phone.');
        }
        room.start();
      }),
    );

    socket.on(
      'player:submit',
      handle((input: unknown) => {
        const room = requireRoom(socket);
        if (socket.data.role !== 'player' || !socket.data.playerId) throw new GameError('Join the room first.');
        room.submit(socket.data.playerId, input as never);
      }),
    );

    socket.on(
      'player:presets',
      handle(() => {
        const room = requireRoom(socket);
        if (socket.data.role !== 'player' || !socket.data.playerId) throw new GameError('Join the room first.');
        return { presets: room.presetList(socket.data.playerId) };
      }),
    );

    socket.on(
      'player:saveFighter',
      handle(() => {
        const room = requireRoom(socket);
        if (socket.data.role !== 'player' || !socket.data.playerId) throw new GameError('Join the room first.');
        return room.saveFighter(socket.data.playerId);
      }),
    );

    socket.on(
      'player:leave',
      handle(() => {
        const room = requireRoom(socket);
        const id = socket.data.playerId;
        if (!id) throw new GameError('Join the room first.');
        if (room.phase === 'lobby') room.removePlayer(id);
        else room.unbindSocket(id, socket.id);
        void socket.leave(`room:${room.code}`);
        socket.data = {};
      }),
    );

    // Gamepad: no ack and a roomier rate limit, since it carries every press and release.
    const allowInput = rateLimiter(60, 60);
    socket.on('player:input', (input: unknown) => {
      const { roomCode, role, playerId } = socket.data;
      if (role !== 'player' || !playerId || !roomCode || !allowInput()) return;
      const parsed = fightInputSchema.safeParse(input);
      if (!parsed.success) return;
      const room = manager.get(roomCode);
      room?.notePhoneInput(playerId, socket.id);
      room?.input(playerId, parsed.data.button, parsed.data.down, parsed.data.t);
    });
    socket.on('player:releaseAll', () => {
      const { roomCode, role, playerId } = socket.data;
      if (role === 'player' && playerId && roomCode) manager.get(roomCode)?.releaseAll(playerId);
    });

    // Spectators (/watch): get the public room state, fight frames and reactions. No controls.
    socket.on(
      'viewer:watch',
      handle((input: unknown) => {
        const { roomCode } = parse(viewerWatchSchema, input);
        const room = manager.get(roomCode);
        if (!room) throw new GameError('No room with that code. Check the code on the big screen.');
        if (socket.data.roomCode) throw new GameError('Already following a room.');
        socket.data = { role: 'viewer', roomCode: room.code };
        void socket.join(`room:${room.code}`);
        void socket.join(`watch:${room.code}`);
        socket.emit('room:state', room.publicState(joinUrlFor(room.code)));
      }),
    );

    // ---------------- PC play page (stage 11) ----------------
    // Attaches with the session this browser's game page saved, so nobody can play as someone else.
    socket.on(
      'pad:attach',
      handle((input: unknown) => {
        const { roomCode, sessionToken } = parse(padAttachSchema, input);
        const room = manager.get(roomCode);
        const player = room?.findBySession(sessionToken);
        if (!room || !player) throw new GameError('Your game has ended. Join again on the game page, then come back here.');
        if (socket.data.roomCode && (socket.data.role !== 'pad' || socket.data.roomCode !== room.code)) throw new GameError('Already following a room.');
        socket.data = { role: 'pad', roomCode: room.code, playerId: player.id };
        void socket.join(`room:${room.code}`);
        void socket.join(`watch:${room.code}`);
        const old = room.bindPad(player.id, socket.id);
        if (old) {
          io.to(old).emit('pad:replaced');
          const oldSock = io.sockets.sockets.get(old);
          if (oldSock) {
            oldSock.data = {};
            oldSock.leave(`room:${room.code}`);
            oldSock.leave(`watch:${room.code}`);
          }
        }
        socket.emit('room:state', room.publicState(joinUrlFor(room.code)));
        const priv = room.privateState(player.id);
        if (priv) socket.emit('player:private', priv);
        return { playerId: player.id, roomCode: room.code };
      }),
    );
    const allowPad = rateLimiter(60, 60);
    socket.on('pad:input', (input: unknown) => {
      const { roomCode, role, playerId } = socket.data;
      if (role !== 'pad' || !playerId || !roomCode || !allowPad()) return;
      const parsed = padInputSchema.safeParse(input);
      if (!parsed.success) return;
      const { source, button, down, t } = parsed.data;
      manager.get(roomCode)?.padInput(playerId, source, button, down, t, socket.id);
    });
    socket.on('pad:releaseAll', () => {
      const { roomCode, role, playerId } = socket.data;
      if (role === 'pad' && playerId && roomCode) manager.get(roomCode)?.releaseAll(playerId);
    });
    socket.on(
      'pad:ready',
      handle(() => {
        const room = requireRoom(socket);
        if (socket.data.role !== 'pad' || !socket.data.playerId) throw new GameError('Open this page from the game page first.');
        room.submit(socket.data.playerId, { phase: 'tournament', data: { ready: true } });
      }),
    );

    // Stage 12: pause / unpause the live fight, from a phone or the PC play page.
    const pauseHandler = handle((input: unknown) => {
      const room = requireRoom(socket);
      if ((socket.data.role !== 'player' && socket.data.role !== 'pad') || !socket.data.playerId) throw new GameError('Join the room first.');
      room.setPause(socket.data.playerId, parse(pauseSchema, input).on);
    });
    socket.on('player:pause', pauseHandler);
    socket.on('pad:pause', pauseHandler);

    const allowReaction = rateLimiter(2, 4);
    socket.on(
      'player:react',
      handle((input: unknown) => {
        const room = requireRoom(socket);
        if ((socket.data.role !== 'player' && socket.data.role !== 'pad') || !socket.data.playerId) throw new GameError('Join the room first.');
        const { emoji } = parse(reactionSchema, input);
        if (!allowReaction()) throw new GameError('Easy there!');
        const to = io.to(`watch:${room.code}`);
        (room.hostSocketId ? to.to(room.hostSocketId) : to).emit('room:reaction', { playerId: socket.data.playerId, emoji });
      }),
    );

    socket.on('disconnect', () => {
      const { roomCode, role, playerId } = socket.data;
      const room = roomCode ? manager.get(roomCode) : undefined;
      if (!room) return;
      if (role === 'host' && room.hostSocketId === socket.id) room.setHostSocket(null);
      if (role === 'player' && playerId) room.unbindSocket(playerId, socket.id);
      if (role === 'pad' && playerId) room.unbindPad(playerId, socket.id);
    });
  });

  const sweeper = setInterval(() => {
    try {
      manager.sweep();
    } catch (error) {
      app.log.error(error, 'Failed to clean up rooms');
    }
  }, options.sweepEveryMs ?? 10_000);
  // Measure the round trip to both fighters' phones while a match is on (see fight/lag.ts).
  const pinger = setInterval(() => {
    for (const room of manager.all()) {
      for (const playerId of room.pingTargets()) {
        // Measure wherever their presses come from: the phone or the PC play page.
        const sid = room.pingSocket(playerId);
        const sock = sid ? io.sockets.sockets.get(sid) : undefined;
        if (!sock) continue;
        const t0 = performance.now();
        sock.timeout(3000).emit('net:ping', (err: Error | null) => {
        // Through the Cloudflare tunnel the request carries cf-* headers; on the same Wi-Fi it doesn't.
        const via = sock.handshake.headers['cf-ray'] || sock.handshake.headers['cf-connecting-ip'] ? 'tunnel' : 'direct';
        if (!err) room.notePing(playerId, performance.now() - t0, via);
        });
      }
    }
  }, options.pingEveryMs ?? 1000);
  pinger.unref?.();
  sweeper.unref();

  await app.listen({ port: options.port ?? 3030, host: options.host ?? '0.0.0.0' });
  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : (options.port ?? 3030);
  const localUrl = `http://localhost:${port}`;
  publicBaseUrl = localUrl;

  return {
    app,
    io,
    manager,
    storage,
    ai,
    port,
    localUrl,
    /** Change the address shown in join links and QR codes (e.g. once the tunnel is up). */
    setPublicUrl(url: string) {
      publicBaseUrl = url.replace(/\/$/, '');
      for (const room of manager.all()) markDirty(room);
    },
    get publicUrl() {
      return publicBaseUrl;
    },
    async close() {
      clearInterval(sweeper);
      clearInterval(pinger);
      for (const room of manager.all()) {
        saveCheckpoint(room);
        room.close();
      }
      await new Promise<void>((r) => io.close(() => r()));
      await app.close().catch(() => {});
      storage.close();
    },
  };
}

export type GameServer = Awaited<ReturnType<typeof createGameServer>>;
