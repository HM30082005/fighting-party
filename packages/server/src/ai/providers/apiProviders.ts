/**
 * Pay-per-use fallbacks: an Anthropic or OpenAI API key the host types into the settings screen
 * (or sets as ANTHROPIC_API_KEY / OPENAI_API_KEY). Off unless the host puts them in the chain.
 */
import Anthropic from '@anthropic-ai/sdk';
import { strictSchema } from '../json.ts';
import { ProviderError, type AIProvider, type ProviderAnswer, type ProviderDetect, type ProviderRequest } from '../types.ts';

export interface ApiConfig {
  apiKey: string;
  model: string;
}

export const maskKey = (k: string) => (k ? `key ••••${k.slice(-4)}` : '');

// ------------------------------------------------------------------------------------ Anthropic

export class AnthropicApiProvider implements AIProvider {
  readonly id = 'anthropic-api' as const;
  constructor(private cfg: () => ApiConfig) {}

  private key() {
    return this.cfg().apiKey.trim() || process.env.ANTHROPIC_API_KEY?.trim() || '';
  }

  async detect(): Promise<ProviderDetect> {
    const k = this.key();
    return k ? { ready: true, detail: `${maskKey(k)} · ${this.cfg().model}` } : { ready: false, detail: 'No API key set.' };
  }

  async complete(req: ProviderRequest): Promise<ProviderAnswer> {
    const apiKey = this.key();
    if (!apiKey) throw new ProviderError('config', 'No Anthropic API key set.');
    const client = new Anthropic({ apiKey, timeout: req.timeoutMs, maxRetries: 1 });
    try {
      const res = await client.messages.create({
        model: this.cfg().model || 'claude-opus-5-5',
        max_tokens: 16000,
        system: req.system,
        messages: [
          {
            role: 'user',
            content: [
              ...req.images.map((img) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: img.mediaType, data: img.data } })),
              { type: 'text' as const, text: req.prompt },
            ],
          },
        ],
        output_config: { format: { type: 'json_schema', schema: req.jsonSchema } },
      });
      if (res.stop_reason === 'refusal') throw new ProviderError('failed', 'The model declined this request.');
      if (res.stop_reason === 'max_tokens') throw new ProviderError('failed', 'The answer was cut off (too long).');
      const text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
      return { text, model: res.model };
    } catch (e) {
      if (e instanceof ProviderError) throw e;
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new ProviderError('auth', 'The Anthropic API key was rejected.');
      if (e instanceof Anthropic.RateLimitError) throw new ProviderError('limit', 'Anthropic API rate limit reached.');
      if (e instanceof Anthropic.APIConnectionTimeoutError) throw new ProviderError('timeout', 'The Anthropic API took too long.');
      if (e instanceof Anthropic.BadRequestError || e instanceof Anthropic.NotFoundError) throw new ProviderError('config', `Anthropic API: ${e.message}`);
      if (e instanceof Anthropic.APIError) throw new ProviderError('failed', `Anthropic API: ${e.message}`);
      throw new ProviderError('failed', `Anthropic API: ${(e as Error).message}`);
    }
  }
}

// ------------------------------------------------------------------------------------ OpenAI

export class OpenAIApiProvider implements AIProvider {
  readonly id = 'openai-api' as const;
  constructor(private cfg: () => ApiConfig) {}

  private key() {
    return this.cfg().apiKey.trim() || process.env.OPENAI_API_KEY?.trim() || '';
  }

  async detect(): Promise<ProviderDetect> {
    const k = this.key();
    return k ? { ready: true, detail: `${maskKey(k)} · ${this.cfg().model}` } : { ready: false, detail: 'No API key set.' };
  }

  async complete(req: ProviderRequest): Promise<ProviderAnswer> {
    const apiKey = this.key();
    if (!apiKey) throw new ProviderError('config', 'No OpenAI API key set.');
    const body = {
      model: this.cfg().model || 'gpt-5-mini',
      instructions: req.system,
      input: [
        {
          role: 'user',
          content: [
            ...req.images.map((img) => ({ type: 'input_image', image_url: `data:${img.mediaType};base64,${img.data}` })),
            { type: 'input_text', text: req.prompt },
          ],
        },
      ],
      text: { format: { type: 'json_schema', name: 'answer', schema: strictSchema(req.jsonSchema), strict: false } },
    };
    let res: Response;
    try {
      res = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(req.timeoutMs),
      });
    } catch (e) {
      const name = (e as Error).name;
      throw new ProviderError(name === 'TimeoutError' ? 'timeout' : 'failed', `OpenAI API: ${(e as Error).message}`);
    }
    const data = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (!res.ok) {
      const msg = `OpenAI API: ${data?.error?.message ?? res.statusText}`;
      throw new ProviderError(res.status === 401 || res.status === 403 ? 'auth' : res.status === 429 ? 'limit' : res.status === 400 || res.status === 404 ? 'config' : 'failed', msg);
    }
    const text = (data.output ?? [])
      .flatMap((o: any) => o?.content ?? [])
      .filter((c: any) => c?.type === 'output_text')
      .map((c: any) => c.text)
      .join('');
    return { text, model: data.model };
  }
}
