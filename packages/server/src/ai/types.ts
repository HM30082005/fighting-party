/**
 * Stage 5: the AI layer's shared types.
 *
 * Game code never talks to a model directly. It builds an AITask (prompt + Zod schema) and hands it
 * to AIService, which picks a provider, validates the answer, retries, falls back and caches.
 * Only LLMs are used: no image-generation models anywhere. Images go *into* the model (photos),
 * never come out of it.
 */
import type { z } from 'zod';

export const PROVIDER_IDS = ['claude-cli', 'codex-cli', 'anthropic-api', 'openai-api', 'fake'] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  'claude-cli': 'Claude Code (your Claude plan)',
  'codex-cli': 'Codex (your ChatGPT plan)',
  'anthropic-api': 'Anthropic API key (pay per use)',
  'openai-api': 'OpenAI API key (pay per use)',
  fake: 'Fake (offline, made-up answers)',
};

export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

export interface AIImage {
  mediaType: ImageMediaType;
  /** Base64, no data: prefix. */
  data: string;
}

/** What a provider is asked to do: one request, one JSON answer. */
export interface ProviderRequest {
  system: string;
  prompt: string;
  images: AIImage[];
  /** JSON Schema of the answer (made from the task's Zod schema). */
  jsonSchema: Record<string, unknown>;
  timeoutMs: number;
  /** Name of the task, for logs and the Fake provider. */
  taskName: string;
  /** The task's made-up answer, used only by the Fake provider. */
  fake?: () => unknown;
}

export interface ProviderAnswer {
  /** Already-parsed JSON when the provider returns structured output. */
  json?: unknown;
  /** Raw text, parsed by the service when json is missing. */
  text: string;
  model?: string;
}

export interface AIProvider {
  readonly id: ProviderId;
  complete(req: ProviderRequest): Promise<ProviderAnswer>;
  /** Quick local check (is the CLI installed / is a key set?). Never calls the model. */
  detect(): Promise<ProviderDetect>;
}

export interface ProviderDetect {
  ready: boolean;
  /** e.g. "2.1.40 (Claude Code)" or "key ••••1a2b". */
  detail: string;
  path?: string;
}

/**
 * Why a provider failed. Every kind moves on to the next provider in the chain, except
 * 'failed' and 'timeout', which get one more try on the same provider first.
 */
export type ProviderErrorKind = 'missing' | 'auth' | 'limit' | 'timeout' | 'failed' | 'config';

export class ProviderError extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

/** Thrown by AIService when every provider failed and the task has no fallback. */
export class AIError extends Error {
  constructor(
    message: string,
    readonly attempts: AttemptLog[],
  ) {
    super(message);
    this.name = 'AIError';
  }
}

export interface AITask<T> {
  /** Stable name, e.g. "describe-photo". Part of the cache key. */
  name: string;
  /** Prompt version, part of the cache key. */
  version?: number;
  system: string;
  prompt: string;
  /**
   * The answer's shape. Keep every field required (no .optional()): Codex and OpenAI structured
   * output need all fields present. Use nullable or "" instead.
   */
  schema: z.ZodType<T>;
  images?: AIImage[];
  /** Made-up answer for the Fake provider. Without it the Fake provider fails the task. */
  fake?: () => T;
  /** Game-side default when every provider fails, so a round never gets stuck. */
  fallback?: () => T;
  /** Default true. Tests and the settings screen turn it off. */
  cache?: boolean;
  /** Bad answers allowed per provider before moving on (default 3). */
  maxAttempts?: number;
  timeoutMs?: number;
  /** Use only these providers, in this order, instead of the host's chain. */
  providers?: ProviderId[];
}

export interface AttemptLog {
  provider: ProviderId;
  ok: boolean;
  ms: number;
  error?: string;
}

export interface AIResult<T> {
  value: T;
  /** Who answered; 'cache' or 'fallback' when no model was called. */
  source: ProviderId | 'cache' | 'fallback';
  attempts: AttemptLog[];
  ms: number;
}
