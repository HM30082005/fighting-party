/** Offline provider for development and tests: answers with the task's made-up value. */
import { ProviderError, type AIProvider, type ProviderAnswer, type ProviderDetect, type ProviderRequest } from '../types.ts';

/** Tests can script replies: return an answer, or throw a ProviderError. */
export type FakeScript = (req: ProviderRequest, call: number) => ProviderAnswer | Promise<ProviderAnswer>;

export class FakeProvider implements AIProvider {
  readonly id = 'fake' as const;
  calls = 0;
  constructor(
    private script?: FakeScript,
    private delayMs = 0,
  ) {}

  async detect(): Promise<ProviderDetect> {
    return { ready: true, detail: 'Made-up answers, no AI.' };
  }

  async complete(req: ProviderRequest): Promise<ProviderAnswer> {
    const call = ++this.calls;
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    if (this.script) return this.script(req, call);
    if (!req.fake) throw new ProviderError('config', `The Fake provider has no made-up answer for "${req.taskName}".`);
    const value = req.fake();
    return { json: value, text: JSON.stringify(value), model: 'fake' };
  }
}
