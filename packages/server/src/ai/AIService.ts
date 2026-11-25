/**
 * The one door to the AI. Game code calls `ai.run(task)` and always gets a validated value back
 * (or the task's fallback):
 *
 * 1. Cache: the same task with the same inputs is answered from disk (a crash never repeats work).
 * 2. Queue: at most `concurrency` calls run at once (2 to 4), the rest wait their turn.
 * 3. Chain: providers are tried in the host's order (Claude Code first by default).
 * 4. Validation: every answer is checked against the task's Zod schema. A bad answer is retried
 *    on the same provider with the validation errors fed back (up to 3 tries), then the next
 *    provider gets a go.
 * 5. If everything fails, the task's fallback value is used, or an AIError is thrown.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { z } from 'zod';
import { describeIssues, extractJson, toJsonSchema } from './json.ts';
import { AnthropicApiProvider, OpenAIApiProvider } from './providers/apiProviders.ts';
import { ClaudeCliProvider } from './providers/claudeCli.ts';
import { CodexCliProvider } from './providers/codexCli.ts';
import { FakeProvider } from './providers/fake.ts';
import { AISettingsStore } from './settings.ts';
import {
  AIError,
  ProviderError,
  type AIProvider,
  type AIResult,
  type AITask,
  type AttemptLog,
  type ProviderId,
} from './types.ts';

export interface AIServiceOptions {
  /** Folder for ai-settings.json and the ai-cache/ folder. null = memory only (tests). */
  dataDir: string | null;
  /** Replace providers (tests). */
  providers?: Partial<Record<ProviderId, AIProvider>>;
  settings?: ConstructorParameters<typeof AISettingsStore>[1];
  log?: (msg: string) => void;
}

export interface AIStats {
  running: number;
  queued: number;
  done: number;
  failed: number;
  fromCache: number;
  fallbacksUsed: number;
  lastError: string | null;
}

export class AIService {
  readonly settings: AISettingsStore;
  readonly providers: Record<ProviderId, AIProvider>;
  private cacheDir: string | null;
  private log: (msg: string) => void;
  private running = 0;
  private waiting: (() => void)[] = [];
  readonly stats: AIStats = { running: 0, queued: 0, done: 0, failed: 0, fromCache: 0, fallbacksUsed: 0, lastError: null };

  constructor(o: AIServiceOptions) {
    this.settings = new AISettingsStore(o.dataDir ? join(o.dataDir, 'ai-settings.json') : null, o.settings);
    this.cacheDir = o.dataDir ? join(o.dataDir, 'ai-cache') : null;
    this.log = o.log ?? (() => {});
    const s = () => this.settings.get();
    this.providers = {
      'claude-cli': new ClaudeCliProvider(() => s().claudeCli),
      'codex-cli': new CodexCliProvider(() => s().codexCli),
      'anthropic-api': new AnthropicApiProvider(() => s().anthropicApi),
      'openai-api': new OpenAIApiProvider(() => s().openaiApi),
      fake: new FakeProvider(),
      ...o.providers,
    };
  }

  async run<T>(task: AITask<T>): Promise<AIResult<T>> {
    const started = Date.now();
    const useCache = task.cache !== false && !!this.cacheDir;
    const key = useCache ? cacheKey(task) : '';
    if (useCache) {
      const hit = this.readCache(key, task.schema);
      if (hit !== undefined) {
        this.stats.fromCache++;
        return { value: hit, source: 'cache', attempts: [], ms: Date.now() - started };
      }
    }

    const attempts: AttemptLog[] = [];
    const release = await this.acquire();
    try {
      // Switched off on /settings: games get their fallbacks straight away. Explicit tests
      // (task.providers: the settings page's Test button, the golden runner) still run.
      const chain = task.providers ?? (this.settings.get().enabled ? this.settings.chain() : []);
      if (!chain.length) attempts.push({ provider: this.settings.get().primary, ok: false, ms: 0, error: 'the AI is switched off in settings' });
      for (const id of chain) {
        const value = await this.tryProvider(id, task, attempts);
        if (value !== undefined) {
          if (useCache) this.writeCache(key, task.name, id, value);
          this.stats.done++;
          return { value, source: id, attempts, ms: Date.now() - started };
        }
      }
    } finally {
      release();
    }

    const summary = attempts.map((a) => `${a.provider}: ${a.error}`).join(' | ');
    this.stats.lastError = summary.slice(0, 500);
    if (task.fallback) {
      this.stats.fallbacksUsed++;
      this.log(`AI task "${task.name}" used its fallback (${summary})`);
      return { value: task.fallback(), source: 'fallback', attempts, ms: Date.now() - started };
    }
    this.stats.failed++;
    throw new AIError(`No AI could answer "${task.name}". ${summary}`, attempts);
  }

  /** Runs one provider: up to maxAttempts tries for bad answers, one retry for crashes/timeouts. */
  private async tryProvider<T>(id: ProviderId, task: AITask<T>, attempts: AttemptLog[]): Promise<T | undefined> {
    const provider = this.providers[id];
    const jsonSchema = toJsonSchema(task.schema);
    const maxBad = task.maxAttempts ?? 3;
    let bad = 0;
    let crashes = 0;
    let prompt = task.prompt;
    while (bad < maxBad) {
      const t0 = Date.now();
      try {
        const answer = await provider.complete({
          system: task.system,
          prompt,
          images: task.images ?? [],
          jsonSchema,
          timeoutMs: task.timeoutMs ?? this.settings.get().timeoutSec * 1000,
          taskName: task.name,
          fake: task.fake,
        });
        let raw: unknown;
        try {
          raw = answer.json !== undefined ? answer.json : extractJson(answer.text);
        } catch (e) {
          bad++;
          attempts.push({ provider: id, ok: false, ms: Date.now() - t0, error: (e as Error).message });
          prompt = retryPrompt(task.prompt, (e as Error).message, answer.text);
          continue;
        }
        const parsed = task.schema.safeParse(raw);
        if (parsed.success) {
          attempts.push({ provider: id, ok: true, ms: Date.now() - t0 });
          return parsed.data;
        }
        bad++;
        const issues = describeIssues(parsed.error);
        attempts.push({ provider: id, ok: false, ms: Date.now() - t0, error: `Invalid answer:\n${issues}` });
        prompt = retryPrompt(task.prompt, issues, JSON.stringify(raw));
      } catch (e) {
        const err = e instanceof ProviderError ? e : new ProviderError('failed', (e as Error).message);
        attempts.push({ provider: id, ok: false, ms: Date.now() - t0, error: err.detail ? `${err.message} ${err.detail}` : err.message });
        // Crashes and timeouts get one more go; logins, limits and missing tools move on at once.
        if ((err.kind === 'failed' || err.kind === 'timeout') && crashes++ === 0) continue;
        return undefined;
      }
    }
    return undefined;
  }

  // ------------------------------------------------------------------ queue

  private acquire(): Promise<() => void> {
    const release = () => {
      this.running--;
      this.stats.running = this.running;
      const next = this.waiting.shift();
      this.stats.queued = this.waiting.length;
      next?.();
    };
    return new Promise((resolve) => {
      const go = () => {
        this.running++;
        this.stats.running = this.running;
        resolve(release);
      };
      if (this.running < this.settings.get().concurrency) go();
      else {
        this.waiting.push(go);
        this.stats.queued = this.waiting.length;
      }
    });
  }

  // ------------------------------------------------------------------ cache

  private readCache<T>(key: string, schema: z.ZodType<T>): T | undefined {
    try {
      const entry = JSON.parse(readFileSync(join(this.cacheDir!, `${key}.json`), 'utf8'));
      const parsed = schema.safeParse(entry.value);
      return parsed.success ? parsed.data : undefined;
    } catch {
      return undefined;
    }
  }

  private writeCache(key: string, name: string, provider: ProviderId, value: unknown) {
    try {
      mkdirSync(this.cacheDir!, { recursive: true });
      writeFileSync(join(this.cacheDir!, `${key}.json`), JSON.stringify({ task: name, provider, at: Date.now(), value }));
    } catch (e) {
      this.log(`Couldn't save an AI answer to the cache: ${(e as Error).message}`);
    }
  }

  cacheSize(): number {
    if (!this.cacheDir) return 0;
    try {
      return readdirSync(this.cacheDir).filter((f) => f.endsWith('.json')).length;
    } catch {
      return 0;
    }
  }
}

/** Same task + same inputs = same key. Images are hashed, not stored. */
export function cacheKey(task: AITask<unknown>): string {
  const h = createHash('sha256');
  h.update(JSON.stringify([task.name, task.version ?? 0, task.system, task.prompt, toJsonSchema(task.schema)]));
  for (const img of task.images ?? []) h.update(img.mediaType).update(img.data);
  return `${task.name.replace(/[^\w-]/g, '_')}-${h.digest('hex').slice(0, 32)}`;
}

function retryPrompt(original: string, problem: string, previous: string): string {
  return `${original}

---
Your previous answer could not be used:
${problem}

Previous answer:
${previous.slice(0, 3000)}

Answer again with corrected JSON only, matching the schema exactly.`;
}
