/** Running the Claude Code / Codex command-line tools safely. */
import { spawn } from 'node:child_process';
import { accessSync, constants, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { ProviderError } from '../types.ts';

/**
 * Where these CLIs usually live. Searched after PATH, so the game still finds them when it was
 * started from somewhere with a short PATH (an app launcher, a GUI shortcut).
 */
function extraDirs(): string[] {
  const h = homedir();
  return [
    join(h, '.local/bin'),
    join(h, '.claude/local'),
    join(h, '.npm-global/bin'),
    join(h, '.volta/bin'),
    join(h, '.bun/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
  ];
}

/** Full path of a command, or null if it isn't installed. A path with a slash is checked as is. */
export function resolveCommand(command: string): string | null {
  const cmd = command.trim().replace(/^~(?=\/)/, homedir());
  if (!cmd) return null;
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  const isExec = (p: string) => {
    try {
      accessSync(p, process.platform === 'win32' ? constants.F_OK : constants.X_OK);
      return true;
    } catch {
      return false;
    }
  };
  if (cmd.includes('/') || cmd.includes('\\') || isAbsolute(cmd)) {
    for (const e of exts) if (isExec(cmd + e)) return cmd + e;
    return null;
  }
  const dirs = [...(process.env.PATH ?? '').split(delimiter).filter(Boolean), ...extraDirs()];
  for (const d of dirs) for (const e of exts) if (isExec(join(d, cmd + e))) return join(d, cmd + e);
  return null;
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export interface RunOptions {
  command: string;
  args: string[];
  stdin?: string;
  timeoutMs: number;
  cwd?: string;
  /** Environment variables to drop, e.g. API keys that would make a CLI bill per use. */
  dropEnv?: string[];
  /** What to call it in error messages. */
  label: string;
}

/** Runs a command with a timeout. stdout is capped at 8 MB. */
export function runProcess(o: RunOptions): Promise<RunResult> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of o.dropEnv ?? []) delete env[k];
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const child = spawn(o.command, o.args, { cwd: o.cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(new ProviderError('timeout', `${o.label} took longer than ${Math.round(o.timeoutMs / 1000)} s.`));
    }, o.timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (d: string) => {
      if (stdout.length < 8e6) stdout += d;
    });
    child.stderr.setEncoding('utf8').on('data', (d: string) => {
      if (stderr.length < 2e5) stderr += d;
    });
    child.on('error', (e: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(
        e.code === 'ENOENT'
          ? new ProviderError('missing', `${o.label} isn't installed (couldn't run "${o.command}").`)
          : new ProviderError('failed', `${o.label} couldn't start: ${e.message}`),
      );
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    child.stdin.on('error', () => {
      /* the process may exit before reading everything; 'close' reports it */
    });
    child.stdin.end(o.stdin ?? '');
  });
}

/** An empty temp folder for one call: the CLI runs there so it can't see the game's files. */
export async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'fp-ai-'));
  try {
    return await fn(dir);
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* the OS cleans tmp eventually */
    }
  }
}

/**
 * The useful part of a CLI's error output, for the settings screen. Codex echoes the whole prompt
 * before failing, so lines that look like errors are picked first; otherwise the last few lines.
 */
export function tail(text: string, lines = 6): string {
  const all = text.trim().split('\n').map((l) => l.trim()).filter(Boolean);
  const errors = all.filter((l) => /(error|not supported|failed|denied|invalid|expired|limit|unauthori[sz]ed|not logged|login)/i.test(l));
  const pick = (errors.length ? errors : all).slice(-lines).join('\n');
  return pick.length > 1200 ? `…${pick.slice(-1200)}` : pick;
}

/** Sorts a CLI's error text into a ProviderError kind. */
export function classifyCliError(text: string): 'auth' | 'limit' | 'config' | 'failed' {
  const t = text.toLowerCase();
  if (/(model_not_found|model is not supported|unknown model|does not exist or you do not have access)/.test(t)) return 'config';
  if (/(not logged in|please log ?in|\/login|invalid api key|unauthori[sz]ed|authenticat|oauth|session expired|401|sign in|not authenticated|credentials)/.test(t)) return 'auth';
  if (/(usage limit|rate limit|limit reached|quota|429|too many requests|overloaded|out of credits|5-hour limit|weekly limit)/.test(t)) return 'limit';
  return 'failed';
}
