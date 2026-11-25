import { SPICE_LEVELS, SURVEY_CATEGORIES, SURVEY_QUESTIONS_PER_PLAYER, type SurveyCategory } from '@fp/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AIService } from '../src/ai/AIService.ts';
import { inventAnswersSchema, inventAnswersTask, writeQuestionsSchema, writeQuestionsTask } from '../src/ai/tasks.ts';
import { DEFAULT_TIMINGS, MADE_UP_PLACEHOLDER, Room } from '../src/rooms/Room.ts';
import { MADE_UP_ANSWERS, QUESTION_BANK, bankQuestions, categoriesFor, pickCategories } from '../src/survey/questionBank.ts';
import { createSurveyAI, type SurveyAI } from '../src/survey/SurveyWriter.ts';
import type { InventAnswersInput, WriteQuestionsInput } from '../src/ai/tasks.ts';

afterEach(() => vi.useRealTimers());
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe('backup question bank', () => {
  it('has 5 questions in each of the 12 categories, all naming the friend and none yes/no', () => {
    expect(Object.keys(QUESTION_BANK).sort()).toEqual([...SURVEY_CATEGORIES].sort());
    const all = Object.values(QUESTION_BANK).flat();
    expect(all).toHaveLength(60);
    for (const q of all) {
      expect(q.text).toContain('{name}');
      expect(q.text).not.toMatch(/^(is|are|do|does|did|has|have|can|could|will|would|was|were)\b/i);
    }
    for (const c of SURVEY_CATEGORIES) expect(MADE_UP_ANSWERS[c].length).toBeGreaterThanOrEqual(2);
  });

  it('keeps drunk stories out of family-friendly games', () => {
    expect(categoriesFor('family')).not.toContain('drunk');
    expect(categoriesFor('pub')).toContain('drunk');
    for (let i = 0; i < 50; i++) {
      const cats = pickCategories('family', Math.random);
      expect(new Set(cats).size).toBe(SURVEY_QUESTIONS_PER_PLAYER);
      for (const q of bankQuestions('Sam', cats, 'family', Math.random)) {
        const src = QUESTION_BANK[q.category].find((b) => b.text.replaceAll('{name}', 'Sam') === q.text)!;
        expect(src.min).toBe('family');
      }
    }
  });

  it('fills in the name and avoids repeats within a game', () => {
    const used = new Set<string>();
    const cats: SurveyCategory[] = ['habit', 'food', 'talent', 'nemesis'];
    const a = bankQuestions('Sam', cats, 'nolimits', Math.random, used);
    const b = bankQuestions('Sam', cats, 'nolimits', Math.random, used);
    expect(a.every((q) => q.text.includes('Sam') && !q.text.includes('{name}'))).toBe(true);
    expect(a.map((q) => q.category)).toEqual(cats);
    for (let i = 0; i < 4; i++) expect(a[i]!.text).not.toBe(b[i]!.text);
  });
});

describe('write-questions and invent-answer schemas', () => {
  const cats: SurveyCategory[] = ['drunk', 'food', 'habit', 'nemesis'];
  const good = { questions: cats.map((category, i) => ({ category, text: `What is Sam's weirdest thing number ${i}?` })) };

  it('accept a good set and reject wrong categories, yes/no questions and duplicates', () => {
    const schema = writeQuestionsSchema(cats);
    expect(schema.safeParse(good).success).toBe(true);
    const swapped = { questions: [good.questions[1], good.questions[0], ...good.questions.slice(2)] };
    expect(schema.safeParse(swapped).success).toBe(false);
    const yesNo = structuredClone(good);
    yesNo.questions[2]!.text = 'Does Sam always cry at weddings?';
    expect(schema.safeParse(yesNo).error?.issues[0]?.message).toMatch(/yes\/no/);
    const dup = structuredClone(good);
    dup.questions[3]!.text = dup.questions[0]!.text;
    expect(schema.safeParse(dup).success).toBe(false);
    expect(schema.safeParse({ questions: good.questions.slice(0, 3) }).success).toBe(false);
  });

  it('invent-answer needs exactly the asked indexes', () => {
    const schema = inventAnswersSchema([0, 3]);
    expect(schema.safeParse({ answers: [{ index: 3, answer: 'A long enough story.' }, { index: 0, answer: 'Another long story.' }] }).success).toBe(true);
    expect(schema.safeParse({ answers: [{ index: 1, answer: 'A long enough story.' }, { index: 0, answer: 'Another long story.' }] }).success).toBe(false);
  });

  it('prompts carry the name, spice and categories, and are never cached', () => {
    const t = writeQuestionsTask({ name: 'Sam', about: 'a person in a red hoodie', spice: 'family', categories: cats });
    expect(t.prompt).toContain('Sam');
    expect(t.prompt).toContain('red hoodie');
    expect(t.prompt).toContain('Family-friendly');
    expect(t.prompt).toMatch(/1\. drunk[\s\S]*4\. nemesis/);
    expect(t.cache).toBe(false);
    expect(t.schema.safeParse(t.fake!()).success).toBe(true);
    const inv = inventAnswersTask({ name: 'Sam', about: '', spice: 'nolimits', questions: [{ index: 2, category: 'food', text: 'What does Sam eat?' }] });
    expect(inv.prompt).toContain('index 2');
    expect(inv.schema.safeParse(inv.fake!()).success).toBe(true);
  });
});

/** A SurveyAI the test answers by hand. */
function manualAI() {
  const writes: { input: WriteQuestionsInput; resolve: (q: { category: SurveyCategory; text: string }[]) => void; reject: (e: Error) => void }[] = [];
  const invents: { input: InventAnswersInput; resolve: (m: Map<number, string>) => void }[] = [];
  const ai: SurveyAI = {
    writeQuestions: (input) => new Promise((resolve, reject) => writes.push({ input, resolve, reject })),
    inventAnswers: (input) => new Promise((resolve) => invents.push({ input, resolve })),
  };
  const aiQuestions = (input: WriteQuestionsInput) => input.categories.map((category, i) => ({ category, text: `AI question ${i} about ${input.name}?` }));
  return { ai, writes, invents, aiQuestions };
}

function setup(survey?: SurveyAI, names = ['Ana', 'Bo', 'Cy']) {
  const room = new Room('BCDF', { timings: { ...DEFAULT_TIMINGS, createRevealMs: 0 }, random: Math.random, onChange: () => {}, survey });
  const ps = names.map((n) => room.addPlayer(n));
  return { room, ps };
}
const answerAll = (room: Room, id: string, text = 'A real story') => {
  for (let i = 0; i < SURVEY_QUESTIONS_PER_PLAYER; i++) room.submit(id, { phase: 'survey', data: { questionIndex: i, answer: `${text} ${i}` } });
};

describe('roast survey round', () => {
  it('works with the AI off: backup questions, made-up answers, 4 stories per fighter', async () => {
    const { room, ps } = setup();
    room.start();
    for (const p of ps) room.submit(p.id, { phase: 'create', data: { kind: 'random' } });
    expect(room.phase).toBe('survey');
    expect(room.publicState('').surveyStatus).toBe('answering');
    const views = ps.map((p) => room.privateState(p.id)!.survey!);
    for (const v of views) {
      expect(v.status).toBe('ready');
      expect(v.questions).toHaveLength(4);
      expect(new Set(v.categories).size).toBe(4);
      expect(v.questions.every((q) => q.includes(v.targetName))).toBe(true);
    }
    // Everyone writes about someone else, and everyone gets written about.
    expect(new Set(views.map((v) => v.targetId)).size).toBe(3);
    const [a, b, c] = ps;
    answerAll(room, a!.id);
    room.submit(b!.id, { phase: 'survey', data: { questionIndex: 0, answer: '', madeUp: true } });
    // No AI: the backup line shows straight away, marked as made up.
    const bv = room.privateState(b!.id)!.survey!;
    expect(bv.answers[0]).not.toBe(MADE_UP_PLACEHOLDER);
    expect(bv.answers[0]!.length).toBeGreaterThan(5);
    expect(bv.invented[0]).toBe(true);
    room.submit(b!.id, { phase: 'survey', data: { questionIndex: 1, answer: '   ' } }); // blank = made up too
    room.skip(); // the rest run out of time
    expect(room.phase).toBe('draft');
    await room.surveyStoriesReady();
    for (const p of ps) {
      const stories = room.surveyStories(p.id);
      expect(stories).toHaveLength(4);
      expect(stories.every((s) => s.answer.length > 3)).toBe(true);
    }
    const all = room.surveyStories();
    expect(all.filter((s) => s.authorId === a!.id).every((s) => !s.invented)).toBe(true);
    expect(all.filter((s) => s.authorId === b!.id).every((s) => s.invented)).toBe(true);
    expect(all.filter((s) => s.authorId === c!.id).every((s) => s.invented)).toBe(true);
    expect(room.hostState().surveyAnswers).toHaveLength(12);
  });

  it('writes questions while fighters are made, so round 2 starts straight away', async () => {
    const m = manualAI();
    const { room, ps } = setup(m.ai);
    room.start();
    for (const p of ps) room.submit(p.id, { phase: 'create', data: { kind: 'random' } });
    // One call per fighter, as soon as their fighter was ready (the last one ended round 1).
    expect(m.writes.map((w) => w.input.name).sort()).toEqual(['Ana', 'Bo', 'Cy']);
    expect(room.phase).toBe('survey');
    expect(room.publicState('').surveyStatus).toBe('writing');
    expect(room.privateState(ps[0]!.id)!.survey!.status).toBe('writing');
    expect(() => room.submit(ps[0]!.id, { phase: 'survey', data: { questionIndex: 0, answer: 'x' } })).toThrow(/still being written/);
    for (const w of m.writes) w.resolve(m.aiQuestions(w.input));
    await flush();
    expect(room.publicState('').surveyStatus).toBe('answering');
    const v = room.privateState(ps[0]!.id)!.survey!;
    expect(v.questions[0]).toBe(`AI question 0 about ${v.targetName}?`);
    expect(room.deadline! - Date.now()).toBeGreaterThan(DEFAULT_TIMINGS.surveyPerQuestionMs * 4 - 1000);
  });

  it('uses the backup bank when the AI is too slow or fails, and ignores late answers', async () => {
    vi.useFakeTimers();
    const m = manualAI();
    const { room, ps } = setup(m.ai);
    room.start();
    for (const p of ps) room.submit(p.id, { phase: 'create', data: { kind: 'random' } });
    m.writes[0]!.reject(new Error('logged out'));
    await flush();
    vi.advanceTimersByTime(DEFAULT_TIMINGS.surveyQuestionWaitMs + 10);
    expect(room.phase).toBe('survey');
    expect(room.publicState('').surveyStatus).toBe('answering');
    const before = ps.map((p) => room.privateState(p.id)!.survey!.questions);
    expect(before.every((q) => q.length === 4 && !q[0]!.startsWith('AI question'))).toBe(true);
    m.writes[1]!.resolve(m.aiQuestions(m.writes[1]!.input));
    await flush();
    expect(ps.map((p) => room.privateState(p.id)!.survey!.questions)).toEqual(before);
    room.close();
  });

  it('asks the AI as soon as Make something up is tapped and shows the author what it wrote', async () => {
    const m = manualAI();
    const { room, ps } = setup(m.ai, ['Ana', 'Bo']);
    room.start();
    for (const p of ps) room.submit(p.id, { phase: 'create', data: { kind: 'random' } });
    for (const w of m.writes) w.resolve(m.aiQuestions(w.input));
    await flush();
    const [a, b] = ps;
    room.submit(a!.id, { phase: 'survey', data: { questionIndex: 0, answer: '', madeUp: true } });
    // Asked straight away, so the phone can show what the AI wrote.
    expect(m.invents).toHaveLength(1);
    expect(m.invents[0]!.input.questions.map((q) => q.index)).toEqual([0]);
    expect(m.invents[0]!.input.name).toBe(room.privateState(a!.id)!.survey!.targetName);
    expect(room.privateState(a!.id)!.survey!.answers[0]).toBe(MADE_UP_PLACEHOLDER);
    m.invents[0]!.resolve(new Map([[0, 'Invented story zero']]));
    await flush();
    expect(room.privateState(a!.id)!.survey!.answers[0]).toBe('Invented story zero');
    expect(room.privateState(a!.id)!.survey!.invented).toEqual([true, false, false, false]);
    room.submit(a!.id, { phase: 'survey', data: { questionIndex: 1, answer: 'True story' } });
    room.submit(a!.id, { phase: 'survey', data: { questionIndex: 2, answer: '', madeUp: true } });
    room.submit(a!.id, { phase: 'survey', data: { questionIndex: 3, answer: 'Another one' } });
    expect(m.invents).toHaveLength(2);
    expect(m.invents[1]!.input.questions.map((q) => q.index)).toEqual([2]);
    answerAll(room, b!.id); // round ends; nothing new to invent, no extra call
    expect(room.phase).toBe('draft');
    expect(m.invents).toHaveLength(2);
    let ready = false;
    void room.surveyStoriesReady().then(() => (ready = true));
    await flush();
    expect(ready).toBe(false);
    m.invents[1]!.resolve(new Map([[2, 'Invented story two']]));
    await flush();
    expect(ready).toBe(true);
    const mine = room.surveyStories().filter((s) => s.authorId === a!.id);
    expect(mine.map((s) => [s.answer, s.invented])).toEqual([
      ['Invented story zero', true],
      ['True story', false],
      ['Invented story two', true],
      ['Another one', false],
    ]);
  });

  it('the spice level is set in the lobby and reaches the AI', () => {
    const m = manualAI();
    const { room, ps } = setup(m.ai, ['Ana', 'Bo']);
    expect(room.publicState('').spice).toBe('nolimits');
    room.setSettings({ spice: 'family' });
    expect(room.publicState('').spice).toBe('family');
    expect(() => room.setSettings({ spice: 'spicy' as never })).toThrow();
    room.start();
    expect(() => room.setSettings({ spice: 'pub' })).toThrow(/lobby/);
    room.submit(ps[0]!.id, { phase: 'create', data: { kind: 'random' } });
    expect(m.writes[0]!.input.spice).toBe('family');
    expect(m.writes[0]!.input.categories).not.toContain('drunk');
    room.close();
  });

  it('passes what the AI saw in the photo to the question writer', async () => {
    const m = manualAI();
    const room = new Room('BCDF', {
      timings: DEFAULT_TIMINGS,
      random: Math.random,
      onChange: () => {},
      survey: m.ai,
      makeFighter: async () => ({ ok: true, look: (await import('../src/fighters/looks.ts')).randomLook('x'), subject: 'a person in a red hoodie', vibe: 'Here for the snacks', source: 'ai' }),
    });
    const a = room.addPlayer('Ana');
    room.addPlayer('Bo');
    room.start();
    room.submit(a.id, { phase: 'create', data: { kind: 'photo', image: 'data:image/jpeg;base64,AAAA' } });
    await new Promise((r) => setTimeout(r, 50));
    expect(m.writes[0]!.input).toMatchObject({ name: 'Ana', about: 'a person in a red hoodie; Here for the snacks' });
    room.close();
  });

  it('a switched-off AIService falls back to the bank through the real survey writer', async () => {
    const ai = new AIService({ dataDir: null, settings: { primary: 'fake', fallbacks: [], enabled: false } });
    const { room, ps } = setup(createSurveyAI(ai));
    room.start();
    for (const p of ps) room.submit(p.id, { phase: 'create', data: { kind: 'random' } });
    await new Promise((r) => setTimeout(r, 20));
    expect(room.publicState('').surveyStatus).toBe('answering');
    expect(room.privateState(ps[0]!.id)!.survey!.questions).toHaveLength(4);
    for (const p of ps) for (let i = 0; i < 4; i++) room.submit(p.id, { phase: 'survey', data: { questionIndex: i, answer: '', madeUp: true } });
    await room.surveyStoriesReady();
    expect(room.surveyStories().every((s) => s.invented && !s.answer.includes('Made up'))).toBe(true);
  });

  it('every spice level has enough categories for a full set', () => {
    for (const s of SPICE_LEVELS) expect(categoriesFor(s).length).toBeGreaterThanOrEqual(SURVEY_QUESTIONS_PER_PLAYER);
  });
});
