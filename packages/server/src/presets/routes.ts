/**
 * The host's saved-fighter library page (/fighters): list, download and delete saved fighters.
 * Same rule as the AI settings: only a browser on the host's own computer (http://localhost)
 * gets an answer, so players on the tunnel or the Wi-Fi can't delete anyone's fighter.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { isHostRequest } from '../ai/routes.ts';
import type { RoomManager } from '../rooms/RoomManager.ts';
import type { Storage } from '../storage.ts';
import { readPreset } from './presets.ts';

export interface LibraryEntry {
  id: number;
  name: string;
  savedAt: number;
  /** null when the row can't be read any more (it can still be deleted). */
  look: unknown;
  abilities: string[];
  broken: string | null;
  /** Rooms where someone is playing this fighter right now. */
  inUse: string[];
}

export function registerPresetRoutes(app: FastifyInstance, storage: Storage, manager: RoomManager) {
  const guard = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!isHostRequest(req)) return reply.code(403).send({ ok: false, error: 'Saved fighters can only be managed on the host computer (http://localhost).' });
  };
  const idOf = (raw: string) => (/^\d{1,9}$/.test(raw) ? Number(raw) : null);

  /** Which rooms have each saved fighter loaded (people and bots). */
  const inUse = () => {
    const map = new Map<number, string[]>();
    for (const room of manager.all()) {
      if (room.isClosed) continue;
      for (const p of room.players.values()) {
        const id = p.preset?.id;
        if (id == null) continue;
        const list = map.get(id) ?? [];
        if (!list.includes(room.code)) list.push(room.code);
        map.set(id, list);
      }
    }
    return map;
  };

  app.get('/fighters', { preHandler: guard }, (_req, reply) => reply.header('cache-control', 'no-cache').sendFile('fighters.html'));

  app.get('/api/presets', { preHandler: guard }, async (_req, reply) => {
    const used = inUse();
    const fighters: LibraryEntry[] = storage.listPresets().map((row) => {
      try {
        const f = readPreset(row.data);
        return { id: row.id, name: f.name, savedAt: f.savedAt, look: f.look, abilities: f.abilities.map((a) => a.ability.name), broken: null, inUse: used.get(row.id) ?? [] };
      } catch (e) {
        return { id: row.id, name: row.name, savedAt: row.createdAt, look: null, abilities: [], broken: (e as Error).message, inUse: used.get(row.id) ?? [] };
      }
    });
    return reply.header('cache-control', 'no-store').send({ ok: true, fighters });
  });

  /** The saved fighter as a .fighter.json file (the same file phones export and load). */
  app.get<{ Params: { id: string } }>('/api/presets/:id/file', { preHandler: guard }, (req, reply) => {
    const id = idOf(req.params.id);
    const row = id == null ? null : storage.getPreset(id);
    if (!row) return reply.code(404).send({ ok: false, error: 'No such saved fighter' });
    const name = String((row.data as { name?: unknown })?.name ?? row.name).replace(/[^\w-]+/g, '_') || 'fighter';
    return reply
      .header('content-type', 'application/json; charset=utf-8')
      .header('content-disposition', `attachment; filename="${name}.fighter.json"`)
      .send(JSON.stringify(row.data, null, 2));
  });

  /** Deletes it from the library for good. Someone already playing it keeps it until their game ends. */
  app.delete<{ Params: { id: string } }>('/api/presets/:id', { preHandler: guard }, (req, reply) => {
    const id = idOf(req.params.id);
    if (id == null || !storage.deletePreset(id)) return reply.code(404).send({ ok: false, error: 'No such saved fighter' });
    return { ok: true };
  });
}
