/**
 * AI settings, saved as JSON next to the game database (data/ai-settings.json, never committed:
 * data/ is git-ignored). API keys stay on the host's computer and are never sent to the browser
 * in full.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import { maskKey } from './providers/apiProviders.ts';
import { PROVIDER_IDS, type ProviderId } from './types.ts';

const providerId = z.enum(PROVIDER_IDS);
const cli = z.object({ command: z.string().max(500), model: z.string().max(100) });
const api = z.object({ apiKey: z.string().max(400), model: z.string().max(100) });

export const aiSettingsSchema = z.object({
  /** Off = games use no AI at all: random fighters, backup questions and answers. Tests on /settings still work. */
  enabled: z.boolean(),
  primary: providerId,
  /** Tried in order when the primary fails (not installed, logged out, usage limit, bad answers). */
  fallbacks: z.array(providerId).max(4),
  /** AI calls running at the same time (the plan says 2 to 4). */
  concurrency: z.number().int().min(1).max(4),
  /** Seconds before one call is given up. */
  timeoutSec: z.number().int().min(20).max(600),
  /** Run a tiny test call when the game starts. */
  startupCheck: z.boolean(),
  claudeCli: cli,
  codexCli: cli,
  anthropicApi: api,
  openaiApi: api,
});
export type AISettings = z.infer<typeof aiSettingsSchema>;

export const DEFAULT_AI_SETTINGS: AISettings = {
  enabled: true,
  primary: 'claude-cli',
  fallbacks: ['codex-cli'],
  concurrency: 3,
  timeoutSec: 180,
  startupCheck: true,
  claudeCli: { command: 'claude', model: '' },
  codexCli: { command: 'codex', model: '' },
  anthropicApi: { apiKey: '', model: 'claude-opus-5-5' },
  openaiApi: { apiKey: '', model: 'gpt-5-mini' },
};

/** What the settings page may send: everything optional; an API key of "" keeps the saved one unless clearKey is set. */
export const aiSettingsPatchSchema = z.object({
  enabled: z.boolean().optional(),
  primary: providerId.optional(),
  fallbacks: z.array(providerId).max(4).optional(),
  concurrency: z.number().int().min(1).max(4).optional(),
  timeoutSec: z.number().int().min(20).max(600).optional(),
  startupCheck: z.boolean().optional(),
  claudeCli: cli.partial().optional(),
  codexCli: cli.partial().optional(),
  anthropicApi: api.partial().extend({ clearKey: z.boolean().optional() }).optional(),
  openaiApi: api.partial().extend({ clearKey: z.boolean().optional() }).optional(),
});
export type AISettingsPatch = z.infer<typeof aiSettingsPatchSchema>;

export class AISettingsStore {
  private value: AISettings;

  /** path = null keeps settings in memory only (tests). */
  constructor(
    private path: string | null,
    initial?: Partial<AISettings>,
  ) {
    this.value = { ...DEFAULT_AI_SETTINGS, ...this.load(), ...initial };
  }

  private load(): Partial<AISettings> {
    if (!this.path) return {};
    try {
      const raw = JSON.parse(readFileSync(this.path, 'utf8'));
      const merged = aiSettingsSchema.safeParse({ ...DEFAULT_AI_SETTINGS, ...raw });
      return merged.success ? merged.data : {};
    } catch {
      return {};
    }
  }

  get(): AISettings {
    return this.value;
  }

  update(patch: AISettingsPatch): AISettings {
    const v = structuredClone(this.value);
    if (patch.primary) v.primary = patch.primary;
    if (patch.fallbacks) v.fallbacks = [...new Set(patch.fallbacks)].filter((p) => p !== (patch.primary ?? v.primary));
    if (patch.concurrency) v.concurrency = patch.concurrency;
    if (patch.timeoutSec) v.timeoutSec = patch.timeoutSec;
    if (patch.startupCheck !== undefined) v.startupCheck = patch.startupCheck;
    if (patch.enabled !== undefined) v.enabled = patch.enabled;
    if (patch.claudeCli) Object.assign(v.claudeCli, strip(patch.claudeCli));
    if (patch.codexCli) Object.assign(v.codexCli, strip(patch.codexCli));
    for (const k of ['anthropicApi', 'openaiApi'] as const) {
      const p = patch[k];
      if (!p) continue;
      if (p.model !== undefined) v[k].model = p.model.trim();
      if (p.clearKey) v[k].apiKey = '';
      else if (p.apiKey?.trim()) v[k].apiKey = p.apiKey.trim();
    }
    v.fallbacks = v.fallbacks.filter((p) => p !== v.primary);
    this.value = aiSettingsSchema.parse(v);
    this.save();
    return this.value;
  }

  private save() {
    if (!this.path) return;
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.value, null, 2), { mode: 0o600 });
    renameSync(tmp, this.path);
  }

  /** Safe to send to the browser: keys masked. */
  publicView() {
    const v = this.value;
    return {
      ...v,
      anthropicApi: { model: v.anthropicApi.model, key: maskKey(v.anthropicApi.apiKey), envKey: !!process.env.ANTHROPIC_API_KEY },
      openaiApi: { model: v.openaiApi.model, key: maskKey(v.openaiApi.apiKey), envKey: !!process.env.OPENAI_API_KEY },
    };
  }

  /** The order providers are tried in. */
  chain(): ProviderId[] {
    return [this.value.primary, ...this.value.fallbacks.filter((p) => p !== this.value.primary)];
  }
}

function strip<T extends Record<string, unknown>>(o: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = typeof v === 'string' ? v.trim() : v;
  return out as Partial<T>;
}
