/**
 * The host's saved-fighter page (/fighters): list, download and delete, on the host computer only.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGameServer } from '../src/app.ts';
import { AIService } from '../src/ai/AIService.ts';
import { libraryKit } from '../src/abilities/library.ts';
import { randomLook } from '../src/fighters/looks.ts';
import { makePresetFile, readPreset } from '../src/presets/presets.ts';
import { mulberry32 } from '../src/fight/FightSim.ts';

const fighter = (name: string) =>
  makePresetFile({
    name,
    look: randomLook(name),
    about: 'a test fighter',
    abilities: libraryKit(mulberry32(3)).map((k) => ({ ability: k.ability, icon: null, thing: null, impact: null })),
    picks: [0, 1, 2],
  });

describe('saved fighters page', () => {
  let server: Awaited<ReturnType<typeof createGameServer>>;
  beforeAll(async () => {
    server = await createGameServer({ port: 0, host: '127.0.0.1', ai: new AIService({ dataDir: mkdtempSync(join(tmpdir(), 'fp-lib-test-')), settings: { primary: 'fake', fallbacks: [] } }) });
  });
  afterAll(() => server.close());

  const local = { host: 'localhost:3030' };
  const get = (url: string, headers: Record<string, string> = local) => server.app.inject({ url, headers });
  const del = (url: string, headers: Record<string, string> = { ...local, 'x-fp-host': '1' }) => server.app.inject({ method: 'DELETE', url, headers });

  it('lists, downloads and deletes saved fighters', async () => {
    const a = server.storage.putPreset(fighter('Misha'));
    const b = server.storage.putPreset(fighter('Ana'));
    server.storage.savePreset('Broken', { nope: true });

    const list = (await get('/api/presets')).json();
    expect(list.fighters.map((f: { name: string }) => f.name)).toEqual(['Broken', 'Ana', 'Misha']);
    expect(list.fighters[0].broken).toBeTruthy();
    expect(list.fighters[1]).toMatchObject({ id: b, broken: null, inUse: [] });
    expect(list.fighters[1].abilities).toHaveLength(5);

    const file = await get(`/api/presets/${a}/file`);
    expect(file.headers['content-disposition']).toContain('Misha.fighter.json');
    expect(readPreset(JSON.parse(file.body)).name).toBe('Misha'); // phones can load it back

    expect((await del(`/api/presets/${a}`)).json()).toEqual({ ok: true });
    expect(server.storage.getPreset(a)).toBeNull();
    expect((await del(`/api/presets/${a}`)).statusCode).toBe(404);
    expect((await del('/api/presets/abc')).statusCode).toBe(404);
    // Broken rows can be deleted too.
    expect((await del(`/api/presets/${list.fighters[0].id}`)).statusCode).toBe(200);
    expect((await get('/api/presets')).json().fighters.map((f: { name: string }) => f.name)).toEqual(['Ana']);
    expect((await get('/fighters')).statusCode).toBe(200);
  });

  it('shows which rooms are playing a fighter', async () => {
    const id = server.storage.putPreset(fighter('Cat'));
    const room = server.manager.create();
    const p = room.addPlayer('Cat');
    room.addPlayer('Dan');
    room.start();
    room.submit(p.id, { phase: 'create', data: { kind: 'preset', id } });
    const entry = (await get('/api/presets')).json().fighters.find((f: { id: number }) => f.id === id);
    expect(entry.inUse).toEqual([room.code]);
    // Deleting it doesn't take it away mid-game.
    expect((await del(`/api/presets/${id}`)).statusCode).toBe(200);
    expect(p.preset?.file.name).toBe('Cat');
    room.close();
  });

  it('never answers phones, the tunnel or other websites', async () => {
    const id = server.storage.putPreset(fighter('Eve'));
    const tunnel = { host: 'abc.trycloudflare.com', 'cf-connecting-ip': '1.2.3.4', 'x-fp-host': '1' };
    expect((await get('/api/presets', tunnel)).statusCode).toBe(403);
    expect((await get('/fighters', tunnel)).statusCode).toBe(403);
    expect((await get(`/api/presets/${id}/file`, tunnel)).statusCode).toBe(403);
    expect((await del(`/api/presets/${id}`, tunnel)).statusCode).toBe(403);
    expect((await del(`/api/presets/${id}`, { host: '192.168.1.20:3030', 'x-fp-host': '1' })).statusCode).toBe(403);
    // Without the custom header (a form or link from another website): refused.
    expect((await del(`/api/presets/${id}`, local)).statusCode).toBe(403);
    expect(server.storage.getPreset(id)).not.toBeNull();
  });
});
