/**
 * Codex CLI (`codex exec`), signed in with the host's ChatGPT plan.
 *
 * - Read-only sandbox in an empty temp folder, so it can only answer.
 * - --output-schema (strict JSON Schema) shapes the answer; --output-last-message writes it to a file.
 * - Photos are written to the temp folder and passed with --image.
 * - OPENAI_API_KEY / CODEX_API_KEY are removed from its environment so it uses the plan login.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { strictSchema } from '../json.ts';
import { ProviderError, type AIProvider, type ProviderAnswer, type ProviderDetect, type ProviderRequest } from '../types.ts';
import { classifyCliError, resolveCommand, runProcess, tail, withTempDir } from './process.ts';

export interface CodexCliConfig {
  command: string;
  model: string;
}

const LABEL = 'Codex';
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };

export function codexArgs(cfg: CodexCliConfig, files: { schema: string; out: string; images: string[] }): string[] {
  // The prompt ("-" = read stdin) comes first: --image takes several values and would swallow it.
  const args = ['exec', '-', '--skip-git-repo-check', '--sandbox', 'read-only', '--color', 'never', '--output-schema', files.schema, '--output-last-message', files.out];
  if (cfg.model.trim()) args.push('--model', cfg.model.trim());
  for (const img of files.images) args.push('--image', img);
  return args;
}

export class CodexCliProvider implements AIProvider {
  readonly id = 'codex-cli' as const;
  constructor(private cfg: () => CodexCliConfig) {}

  async detect(): Promise<ProviderDetect> {
    const path = resolveCommand(this.cfg().command || 'codex');
    if (!path) return { ready: false, detail: 'Not installed. Install Codex, then run `codex` once in Terminal and sign in with ChatGPT.' };
    try {
      const r = await runProcess({ command: path, args: ['--version'], timeoutMs: 15_000, label: LABEL });
      return { ready: r.code === 0, detail: r.stdout.trim().split('\n')[0] || tail(r.stderr, 2), path };
    } catch (e) {
      return { ready: false, detail: (e as Error).message, path };
    }
  }

  async complete(req: ProviderRequest): Promise<ProviderAnswer> {
    const cfg = this.cfg();
    const path = resolveCommand(cfg.command || 'codex');
    if (!path) throw new ProviderError('missing', `${LABEL} isn't installed (couldn't find "${cfg.command || 'codex'}").`);
    return withTempDir(async (dir) => {
      const schema = join(dir, 'schema.json');
      const out = join(dir, 'answer.json');
      writeFileSync(schema, JSON.stringify(strictSchema(req.jsonSchema)));
      const images = req.images.map((img, i) => {
        const p = join(dir, `photo-${i}.${EXT[img.mediaType] ?? 'png'}`);
        writeFileSync(p, Buffer.from(img.data, 'base64'));
        return p;
      });
      const r = await runProcess({
        command: path,
        args: codexArgs(cfg, { schema, out, images }),
        stdin: `${req.system}\n\n${req.prompt}`,
        cwd: dir,
        timeoutMs: req.timeoutMs,
        dropEnv: ['OPENAI_API_KEY', 'CODEX_API_KEY'],
        label: LABEL,
      });
      const text = await readFile(out, 'utf8').catch(() => '');
      if (r.code === 0 && text.trim()) return { text };
      const why = tail(r.stderr || r.stdout);
      throw new ProviderError(classifyCliError(why), `${LABEL} failed (exit ${r.code}).`, why);
    });
  }
}
