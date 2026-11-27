/**
 * Status for the Mac menu bar app (tools/menubar): server mode, join link, the active room's
 * code, player count and ping. Host computer only, like the AI settings API.
 */
import type { FastifyInstance } from 'fastify';
import { isHostRequest } from './ai/routes.ts';
import type { RoomManager } from './rooms/RoomManager.ts';

export interface LauncherStatusDeps {
  manager: RoomManager;
  publicUrl: () => string;
  joinUrl: (code: string) => string;
}

const startedAt = Date.now();

export function registerLauncherRoutes(app: FastifyInstance, deps: LauncherStatusDeps) {
  app.get('/api/launcher/status', (req, reply) => {
    if (!isHostRequest(req)) return reply.code(403).send({ ok: false, error: 'Only on the host computer.' });
    const publicUrl = deps.publicUrl();
    const rooms = deps.manager.all().map((room) => {
      const people = [...room.players.values()].filter((p) => !p.bot);
      const pings = people.map((p) => room.lag.ping(p.id)).filter((x): x is number => x !== null);
      return {
        code: room.code,
        phase: room.phase,
        hostConnected: room.hostSocketId !== null,
        players: people.length,
        connected: people.filter((p) => p.connected).length,
        bots: room.players.size - people.length,
        joinUrl: deps.joinUrl(room.code),
        ping: pings.length ? Math.round(pings.reduce((a, b) => a + b, 0) / pings.length) : null,
        pingMax: pings.length ? Math.max(...pings) : null,
      };
    });
    // The room on the big screen first, then the busiest.
    rooms.sort((a, b) => Number(b.hostConnected) - Number(a.hostConnected) || b.connected - a.connected);
    return reply.header('cache-control', 'no-store').send({
      ok: true,
      game: 'party-fighter',
      pid: process.pid,
      upSec: Math.round((Date.now() - startedAt) / 1000),
      publicUrl,
      mode: /\.trycloudflare\.com/.test(publicUrl) ? 'online' : /localhost|127\.0\.0\.1/.test(publicUrl) ? 'local' : 'lan',
      rooms,
    });
  });
}
