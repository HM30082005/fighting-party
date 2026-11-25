import { readFileSync } from 'node:fs';
import {
  FIGHTER_PALETTE,
  FIGHTER_POSES,
  fighterLookSchema,
  gridPixels,
  nearestPaletteId,
  runDrawCommands,
  type DrawCommand,
  type FighterLook,
} from '@fp/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AIService } from '../src/ai/AIService.ts';
import { FakeProvider } from '../src/ai/providers/fake.ts';
import { FAKE_DRESS, FAKE_SHEET, dressAnswerSchema, type CharacterSheet } from '../src/ai/tasks.ts';
import { ProviderError } from '../src/ai/types.ts';
import { createFighterMaker, type FighterMakerFn, type MakeResult } from '../src/fighters/FighterMaker.ts';
import { compileDress, lookFromSheet, randomLook } from '../src/fighters/looks.ts';
import { DEFAULT_TIMINGS, Room } from '../src/rooms/Room.ts';
// The browser renderer is plain JS; the tests draw with it on a recording canvas.
// @ts-expect-error no types for the browser module
import { PALETTE, drawFighter, defaultLook } from '../public/theme/fighter.js';

afterEach(() => vi.useRealTimers());

const cmd = (op: DrawCommand['op'], x = 0, y = 0, x2 = 0, y2 = 0, c = 6): DrawCommand => ({ op, x, y, x2, y2, c });
const PHOTO = 'data:image/jpeg;base64,' + Buffer.from('not really a jpeg').toString('base64');
const ok = (v: unknown) => ({ json: v, text: JSON.stringify(v) });

describe('drawing commands', () => {
  it('draw rects, lines, outlines and mirrors on the grid', () => {
    const g = runDrawCommands([cmd('rect', 1, 1, 2, 2, 16), cmd('outline', 0, 0, 0, 0, 6)], 6, 4);
    expect(g).toEqual(['.66...', '6gg6..', '6gg6..', '.66...']);
    expect(runDrawCommands([cmd('line', 0, 0, 3, 3, 12)], 4, 4)).toEqual(['c...', '.c..', '..c.', '...c']);
    expect(runDrawCommands([cmd('px', 0, 1, 0, 0, 19), cmd('mirror')], 4, 2)).toEqual(['....', 'j..j']);
    // off-grid pixels are dropped, never wrap
    expect(gridPixels(runDrawCommands([cmd('rect', -5, -5, 20, -1, 1)], 8, 8))).toBe(0);
  });

  it('snaps colours to the locked palette', () => {
    expect(nearestPaletteId('#c0283a')).toBe(16);
    expect(nearestPaletteId('#fefefe')).toBe(12);
    expect(nearestPaletteId('#e0ac69', [0, 1, 2, 3, 4, 5])).toBe(2);
  });

  it('the browser renderer uses the same palette as the server', () => {
    expect(PALETTE).toEqual([...FIGHTER_PALETTE]);
    expect(FIGHTER_PALETTE).toHaveLength(32);
  });
});

describe('looks', () => {
  it('maps a character sheet onto the parts library', () => {
    const sheet: CharacterSheet = {
      ...FAKE_SHEET,
      bodyType: 'round',
      hair: { style: 'long curly', color: '#a0522d' },
      top: { kind: 'zip hoodie', color: '#2ecc40' },
      bottom: { kind: 'denim shorts', color: '#4a6a96' },
      shoes: { kind: 'hiking boots', color: '#6b4226' },
      accessories: [{ kind: 'round glasses', color: '#111111' }, { kind: 'baseball cap', color: '#c0283a' }, { kind: 'gold chain', color: '#e6c35c' }],
      signatureFeature: 'a huge bushy beard',
    };
    const look = lookFromSheet(sheet);
    expect(fighterLookSchema.parse(look)).toEqual(look);
    expect(look).toMatchObject({
      body: 'round',
      hair: { style: 'long', color: 9 },
      top: { style: 'hoodie' },
      bottom: { style: 'shorts', color: 31 },
      shoes: { style: 'boots' },
      eyewear: { style: 'glasses' },
      headwear: { style: 'cap', color: 16 },
      facialHair: { style: 'longBeard' },
    });
    expect(look.extras).toEqual([{ kind: 'chain', color: 10 }]);
  });

  it('random looks are valid and the same for the same seed', () => {
    for (let i = 0; i < 200; i++) {
      const look = randomLook('seed' + i, '#3498db');
      expect(fighterLookSchema.safeParse(look).success).toBe(true);
    }
    expect(randomLook('x')).toEqual(randomLook('x'));
  });

  it("compiles the AI's drawing commands into grids", () => {
    const look = compileDress(FAKE_DRESS);
    expect(fighterLookSchema.parse(look)).toEqual(look);
    expect(look.chest).toHaveLength(8);
    expect(look.chest![2]).toBe('.ccc ccc.'.replace(' ', ''));
    expect(look.item).toBeNull();
    const withItem = compileDress({ ...FAKE_DRESS, item: { anchor: 'hand', commands: [cmd('rect', 0, 0, 5, 9, 30), cmd('outline')] } });
    expect(withItem.item?.anchor).toBe('hand');
    expect(gridPixels(withItem.item!.grid)).toBeGreaterThan(60);
  });

  it('refuses an item too small to see, and a top the same colour as the skin', () => {
    const tiny = dressAnswerSchema.safeParse({ ...FAKE_DRESS, item: { anchor: 'head', commands: [cmd('px', 3, 3, 0, 0, 16)] } });
    expect(tiny.success).toBe(false);
    expect(JSON.stringify(tiny.error?.issues)).toMatch(/only has 1 pixels/);
    const sameAsSkin = dressAnswerSchema.safeParse({ ...FAKE_DRESS, skin: 2, top: { style: 'tshirt', color: 2, trim: 12 } });
    expect(sameAsSkin.success).toBe(false);
  });
});

describe('renderer', () => {
  /** A canvas context that only counts what is drawn and where. */
  function recorder() {
    const rects: [number, number, number, number, string][] = [];
    const ctx = {
      fillStyle: '',
      globalAlpha: 1,
      save() {},
      restore() {},
      fillRect(x: number, y: number, w: number, h: number) {
        rects.push([x, y, w, h, String(this.fillStyle)]);
      },
    };
    return { ctx, rects };
  }
  const looks: FighterLook[] = [
    ...Array.from({ length: 40 }, (_, i) => randomLook('r' + i)),
    compileDress(FAKE_DRESS),
    compileDress({ ...FAKE_DRESS, extras: [{ kind: 'cape', color: 16 }, { kind: 'tail', color: 8 }, { kind: 'backpack', color: 25 }], item: { anchor: 'back', commands: [cmd('rect', 2, 2, 13, 13, 19)] } }),
    compileDress({ ...FAKE_DRESS, top: { style: 'dress', color: 28, trim: 12 }, headwear: { style: 'hood', color: 6 }, item: { anchor: 'head', commands: [cmd('rect', 4, 6, 11, 15, 10)] } }),
  ];

  it('draws every pose of the fighting core for every look, inside 48x64 art pixels', () => {
    for (const look of looks) {
      for (const pose of FIGHTER_POSES) {
        for (const tick of [0, 3, 8, 20]) {
          const { ctx, rects } = recorder();
          // scale 1, feet at (100, 100): the art box is x 76..124, y 36..100 (plus held items)
          drawFighter(ctx, { x: 100, floorY: 100, pose, poseTick: tick, look, scale: 1 });
          expect(rects.length).toBeGreaterThan(50);
          expect(rects.every((r) => r.slice(0, 4).every(Number.isFinite))).toBe(true);
          if (pose === 'idle' && !look.item && !look.tall) {
            const top = Math.min(...rects.map((r) => r[1]));
            expect(100 - top).toBeLessThanOrEqual(64);
          }
        }
      }
    }
  });

  it('draws a stand-in fighter for players without a look', () => {
    const { ctx, rects } = recorder();
    drawFighter(ctx, { x: 100, floorY: 100, color: '#e74c3c', seed: 'p1', scale: 1 });
    expect(rects.length).toBeGreaterThan(50);
    expect(fighterLookSchema.safeParse(defaultLook('#e74c3c', 'p1')).success).toBe(true);
  });

  it('a hit flash draws the whole fighter white', () => {
    const { ctx, rects } = recorder();
    drawFighter(ctx, { x: 100, floorY: 100, look: looks[0], scale: 1, flash: true });
    expect(new Set(rects.map((r) => r[4]))).toEqual(new Set(['#ffffff']));
  });
});

describe('photo → fighter', () => {
  const service = (script: (taskName: string, call: number) => unknown) =>
    new AIService({
      dataDir: null,
      settings: { primary: 'claude-cli', fallbacks: [] },
      providers: {
        'claude-cli': new FakeProvider((req, call) => {
          const v = script(req.taskName, call);
          if (v instanceof Error) throw v;
          return ok(v);
        }),
      },
    });
  const input = { photo: { mediaType: 'image/jpeg' as const, data: 'AAAA' }, playerName: 'Ana', seed: 's', color: '#e74c3c' };

  it('describes the photo, then dresses the fighter', async () => {
    const steps: string[] = [];
    const r = await createFighterMaker(service((name) => (name === 'describe-photo' ? FAKE_SHEET : FAKE_DRESS)))(input, (m) => steps.push(m));
    expect(r).toMatchObject({ ok: true, source: 'ai', subject: FAKE_SHEET.subject, vibe: FAKE_SHEET.vibe });
    expect((r as Extract<MakeResult, { ok: true }>).look.chest).not.toBeNull();
    expect(steps).toEqual(['Looking at your photo…', `Dressing ${FAKE_SHEET.subject}…`]);
  });

  it('asks for another photo when there is nobody in it', async () => {
    const r = await createFighterMaker(service(() => ({ ...FAKE_SHEET, usable: false, reason: 'That is a picture of soup.' })))(input, () => {});
    expect(r).toEqual({ ok: false, reason: 'That is a picture of soup.' });
  });

  it('falls back to the sheet when dressing fails, and to a random fighter when the AI is down', async () => {
    const dressFails = await createFighterMaker(service((name) => (name === 'describe-photo' ? FAKE_SHEET : { nonsense: true })))(input, () => {});
    expect(dressFails).toMatchObject({ ok: true, source: 'sheet' });
    const down = await createFighterMaker(service(() => new ProviderError('auth', 'logged out')))(input, () => {});
    expect(down).toMatchObject({ ok: true, source: 'random' });
    expect(fighterLookSchema.safeParse((down as Extract<MakeResult, { ok: true }>).look).success).toBe(true);
  });
});

describe('round 1 in the room', () => {
  function setup(maker?: FighterMakerFn) {
    const room = new Room('BCDF', { timings: { ...DEFAULT_TIMINGS, createRevealMs: 0 }, random: Math.random, onChange: () => {}, makeFighter: maker });
    const a = room.addPlayer('Ana');
    const b = room.addPlayer('Bo');
    room.start();
    return { room, a, b };
  }
  /** A maker the test answers by hand. */
  function manual() {
    const pending: ((r: MakeResult) => void)[] = [];
    const progress: ((m: string) => void)[] = [];
    const fn: FighterMakerFn = (_input, p) => {
      progress.push(p);
      return new Promise((resolve) => pending.push(resolve));
    };
    return { fn, pending, progress };
  }
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const look = randomLook('made by the ai');

  it('a photo goes working → ready, and the look is public', async () => {
    const m = manual();
    const { room, a, b } = setup(m.fn);
    room.submit(a.id, { phase: 'create', data: { kind: 'photo', image: PHOTO } });
    expect(room.privateState(a.id)!.create).toMatchObject({ status: 'working', submitted: false });
    expect(() => room.submit(a.id, { phase: 'create', data: { kind: 'photo', image: PHOTO } })).toThrow(/Still drawing/);
    m.progress[0]!('Dressing a person…');
    expect(room.privateState(a.id)!.create!.message).toBe('Dressing a person…');
    m.pending[0]!({ ok: true, look, subject: 'a person', vibe: 'Bold', source: 'ai' });
    await flush();
    expect(room.privateState(a.id)!.create).toMatchObject({ status: 'ready', submitted: true, subject: 'a person', vibe: 'Bold' });
    expect(room.publicState('').players.find((p) => p.id === a.id)!.look).toEqual(look);
    expect(room.phase).toBe('create');
    room.submit(b.id, { phase: 'create', data: { kind: 'random' } });
    expect(room.phase).toBe('survey');
    expect(room.publicState('').players.every((p) => p.look)).toBe(true);
  });

  it('a photo without anyone in it asks for another one', async () => {
    const m = manual();
    const { room, a } = setup(m.fn);
    room.submit(a.id, { phase: 'create', data: { kind: 'photo', image: PHOTO } });
    m.pending[0]!({ ok: false, reason: 'No one is in this photo.' });
    await flush();
    expect(room.privateState(a.id)!.create).toMatchObject({ status: 'rejected', submitted: false, message: 'No one is in this photo.' });
    room.submit(a.id, { phase: 'create', data: { kind: 'photo', image: PHOTO } });
    expect(room.privateState(a.id)!.create!.status).toBe('working');
  });

  it('time up gives a random fighter to anyone without one; a late photo still replaces it', async () => {
    vi.useFakeTimers();
    const m = manual();
    const { room, a, b } = setup(m.fn);
    room.submit(a.id, { phase: 'create', data: { kind: 'photo', image: PHOTO } });
    vi.advanceTimersByTime(DEFAULT_TIMINGS.createMs + 10);
    expect(room.phase).toBe('survey');
    const pub = () => room.publicState('').players;
    expect(pub().every((p) => fighterLookSchema.safeParse(p.look).success)).toBe(true);
    m.pending[0]!({ ok: true, look, subject: '', vibe: '', source: 'ai' });
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(pub().find((p) => p.id === a.id)!.look).toEqual(look);
    expect(pub().find((p) => p.id === b.id)!.look).not.toEqual(look);
  });

  it('keeps last game\'s fighter on request, and refuses bad photos', () => {
    const { room, a, b } = setup();
    expect(() => room.submit(a.id, { phase: 'create', data: { kind: 'keep' } })).toThrow(/don't have a fighter/);
    expect(() => room.submit(a.id, { phase: 'create', data: { kind: 'photo', image: 'data:text/html;base64,AAAA' } })).toThrow(/not a photo/);
    // no AI configured: a photo gives a random fighter straight away
    room.submit(a.id, { phase: 'create', data: { kind: 'photo', image: PHOTO } });
    room.submit(b.id, { phase: 'create', data: { kind: 'stub' } });
    const first = room.publicState('').players.find((p) => p.id === a.id)!.look;
    room.restart();
    room.start();
    room.submit(a.id, { phase: 'create', data: { kind: 'keep' } });
    expect(room.publicState('').players.find((p) => p.id === a.id)!.look).toEqual(first);
  });
});

describe('reveal pause', () => {
  it('waits a moment after the last fighter is ready, so everyone sees theirs', () => {
    vi.useFakeTimers();
    const room = new Room('BCDF', { timings: DEFAULT_TIMINGS, random: Math.random, onChange: () => {} });
    const a = room.addPlayer('Ana');
    const b = room.addPlayer('Bo');
    room.start();
    room.submit(a.id, { phase: 'create', data: { kind: 'random' } });
    room.submit(b.id, { phase: 'create', data: { kind: 'random' } });
    expect(room.phase).toBe('create');
    expect(room.deadline! - Date.now()).toBeLessThanOrEqual(DEFAULT_TIMINGS.createRevealMs);
    vi.advanceTimersByTime(DEFAULT_TIMINGS.createRevealMs + 10);
    expect(room.phase).toBe('survey');
  });
});

describe('prompt', () => {
  it('dress-fighter lists every part of the library', () => {
    const text = readFileSync(new URL('../prompts/dress-fighter.v1.md', import.meta.url), 'utf8');
    for (const word of ['slim', 'round', 'afro', 'mohawk', 'backwardsCap', 'animalEars', 'longBeard', 'sunglasses', 'jersey', 'leggings', 'smart', 'headphones', 'mask', 'mirror', 'outline']) {
      expect(text).toContain(word);
    }
  });
});
