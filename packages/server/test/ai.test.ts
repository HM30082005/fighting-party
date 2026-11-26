import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createGameServer, type GameServer } from '../src/app.ts';
import { AIService } from '../src/ai/AIService.ts';
import { extractJson, strictSchema, toJsonSchema } from '../src/ai/json.ts';
import { checkLock, listPrompts, loadPrompt, renderPrompt } from '../src/ai/prompts.ts';
import { ClaudeCliProvider } from '../src/ai/providers/claudeCli.ts';
import { CodexCliProvider } from '../src/ai/providers/codexCli.ts';
import { FakeProvider } from '../src/ai/providers/fake.ts';
import { classifyCliError, tail } from '../src/ai/providers/process.ts';
import { checkAiTask, characterSheetSchema, describePhotoTask, figureImage, visionCheckTask } from '../src/ai/tasks.ts';
import { shapeImage } from '../src/ai/testImages.ts';
import { AIError, ProviderError, type AITask, type ProviderRequest } from '../src/ai/types.ts';

const tmp = () => mkdtempSync(join(tmpdir(), 'fp-ai-test-'));
const schema = z.object({ n: z.number().int().min(1), word: z.string().min(1) });
const task = (extra: Partial<AITask<z.infer<typeof schema>>> = {}): AITask<z.infer<typeof schema>> => ({
  name: 'unit',
  system: 'sys',
  prompt: 'give me n and word',
  schema,
  cache: false,
  ...extra,
});
const ok = (v: unknown) => ({ json: v, text: JSON.stringify(v) });

describe('JSON helpers', () => {
  it('finds JSON in plain, fenced and chatty replies', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('Sure!\n```json\n{"a":2}\n```')).toEqual({ a: 2 });
    expect(extractJson('Here you go: {"a":{"b":"}"}} hope that helps')).toEqual({ a: { b: '}' } });
    expect(() => extractJson('no json here')).toThrow(/no JSON/);
    expect(() => extractJson('')).toThrow(/empty/);
  });

  it('makes strict schemas for Codex/OpenAI', () => {
    const js = strictSchema(toJsonSchema(characterSheetSchema));
    expect(js.additionalProperties).toBe(false);
    expect(js.required).toContain('signatureFeature');
    const hair = (js.properties as Record<string, Record<string, unknown>>).hair!;
    expect(hair.required).toEqual(['style', 'color']);
    expect(js.$schema).toBeUndefined();
  });
});

describe('AIService', () => {
  it('returns a validated answer', async () => {
    const ai = new AIService({ dataDir: null, providers: { 'claude-cli': new FakeProvider(() => ok({ n: 3, word: 'hi' })) } });
    const r = await ai.run(task());
    expect(r.value).toEqual({ n: 3, word: 'hi' });
    expect(r.source).toBe('claude-cli');
  });

  it('retries a bad answer with the validation errors fed back', async () => {
    const prompts: string[] = [];
    const fake = new FakeProvider((req, call) => {
      prompts.push(req.prompt);
      return call === 1 ? { text: 'Sure! {"n": 0, "word": ""}' } : ok({ n: 2, word: 'ok' });
    });
    const ai = new AIService({ dataDir: null, providers: { 'claude-cli': fake } });
    const r = await ai.run(task());
    expect(r.value.n).toBe(2);
    expect(r.attempts.map((a) => a.ok)).toEqual([false, true]);
    expect(prompts[1]).toContain('could not be used');
    expect(prompts[1]).toMatch(/n: .*>=1|n: .*1/);
  });

  it('moves to the backup after 3 bad answers, and at once on a login problem', async () => {
    const bad = new FakeProvider(() => ({ text: 'not json' }));
    const loggedOut = new FakeProvider(() => {
      throw new ProviderError('auth', 'not logged in');
    });
    const good = new FakeProvider(() => ok({ n: 1, word: 'backup' }));
    const ai = new AIService({
      dataDir: null,
      settings: { primary: 'claude-cli', fallbacks: ['codex-cli', 'anthropic-api'] },
      providers: { 'claude-cli': bad, 'codex-cli': loggedOut, 'anthropic-api': good },
    });
    const r = await ai.run(task());
    expect(r.source).toBe('anthropic-api');
    expect(bad.calls).toBe(3);
    expect(loggedOut.calls).toBe(1);
  });

  it('gives a crash or timeout one more try on the same provider', async () => {
    const flaky = new FakeProvider((_req, call) => {
      if (call === 1) throw new ProviderError('timeout', 'slow');
      return ok({ n: 5, word: 'second time' });
    });
    const ai = new AIService({ dataDir: null, settings: { fallbacks: [] }, providers: { 'claude-cli': flaky } });
    expect((await ai.run(task())).value.n).toBe(5);
  });

  it('uses the task fallback when everything fails, or throws AIError without one', async () => {
    const down = new FakeProvider(() => {
      throw new ProviderError('missing', 'not installed');
    });
    const ai = new AIService({ dataDir: null, settings: { fallbacks: [] }, providers: { 'claude-cli': down } });
    const r = await ai.run(task({ fallback: () => ({ n: 9, word: 'default' }) }));
    expect(r).toMatchObject({ source: 'fallback', value: { n: 9 } });
    await expect(ai.run(task())).rejects.toBeInstanceOf(AIError);
    expect(ai.stats.fallbacksUsed).toBe(1);
    expect(ai.stats.failed).toBe(1);
  });

  it('caches answers on disk so the same task never runs twice', async () => {
    const dir = tmp();
    const fake = new FakeProvider(() => ok({ n: 4, word: 'cached' }));
    const ai = new AIService({ dataDir: dir, providers: { 'claude-cli': fake } });
    const t = task({ cache: true, images: [shapeImage('circle', 'red')] });
    await ai.run(t);
    const again = await new AIService({ dataDir: dir, providers: { 'claude-cli': fake } }).run(t);
    expect(again.source).toBe('cache');
    expect(fake.calls).toBe(1);
    // A different picture is a different task.
    await ai.run({ ...t, images: [shapeImage('square', 'red')] });
    expect(fake.calls).toBe(2);
  });

  it('runs at most `concurrency` calls at once', async () => {
    let now = 0;
    let max = 0;
    const slow = new FakeProvider(async () => {
      max = Math.max(max, ++now);
      await new Promise((r) => setTimeout(r, 20));
      now--;
      return ok({ n: 1, word: 'x' });
    });
    const ai = new AIService({ dataDir: null, settings: { concurrency: 2 }, providers: { 'claude-cli': slow } });
    await Promise.all(Array.from({ length: 6 }, () => ai.run(task())));
    expect(max).toBe(2);
  });

  it('runs the built-in tasks on the Fake provider', async () => {
    const ai = new AIService({ dataDir: null, settings: { primary: 'fake', fallbacks: [] } });
    expect((await ai.run(checkAiTask(4, 5))).value.sum).toBe(9);
    expect((await ai.run(visionCheckTask('triangle', 'blue'))).value).toEqual({ shape: 'triangle', color: 'blue' });
    expect((await ai.run(describePhotoTask(figureImage(), 'Sam'))).value.usable).toBe(true);
  });

  it('rejects a wrong vision answer, so a provider that cannot see fails the check', async () => {
    const blind = new FakeProvider(() => ok({ shape: 'circle', color: 'red' }));
    const ai = new AIService({ dataDir: null, settings: { fallbacks: [] }, providers: { 'claude-cli': blind } });
    await expect(ai.run(visionCheckTask('square', 'green'))).rejects.toThrow(/green square/);
  });
});

describe('prompt files', () => {
  it('are all locked and unchanged', () => {
    expect(checkLock()).toEqual({ changed: [], unlocked: [] });
    expect(listPrompts().map((p) => p.name).sort()).toEqual(['check-ai', 'describe-photo', 'draw-effects', 'draw-icons', 'dress-fighter', 'invent-answer', 'invent-character', 'make-abilities', 'vision-check', 'write-questions']);
  });

  it('need every slot filled', () => {
    const p = loadPrompt('check-ai');
    expect(p.slots.sort()).toEqual(['a', 'b']);
    expect(() => renderPrompt(p, { a: '1' })).toThrow(/b/);
    expect(renderPrompt(p, { a: '1', b: '2' }).prompt).toContain('What is 1 plus 2?');
  });
});

// Stand-in CLIs: small node scripts that record how they were called and answer like the real ones.
function fakeCli(dir: string, name: string, body: string): string {
  const path = join(dir, name);
  writeFileSync(path, `#!/usr/bin/env node\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

const req = (extra: Partial<ProviderRequest> = {}): ProviderRequest => ({
  system: 'be json',
  prompt: 'describe',
  images: [shapeImage('circle', 'blue')],
  jsonSchema: toJsonSchema(schema),
  timeoutMs: 10_000,
  taskName: 'unit',
  ...extra,
});

describe('CLI error text', () => {
  it('finds the real reason under an echoed prompt and sorts it', () => {
    const out = ['user', 'You are the AI behind a party fighting game...', ...Array(40).fill('prompt line'), "ERROR: The 'gpt-x' model is not supported when using Codex with a ChatGPT account.", 'tokens used: 0'].join('\n');
    expect(tail(out)).toContain('model is not supported');
    expect(classifyCliError(tail(out))).toBe('config');
    expect(classifyCliError('Failed to authenticate: OAuth session expired and could not be refreshed')).toBe('auth');
    expect(classifyCliError("You've hit your usage limit")).toBe('limit');
  });
});

describe('Claude Code CLI provider', () => {
  let dir: string;
  beforeAll(() => {
    dir = tmp();
  });

  it('sends the photo as an image block, with no tools and no API key, and reads structured_output', async () => {
    const log = join(dir, 'claude-call.json');
    const cmd = fakeCli(dir, 'claude', `
      let input = ''; process.stdin.on('data', d => input += d).on('end', () => {
        require('fs').writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), input, cwd: process.cwd(), key: process.env.ANTHROPIC_API_KEY ?? null }));
        console.log(JSON.stringify({ type: 'system', subtype: 'init', model: 'claude-test' }));
        console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '{"n":1,"word":"x"}', structured_output: { n: 1, word: 'x' } }));
      });`);
    process.env.ANTHROPIC_API_KEY = 'sk-should-not-be-passed';
    try {
      const p = new ClaudeCliProvider(() => ({ command: cmd, model: 'sonnet' }));
      const answer = await p.complete(req());
      expect(answer).toMatchObject({ json: { n: 1, word: 'x' }, model: 'claude-test' });
    } finally {
      delete process.env.ANTHROPIC_API_KEY;
    }
    const call = JSON.parse(readFileSync(log, 'utf8'));
    expect(call.key).toBeNull();
    expect(call.args).toEqual(expect.arrayContaining(['-p', '--tools', '', '--no-session-persistence', '--strict-mcp-config', '--model', 'sonnet', '--json-schema']));
    expect(call.args[call.args.indexOf('--input-format') + 1]).toBe('stream-json');
    expect(call.cwd).toContain('fp-ai-');
    const msg = JSON.parse(call.input);
    expect(msg.message.content[0]).toMatchObject({ type: 'image', source: { type: 'base64', media_type: 'image/png' } });
    expect(msg.message.content[1]).toEqual({ type: 'text', text: 'describe' });
  });

  it('reports usage limits and logins so the service moves to the backup', async () => {
    const limited = fakeCli(dir, 'claude-limit', `console.log(JSON.stringify({ type: 'result', subtype: 'error', is_error: true, result: "You've hit your usage limit" }))`);
    await expect(new ClaudeCliProvider(() => ({ command: limited, model: '' })).complete(req())).rejects.toMatchObject({ kind: 'limit' });
    const loggedOut = fakeCli(dir, 'claude-auth', `console.error('Invalid API key · Please run /login'); process.exit(1)`);
    await expect(new ClaudeCliProvider(() => ({ command: loggedOut, model: '' })).complete(req())).rejects.toMatchObject({ kind: 'auth' });
    await expect(new ClaudeCliProvider(() => ({ command: join(dir, 'nope'), model: '' })).complete(req())).rejects.toMatchObject({ kind: 'missing' });
  });

  it('gives up after the timeout', async () => {
    const hang = fakeCli(dir, 'claude-hang', `setTimeout(() => {}, 60000)`);
    await expect(new ClaudeCliProvider(() => ({ command: hang, model: '' })).complete(req({ timeoutMs: 300 }))).rejects.toMatchObject({ kind: 'timeout' });
  });
});

describe('Codex CLI provider', () => {
  it('passes the prompt on stdin, photos as --image files and a strict schema file', async () => {
    const dir = tmp();
    const log = join(dir, 'codex-call.json');
    const cmd = fakeCli(dir, 'codex', `
      const fs = require('fs'); const a = process.argv.slice(2);
      let input = ''; process.stdin.on('data', d => input += d).on('end', () => {
        const schema = JSON.parse(fs.readFileSync(a[a.indexOf('--output-schema') + 1], 'utf8'));
        const img = fs.readFileSync(a[a.indexOf('--image') + 1]);
        fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args: a, input, schema, png: img.subarray(1, 4).toString(), key: process.env.OPENAI_API_KEY ?? null }));
        fs.writeFileSync(a[a.indexOf('--output-last-message') + 1], '{"n":2,"word":"codex"}');
      });`);
    process.env.OPENAI_API_KEY = 'sk-nope';
    try {
      const answer = await new CodexCliProvider(() => ({ command: cmd, model: '' })).complete(req());
      expect(JSON.parse(answer.text)).toEqual({ n: 2, word: 'codex' });
    } finally {
      delete process.env.OPENAI_API_KEY;
    }
    const call = JSON.parse(readFileSync(log, 'utf8'));
    expect(call.args.slice(0, 2)).toEqual(['exec', '-']);
    expect(call.args).toEqual(expect.arrayContaining(['--sandbox', 'read-only', '--skip-git-repo-check']));
    expect(call.input).toBe('be json\n\ndescribe');
    expect(call.schema).toMatchObject({ additionalProperties: false, required: ['n', 'word'] });
    expect(call.png).toBe('PNG');
    expect(call.key).toBeNull();
  });
});

describe('AI settings API', () => {
  let server: GameServer;
  let dir: string;
  beforeAll(async () => {
    dir = tmp();
    server = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      ai: new AIService({ dataDir: dir, settings: { primary: 'fake', fallbacks: [] } }),
    });
  });
  afterAll(() => server.close());

  const post = (url: string, payload: unknown, headers: Record<string, string> = { 'x-fp-host': '1' }) =>
    server.app.inject({ method: 'POST', url, payload: payload as object, headers: { host: 'localhost:3030', ...headers } });

  it('only answers the host computer, never the tunnel or other websites', async () => {
    expect((await server.app.inject({ url: '/api/ai/status', headers: { host: 'localhost:3030' } })).statusCode).toBe(200);
    expect((await server.app.inject({ url: '/api/ai/status', headers: { host: 'abc.trycloudflare.com', 'cf-connecting-ip': '1.2.3.4' } })).statusCode).toBe(403);
    expect((await server.app.inject({ url: '/settings', headers: { host: 'abc.trycloudflare.com' } })).statusCode).toBe(403);
    expect((await post('/api/ai/settings', { concurrency: 2 }, {})).statusCode).toBe(403);
  });

  it('saves settings to disk and never sends API keys back', async () => {
    const res = await post('/api/ai/settings', { anthropicApi: { apiKey: 'sk-ant-secret-1234' }, fallbacks: ['anthropic-api'], concurrency: 2 });
    const body = res.json();
    expect(body.settings.anthropicApi.key).toBe('key ••••1234');
    expect(JSON.stringify(body)).not.toContain('secret');
    expect(body.chain).toEqual(['fake', 'anthropic-api']);
    const saved = JSON.parse(readFileSync(join(dir, 'ai-settings.json'), 'utf8'));
    expect(saved).toMatchObject({ concurrency: 2, anthropicApi: { apiKey: 'sk-ant-secret-1234' } });
    const status = (await server.app.inject({ url: '/api/ai/status', headers: { host: 'localhost:3030' } })).json();
    expect(JSON.stringify(status)).not.toContain('secret');
    expect(status.providers.find((p: { id: string }) => p.id === 'fake').ready).toBe(true);
    await post('/api/ai/settings', { anthropicApi: { clearKey: true }, fallbacks: [] });
  });

  it('test button runs a text and a picture check', async () => {
    const r = (await post('/api/ai/test', { provider: 'fake' })).json();
    expect(r.ok).toBe(true);
    expect(r.steps).toHaveLength(2);
    expect(r.steps[1].name).toMatch(/^Picture/);
  });

  it('photo test turns an uploaded picture into a character sheet', async () => {
    const image = `data:image/png;base64,${figureImage().data}`;
    const r = (await post('/api/ai/photo-test', { image, name: 'Sam' })).json();
    expect(r.ok).toBe(true);
    expect(characterSheetSchema.safeParse(r.sheet).success).toBe(true);
    expect((await post('/api/ai/photo-test', { image: 'data:text/html;base64,AAAA' })).statusCode).toBe(400);
  });
});
