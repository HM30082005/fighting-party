/**
 * Claude Code CLI, headless (`claude -p`), signed in with the host's own Claude plan.
 *
 * - The request goes in on stdin as one stream-json user message, so photos travel as base64
 *   image blocks (checked: Claude Code reads images this way in print mode).
 * - --json-schema makes Claude Code return `structured_output` that matches the schema.
 * - No tools, no MCP servers, no settings files, no saved session, and an empty temp folder as
 *   the working directory: the model can only answer, never touch files.
 * - ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN are removed from its environment, so it always uses
 *   the plan login and never bills an API key by accident.
 */
import { ProviderError, type AIProvider, type ProviderAnswer, type ProviderDetect, type ProviderRequest } from '../types.ts';
import { classifyCliError, resolveCommand, runProcess, tail, withTempDir } from './process.ts';

export interface ClaudeCliConfig {
  command: string;
  /** Empty = Claude Code's default model. Aliases like "sonnet" or "haiku" work. */
  model: string;
}

const LABEL = 'Claude Code';
const LOGIN_HINT = 'Fix: open Terminal, run `claude auth login` and sign in with your Claude account.';
const DROP_ENV = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX'];

export function claudeCliArgs(req: ProviderRequest, cfg: ClaudeCliConfig): string[] {
  const args = [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--tools', '',
    '--strict-mcp-config',
    '--setting-sources', '',
    '--no-session-persistence',
    '--system-prompt', req.system,
    '--json-schema', JSON.stringify(req.jsonSchema),
  ];
  if (cfg.model.trim()) args.push('--model', cfg.model.trim());
  return args;
}

export function claudeCliInput(req: ProviderRequest): string {
  const content = [
    ...req.images.map((img) => ({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.data } })),
    { type: 'text', text: req.prompt },
  ];
  return JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n';
}

/** Reads the `result` line out of Claude Code's stream-json output. */
export function parseClaudeStream(stdout: string): ProviderAnswer {
  let result: Record<string, unknown> | null = null;
  let model: string | undefined;
  for (const line of stdout.split('\n')) {
    const s = line.trim();
    if (!s.startsWith('{')) continue;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(s);
    } catch {
      continue;
    }
    if (msg.type === 'system' && msg.subtype === 'init' && typeof msg.model === 'string') model = msg.model;
    if (msg.type === 'result') result = msg;
  }
  if (!result) throw new ProviderError('failed', `${LABEL} finished without an answer.`, tail(stdout));
  const text = typeof result.result === 'string' ? result.result : '';
  if (result.is_error === true) {
    const kind = classifyCliError(text + ' ' + String(result.subtype ?? ''));
    throw new ProviderError(kind, `${LABEL} said: ${text.slice(0, 300) || String(result.subtype)}${kind === 'auth' ? ` ${LOGIN_HINT}` : ''}`);
  }
  return { json: result.structured_output ?? undefined, text, model };
}

export class ClaudeCliProvider implements AIProvider {
  readonly id = 'claude-cli' as const;
  constructor(private cfg: () => ClaudeCliConfig) {}

  async detect(): Promise<ProviderDetect> {
    const path = resolveCommand(this.cfg().command || 'claude');
    if (!path) return { ready: false, detail: 'Not installed. Install Claude Code, then run `claude` once in Terminal and log in.' };
    try {
      const r = await runProcess({ command: path, args: ['--version'], timeoutMs: 15_000, label: LABEL });
      const v = r.stdout.trim().split('\n')[0] ?? '';
      if (r.code !== 0) return { ready: false, detail: v || tail(r.stderr, 2), path };
      // `claude auth status` prints JSON with loggedIn; older versions without it are left alone.
      const auth = await runProcess({ command: path, args: ['auth', 'status'], timeoutMs: 15_000, label: LABEL, dropEnv: DROP_ENV }).catch(() => null);
      const loggedIn = auth ? /"loggedIn"\s*:\s*(true|false)/.exec(auth.stdout)?.[1] : undefined;
      if (loggedIn === 'false') return { ready: false, detail: `${v} · not logged in. Run \`claude auth login\` in Terminal.`, path };
      return { ready: true, detail: v, path };
    } catch (e) {
      return { ready: false, detail: (e as Error).message, path };
    }
  }

  async complete(req: ProviderRequest): Promise<ProviderAnswer> {
    const cfg = this.cfg();
    const path = resolveCommand(cfg.command || 'claude');
    if (!path) throw new ProviderError('missing', `${LABEL} isn't installed (couldn't find "${cfg.command || 'claude'}").`);
    return withTempDir(async (cwd) => {
      const r = await runProcess({
        command: path,
        args: claudeCliArgs(req, cfg),
        stdin: claudeCliInput(req),
        cwd,
        timeoutMs: req.timeoutMs,
        dropEnv: DROP_ENV,
        label: LABEL,
      });
      // A result line explains most failures (limits, login), so read it before the exit code.
      if (r.stdout.includes('"type":"result"')) return parseClaudeStream(r.stdout);
      const why = tail(`${r.stderr}\n${r.stdout}`);
      const kind = classifyCliError(why);
      throw new ProviderError(kind, `${LABEL} failed (exit ${r.code}).${kind === 'auth' ? ` ${LOGIN_HINT}` : ''}`, why);
    });
  }
}
