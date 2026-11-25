/**
 * The host's AI settings API (used by /settings). Only answers requests made on the host's own
 * computer: anything that came through the tunnel or the Wi-Fi gets 403, so players can't read
 * or change settings or burn the host's AI usage.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AIError, PROVIDER_IDS, PROVIDER_LABELS, type AIImage, type ProviderId } from './types.ts';
import type { AIService } from './AIService.ts';
import { aiSettingsPatchSchema } from './settings.ts';
import { checkAiTask, describePhotoTask, randomShape, visionCheckTask } from './tasks.ts';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** True only for a browser on this computer opening http://localhost (not the tunnel, not the LAN). */
export function isHostRequest(req: FastifyRequest): boolean {
  if (!LOOPBACK.has(req.socket.remoteAddress ?? '')) return false;
  // The Cloudflare tunnel connects from localhost too; its requests carry these headers and the public host name.
  if (req.headers['cf-connecting-ip'] || req.headers['cf-ray'] || req.headers['x-forwarded-for']) return false;
  const host = String(req.headers.host ?? '').replace(/:\d+$/, '');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) return false;
  // A custom header forces a CORS preflight, so another website can't post here from the host's browser.
  return req.method === 'GET' || req.headers['x-fp-host'] === '1';
}

const dataUrl = z
  .string()
  .max(12_000_000)
  .regex(/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/, 'must be a PNG, JPEG, WebP or GIF image');

export function imageFromDataUrl(url: string): AIImage {
  const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/.exec(url)!;
  return { mediaType: m[1] as AIImage['mediaType'], data: m[2]! };
}

export interface TestStep {
  name: string;
  ok: boolean;
  ms: number;
  answer?: unknown;
  error?: string;
}

/** Text check + picture check on one provider, no cache, no fallback. */
export async function testProvider(ai: AIService, id: ProviderId, random = Math.random): Promise<{ ok: boolean; steps: TestStep[] }> {
  const steps: TestStep[] = [];
  const a = 10 + Math.floor(random() * 80);
  const b = 10 + Math.floor(random() * 80);
  const pic = randomShape(random);
  const checks = [
    { name: `Text: ${a} + ${b}`, task: checkAiTask(a, b) },
    { name: `Picture: a ${pic.color} ${pic.shape}`, task: visionCheckTask(pic.shape, pic.color) },
  ] as const;
  for (const c of checks) {
    const t0 = Date.now();
    try {
      const r = await ai.run({ ...(c.task as Parameters<AIService['run']>[0]), providers: [id] });
      steps.push({ name: c.name, ok: true, ms: Date.now() - t0, answer: r.value });
    } catch (e) {
      const err = e instanceof AIError ? e.attempts.map((x) => x.error).filter(Boolean).join(' · ') : (e as Error).message;
      steps.push({ name: c.name, ok: false, ms: Date.now() - t0, error: err || (e as Error).message });
      if (c === checks[0]) break; // no point sending a picture if text already fails
    }
  }
  return { ok: steps.length === checks.length && steps.every((s) => s.ok), steps };
}

export function registerAIRoutes(app: FastifyInstance, ai: AIService) {
  const guard = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!isHostRequest(req)) return reply.code(403).send({ ok: false, error: 'AI settings can only be changed on the host computer (http://localhost).' });
  };
  const lastTests = new Map<ProviderId, { at: number; ok: boolean; steps: TestStep[] }>();

  app.get('/settings', { preHandler: guard }, (_req, reply) => reply.sendFile('settings.html'));

  app.get('/api/ai/status', { preHandler: guard }, async () => {
    const providers = await Promise.all(
      PROVIDER_IDS.map(async (id) => ({ id, label: PROVIDER_LABELS[id], ...(await ai.providers[id].detect()), lastTest: lastTests.get(id) ?? null })),
    );
    return { ok: true, settings: ai.settings.publicView(), chain: ai.settings.chain(), providers, stats: { ...ai.stats, cached: ai.cacheSize() } };
  });

  app.post('/api/ai/settings', { preHandler: guard }, async (req, reply) => {
    const parsed = aiSettingsPatchSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ ok: false, error: parsed.error.issues[0]?.message ?? 'Bad settings' });
    ai.settings.update(parsed.data);
    return { ok: true, settings: ai.settings.publicView(), chain: ai.settings.chain() };
  });

  app.post('/api/ai/test', { preHandler: guard }, async (req, reply) => {
    const parsed = z.object({ provider: z.enum(PROVIDER_IDS) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ ok: false, error: 'Unknown provider' });
    const result = await testProvider(ai, parsed.data.provider);
    lastTests.set(parsed.data.provider, { at: Date.now(), ...result });
    return result;
  });

  app.post('/api/ai/photo-test', { preHandler: guard, bodyLimit: 13_000_000 }, async (req, reply) => {
    const parsed = z.object({ image: dataUrl, name: z.string().max(24).optional(), provider: z.enum(PROVIDER_IDS).optional() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ ok: false, error: parsed.error.issues[0]?.message ?? 'Bad photo' });
    const task = describePhotoTask(imageFromDataUrl(parsed.data.image), parsed.data.name ?? 'Test player', { cache: false });
    try {
      const r = await ai.run(parsed.data.provider ? { ...task, providers: [parsed.data.provider] } : task);
      return { ok: true, source: r.source, ms: r.ms, attempts: r.attempts, sheet: r.value };
    } catch (e) {
      return { ok: false, error: (e as Error).message, attempts: e instanceof AIError ? e.attempts : [] };
    }
  });
}
