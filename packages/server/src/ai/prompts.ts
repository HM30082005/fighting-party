/**
 * Locked prompt files (packages/server/prompts/<name>.v<N>.md), shared by every provider.
 *
 * A prompt is never edited in place: a change is a new version file, tested against its golden
 * set (`pnpm ai:golden`) and then added to prompts.lock.json (`pnpm ai:lock`). The loader refuses a
 * locked file whose text no longer matches its lock hash.
 *
 * File format:
 *   ---
 *   name: describe-photo
 *   version: 1
 *   ---
 *   ## system
 *   ...
 *   ## prompt
 *   ... {{slot}} ...
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROMPTS_DIR = fileURLToPath(new URL('../../prompts', import.meta.url));
const LOCK_FILE = 'prompts.lock.json';

export interface PromptFile {
  name: string;
  version: number;
  file: string;
  system: string;
  prompt: string;
  slots: string[];
  hash: string;
}

const FILE_RE = /^([a-z0-9-]+)\.v(\d+)\.md$/;

export const hashText = (text: string) => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');

export function parsePromptFile(file: string, text: string): PromptFile {
  const m = FILE_RE.exec(file);
  if (!m) throw new Error(`Prompt file name "${file}" must look like name.v1.md`);
  const body = text.replace(/\r\n/g, '\n');
  const front = /^---\n([\s\S]*?)\n---\n/.exec(body);
  if (!front) throw new Error(`${file}: missing the --- name/version --- header`);
  const meta = Object.fromEntries(
    front[1]!.split('\n').map((l) => {
      const i = l.indexOf(':');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
  );
  if (meta.name !== m[1] || Number(meta.version) !== Number(m[2])) throw new Error(`${file}: header name/version don't match the file name`);
  const rest = body.slice(front[0].length);
  const sys = /^## system\n([\s\S]*?)\n## prompt\n([\s\S]*)$/m.exec(rest);
  if (!sys) throw new Error(`${file}: needs a "## system" section followed by a "## prompt" section`);
  const system = sys[1]!.trim();
  const prompt = sys[2]!.trim();
  const slots = [...new Set([...`${system}\n${prompt}`.matchAll(/\{\{(\w+)\}\}/g)].map((x) => x[1]!))];
  return { name: m[1]!, version: Number(m[2]), file, system, prompt, slots, hash: hashText(text) };
}

export function readLock(dir = PROMPTS_DIR): Record<string, string> {
  try {
    return JSON.parse(readFileSync(join(dir, LOCK_FILE), 'utf8'));
  } catch {
    return {};
  }
}

/** Every prompt file in the folder. */
export function listPrompts(dir = PROMPTS_DIR): PromptFile[] {
  return readdirSync(dir)
    .filter((f) => FILE_RE.test(f))
    .map((f) => parsePromptFile(f, readFileSync(join(dir, f), 'utf8')));
}

/** Locked prompts whose text changed, and prompts not locked yet. */
export function checkLock(dir = PROMPTS_DIR): { changed: string[]; unlocked: string[] } {
  const lock = readLock(dir);
  const changed: string[] = [];
  const unlocked: string[] = [];
  for (const p of listPrompts(dir)) {
    if (!lock[p.file]) unlocked.push(p.file);
    else if (lock[p.file] !== p.hash) changed.push(p.file);
  }
  return { changed, unlocked };
}

/** Adds new prompt files to the lock. Never rewrites an existing entry. */
export function lockNewPrompts(dir = PROMPTS_DIR): string[] {
  const lock = readLock(dir);
  const added: string[] = [];
  for (const p of listPrompts(dir)) {
    if (lock[p.file]) continue;
    lock[p.file] = p.hash;
    added.push(p.file);
  }
  if (added.length) writeFileSync(join(dir, LOCK_FILE), JSON.stringify(lock, null, 2) + '\n');
  return added;
}

const cache = new Map<string, PromptFile>();

/** The newest locked version of a prompt (or a given version). */
export function loadPrompt(name: string, version?: number, dir = PROMPTS_DIR): PromptFile {
  const key = `${dir}|${name}|${version ?? 'latest'}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const lock = readLock(dir);
  const all = listPrompts(dir).filter((p) => p.name === name && (version === undefined || p.version === version));
  const p = all.sort((a, b) => b.version - a.version)[0];
  if (!p) throw new Error(`No prompt file for "${name}"${version ? ` v${version}` : ''}`);
  if (lock[p.file] && lock[p.file] !== p.hash) {
    throw new Error(`${p.file} was edited after it was locked. Prompts are locked: put the change in a new version file instead.`);
  }
  cache.set(key, p);
  return p;
}

/** Fills {{slots}}. Every slot must be given; values are inserted as plain text. */
export function renderPrompt(p: PromptFile, slots: Record<string, string>): { system: string; prompt: string } {
  for (const s of p.slots) if (!(s in slots)) throw new Error(`${p.file}: missing slot {{${s}}}`);
  const fill = (t: string) => t.replace(/\{\{(\w+)\}\}/g, (_, k: string) => slots[k] ?? '');
  return { system: fill(p.system), prompt: fill(p.prompt) };
}
