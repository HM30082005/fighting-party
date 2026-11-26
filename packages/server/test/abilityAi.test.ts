import { afterEach, describe, expect, it, vi } from 'vitest';
import { ICON_SIZE, IMPACT_SIZE, SURVEY_QUESTIONS_PER_PLAYER, THING_SIZE, type Ability } from '@fp/shared';
import { DEFAULT_TIMINGS, Room } from '../src/rooms/Room.ts';
import { createAbilityAI, kitFromAbilities, type AbilityAI, type EffectSprites, type KitRequest } from '../src/abilities/AbilityMaker.ts';
import { LIBRARY, type DraftEntry } from '../src/abilities/library.ts';
import { fakeKit, kitProblems, makeAbilitiesTask, parseKit, toAbilityInput, catalogueText } from '../src/ai/abilityTasks.ts';
import { AIService } from '../src/ai/AIService.ts';
import { FightSim } from '../src/fight/FightSim.ts';
import { ROLE_BANDS } from '@fp/shared';

afterEach(() => vi.useRealTimers());

const grid = (w: number, h: number, ch = 'g') => Array.from({ length: h }, () => ch.repeat(w));

/** A controllable AbilityAI: every call waits until the test resolves or rejects it. */
function manualAI() {
  const kits: { req: KitRequest; resolve: (k: DraftEntry[]) => void; reject: (e: Error) => void }[] = [];
  const icons: { abilities: Ability[]; resolve: (g: string[][]) => void }[] = [];
  const effects: { abilities: Ability[]; resolve: (s: EffectSprites[]) => void }[] = [];
  const ai: AbilityAI = {
    makeKit: (req) => new Promise((resolve, reject) => kits.push({ req, resolve, reject })),
    drawIcons: (abilities) => new Promise((resolve) => icons.push({ abilities, resolve })),
    drawEffects: (abilities) => new Promise((resolve) => effects.push({ abilities, resolve })),
  };
  return { ai, kits, icons, effects };
}

/** An AI-looking kit: the fake answer, parsed and balanced like the real thing. */
function aiKit(tag: string): DraftEntry[] {
  const { abilities } = parseKit(fakeKit(tag));
  return kitFromAbilities(abilities as Ability[], ['normal', 'normal', 'wild', 'normal', 'dud']);
}

const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(abilities?: AbilityAI, timings = {}) {
  const room = new Room('BCDF', { timings: { ...DEFAULT_TIMINGS, createRevealMs: 0, ...timings }, random: Math.random, onChange: () => {}, abilities });
  const ps = ['Ana', 'Bo', 'Cy'].map((n) => room.addPlayer(n));
  room.start();
  for (const p of ps) room.submit(p.id, { phase: 'create', data: { kind: 'random' } });
  return { room, ps };
}
const answerAll = (room: Room, id: string) => {
  for (let i = 0; i < SURVEY_QUESTIONS_PER_PLAYER; i++) room.submit(id, { phase: 'survey', data: { questionIndex: i, answer: `Story ${i} from ${id}` } });
};
const targetOf = (room: Room, author: string) => room.privateState(author)!.survey!.targetId;

describe('make-abilities answer checks', () => {
  it('the fake kit passes every kit rule and converts to valid abilities', () => {
    const kit = fakeKit('Sam');
    expect(kitProblems(kit)).toEqual([]);
    const { abilities } = parseKit(kit);
    expect(abilities.every(Boolean)).toBe(true);
    expect(toAbilityInput(kit.abilities[1]!).effects).toEqual([
      { duration: 0.8, kind: 'stun', if: { kind: 'foeHas', status: 'Soaked', value: 0 } },
      { status: 'Shocked', duration: 3, kind: 'applyStatus' },
    ]);
  });

  it('feeds kit rule problems back: no synergy, too little control, two ultimates', () => {
    const kit = fakeKit('Sam');
    // Drop the Soaked condition (no synergy left), make two of them plain damage, two ultimates.
    kit.abilities[1]!.effects = [{ kind: 'silence', params: [], if: { kind: 'none', status: 'none', value: 0 }, delay: 0, options: [] }];
    kit.abilities[3]!.effects = [{ kind: 'strike', params: [], if: { kind: 'none', status: 'none', value: 0 }, delay: 0, options: [] }];
    kit.abilities[4]!.effects = [{ kind: 'strike', params: [], if: { kind: 'none', status: 'none', value: 0 }, delay: 0, options: [] }];
    kit.abilities[3]!.activation = 'ultimate';
    kit.abilities[4]!.activation = 'ultimate';
    const problems = kitProblems(kit).join('\n');
    expect(problems).toMatch(/no synergy pair/);
    expect(problems).toMatch(/at least 4 need one/);
    expect(problems).toMatch(/2 ultimates/);
    const task = makeAbilitiesTask({ name: 'Sam', about: '', signature: '', spice: 'pub', stories: [], roles: ['normal', 'normal', 'normal', 'normal', 'normal'] });
    expect(task.schema.safeParse(kit).success).toBe(false);
    expect(task.schema.safeParse(fakeKit('Sam')).success).toBe(true);
  });

  it('shows the AI every building block', () => {
    const text = catalogueText();
    for (const k of ['strike', 'silence', 'disarm', 'stun', 'freeze', 'roulette', 'phone', 'applyStatus']) expect(text).toContain(`- ${k} [`);
  });
});

describe('AbilityAI on the Fake provider', () => {
  const ai = new AIService({ dataDir: null, settings: { primary: 'fake', fallbacks: [] } });
  const maker = createAbilityAI(ai);

  it('makes a balanced kit, icons and effect sprites', async () => {
    const kit = await maker.makeKit({ name: 'Sam', about: 'a person', signature: '', spice: 'pub', stories: [], random: Math.random });
    expect(kit).toHaveLength(5);
    for (const k of kit) {
      const [lo, hi] = ROLE_BANDS[k.role];
      expect(k.score).toBeGreaterThanOrEqual(lo - 1);
      expect(k.score).toBeLessThanOrEqual(hi + 1);
      expect(k.card.name).toBe(k.ability.name);
    }
    const icons = await maker.drawIcons(kit.map((k) => k.ability));
    expect(icons).toHaveLength(5);
    for (const g of icons) expect(g).toHaveLength(ICON_SIZE);
    const fx = await maker.drawEffects(kit.slice(0, 3).map((k) => k.ability));
    expect(fx).toHaveLength(3);
    expect(fx[0]!.thing).toHaveLength(THING_SIZE);
    expect(fx[0]!.impact).toHaveLength(IMPACT_SIZE);
  });

  it('throws when the AI is switched off, so the room can use the library', async () => {
    const off = new AIService({ dataDir: null, settings: { primary: 'fake', fallbacks: [], enabled: false } });
    await expect(createAbilityAI(off).makeKit({ name: 'Sam', about: '', signature: '', spice: 'pub', stories: [], random: Math.random })).rejects.toThrow();
  });
});

describe('round 3 with the AI', () => {
  it('starts each kit as soon as its stories are in, deals AI cards with icons, then draws effect art for the picks', async () => {
    const m = manualAI();
    const { room, ps } = setup(m.ai);
    const [a, b, c] = ps;
    expect(room.phase).toBe('survey');
    answerAll(room, a!.id);
    // A's stories about their friend are final: that friend's abilities start at once.
    expect(m.kits).toHaveLength(1);
    const t = targetOf(room, a!.id);
    expect(m.kits[0]!.req.name).toBe(room.players.get(t)!.name);
    expect(m.kits[0]!.req.stories).toHaveLength(4);
    expect(m.kits[0]!.req.stories[0]!.by).toBe('Ana');
    m.kits[0]!.resolve(aiKit('K0'));
    await flush();
    expect(m.icons).toHaveLength(1); // icons start as soon as a kit is made
    answerAll(room, b!.id);
    answerAll(room, c!.id);
    expect(room.phase).toBe('draft');
    expect(m.kits).toHaveLength(3);
    // The first kit is dealt straight away; the others are still being made.
    expect(room.publicState('').draftStatus).toBe('writing');
    expect(room.privateState(t)!.draft!.status).toBe('ready');
    const waiting = ps.find((p) => p.id !== t)!;
    expect(room.privateState(waiting.id)!.draft).toMatchObject({ status: 'writing', cards: [] });
    expect(() => room.submit(waiting.id, { phase: 'draft', data: { picks: [0, 1, 2] } })).toThrow(/still being made/);

    // Icons land on the cards.
    m.icons[0]!.resolve(Array.from({ length: 5 }, (_, i) => grid(ICON_SIZE, ICON_SIZE, String(i))));
    await flush();
    const cards = room.privateState(t)!.draft!.cards;
    expect(cards[0]!.name.startsWith('K0')).toBe(true);
    expect(cards[2]!.icon![0]).toBe('2'.repeat(ICON_SIZE));
    // Blind: no description or story on the phone during the draft.
    expect(cards.every((card) => card.description === '' && card.story === null)).toBe(true);

    m.kits[1]!.resolve(aiKit('K1'));
    m.kits[2]!.reject(new Error('model said no'));
    await flush();
    expect(room.publicState('').draftStatus).toBe('picking');
    const failed = room.players.get(m.kits[2]!.req.name === 'Ana' ? a!.id : m.kits[2]!.req.name === 'Bo' ? b!.id : c!.id)!;
    expect(room.kitSource(failed.id)).toBe('library');
    expect(LIBRARY.map((l) => l.name)).toContain(room.privateState(failed.id)!.draft!.cards[0]!.name);
    expect(m.icons).toHaveLength(3); // the library kit still gets AI icons

    room.submit(t, { phase: 'draft', data: { picks: [0, 2, 4] } });
    expect(m.effects).toHaveLength(1);
    expect(m.effects[0]!.abilities.map((x) => x.name)).toEqual([0, 2, 4].map((i) => cards[i]!.name));
    m.effects[0]!.resolve([0, 1, 2].map(() => ({ thing: grid(THING_SIZE, THING_SIZE), impact: grid(IMPACT_SIZE, IMPACT_SIZE) })));
    await flush();
    for (const p of ps) if (p.id !== t) room.submit(p.id, { phase: 'draft', data: { picks: [1, 2, 3] } });
    expect(room.phase).toBe('tournament');
    expect(m.effects).toHaveLength(3);

    // The big screen's art: icon + sprites for the picked abilities, keyed like the fight abilities.
    const art = room.artFor();
    const mine = room.kitAbilities(t);
    expect(mine).toHaveLength(3);
    expect(art[mine[0]!.art!]).toMatchObject({ icon: grid(ICON_SIZE, ICON_SIZE, '0'), thing: grid(THING_SIZE, THING_SIZE) });
    expect(room.publicState('').artVersion).toBeGreaterThan(0);
    // The phone's kit has the icon; the story shows once the ability has been used.
    const kit = room.kit(t)!;
    expect(kit[1]!.icon![0]).toBe('2'.repeat(ICON_SIZE));
    expect(kit[1]!.story).toBeNull();
  });

  it('gives up on a slow AI after the wait and deals library kits', async () => {
    vi.useFakeTimers();
    const m = manualAI();
    const { room, ps } = setup(m.ai, { draftAiWaitMs: 5000, draftMs: 60_000 });
    room.skip(); // survey out of time: everything made up, kits start
    expect(room.phase).toBe('draft');
    await vi.advanceTimersByTimeAsync(10);
    expect(m.kits).toHaveLength(3);
    expect(room.publicState('').draftStatus).toBe('writing');
    await vi.advanceTimersByTimeAsync(5000);
    expect(room.publicState('').draftStatus).toBe('picking');
    for (const p of ps) expect(room.kitSource(p.id)).toBe('library');
    // A late answer is ignored.
    m.kits[0]!.resolve(aiKit('Zzz'));
    await vi.advanceTimersByTimeAsync(10);
    for (const p of ps) expect(room.privateState(p.id)!.draft!.cards[0]!.name.startsWith('Zzz')).toBe(false);
    expect(room.deadline! - Date.now()).toBeGreaterThan(50_000);
  });

  it('fight frames carry the art key of the ability that made each thing', () => {
    const ab: Ability = {
      name: 'Kebab Toss', hint: { type: 'projectile', vague: '?' }, activation: 'tap', target: 'projectile', cooldown: 5, art: 'g1-p_x-0',
      effects: [{ kind: 'projectile', damage: 8, speed: 2, path: 'straight', size: 20 }, { kind: 'bomb', damage: 8, fuse: 2, radius: 100, at: 'self', delay: 0.5 }],
    };
    const sim = new FightSim('a1', 'b1', () => [ab], { introTicks: 0, fightTicks: 3600, seed: 1 });
    sim.queueInput('a1', 'ab0', true, sim.tick + 1);
    sim.queueInput('a1', 'ab0', false, sim.tick + 3);
    let callout = null as null | { art?: string };
    let shot = null as null | { art?: string };
    let bomb = null as null | { art?: string };
    for (let i = 0; i < 90; i++) {
      sim.step();
      callout ??= sim.engine.takeCallouts().find((c) => c.name === 'Kebab Toss') ?? null;
      shot ??= sim.engine.projectileFrames()[0] ?? null;
      bomb ??= sim.engine.entityFrames().find((e) => e.kind === 'bomb') ?? null;
    }
    expect(callout?.art).toBe('g1-p_x-0');
    expect(shot?.art).toBe('g1-p_x-0');
    expect(bomb?.art).toBe('g1-p_x-0');
  });
});
