/**
 * Stage 10: saved fighters (presets). A saved fighter keeps its look, what the AI saw in the
 * photo, its 5 abilities with their art and the 3 picked last time. Loading one skips the photo
 * and the survey questions about that player: its abilities come from the save.
 */
import { PRESET_FORMAT, PRESET_VERSION, presetFileSchema, type PresetFile, type PresetSummary } from '@fp/shared';
import { parseAbility } from '../abilities/parse.ts';
import { fixedKit, type DraftEntry } from '../abilities/library.ts';
import type { Storage } from '../storage.ts';

/** The host's library as the room sees it. */
export interface PresetLibrary {
  list(): { id: number; file: PresetFile }[];
  get(id: number): PresetFile | null;
  /** Saves (or updates `id`), returns the library id. */
  put(file: PresetFile, id?: number | null): number;
}

/** A saved fighter loaded into this game. */
export interface LoadedPreset {
  /** Library id (null only while a file is being loaded without a library). */
  id: number | null;
  file: PresetFile;
  entries: DraftEntry[];
}

/** Checks a saved fighter (a library row or an uploaded file). Throws with a readable reason. */
export function readPreset(raw: unknown): PresetFile {
  const parsed = presetFileSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`not a saved fighter (${issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid'})`);
  }
  const abilities = parsed.data.abilities.map((a, i) => {
    const res = parseAbility(a.ability);
    if (!res.ability) throw new Error(`ability ${i + 1} is broken (${res.warnings[0] ?? 'invalid'})`);
    // The art key belongs to the game it was drawn in; the room gives it a new one.
    const { art: _art, ...ability } = res.ability;
    return { ...a, ability };
  });
  return { ...parsed.data, abilities };
}

/** Parses JSON text from a phone. */
export function readPresetText(text: string): PresetFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("that file isn't a saved fighter");
  }
  return readPreset(raw);
}

export function loadPreset(file: PresetFile, id: number | null): LoadedPreset {
  return { id, file, entries: fixedKit(file.abilities.map((a) => a.ability)) };
}

export function makePresetFile(p: Omit<PresetFile, 'format' | 'version' | 'savedAt'>): PresetFile {
  return { format: PRESET_FORMAT, version: PRESET_VERSION, savedAt: Date.now(), ...p };
}

export function summary(id: number, f: PresetFile, taken: boolean): PresetSummary {
  return { id, name: f.name, look: f.look, abilities: f.abilities.map((a) => a.ability.name), savedAt: f.savedAt, taken };
}

/** The library on top of the SQLite store. Broken rows are skipped (and logged), never fatal. */
export function storageLibrary(storage: Storage, log: (m: string) => void = () => {}): PresetLibrary {
  return {
    list() {
      const out: { id: number; file: PresetFile }[] = [];
      for (const row of storage.listPresets()) {
        try {
          out.push({ id: row.id, file: readPreset(row.data) });
        } catch (e) {
          log(`Saved fighter ${row.id} (${row.name}) skipped: ${(e as Error).message}`);
        }
      }
      return out;
    },
    get(id) {
      const row = storage.getPreset(id);
      if (!row) return null;
      try {
        return readPreset(row.data);
      } catch (e) {
        log(`Saved fighter ${id} skipped: ${(e as Error).message}`);
        return null;
      }
    },
    put: (file, id) => storage.putPreset(file, id),
  };
}

/** In-memory library (tests). */
export function memoryLibrary(): PresetLibrary & { files: Map<number, PresetFile> } {
  const files = new Map<number, PresetFile>();
  let next = 1;
  return {
    files,
    list: () => [...files].map(([id, file]) => ({ id, file })).reverse(),
    get: (id) => files.get(id) ?? null,
    put(file, id) {
      const key = id != null && files.has(id) ? id : next++;
      files.set(key, file);
      return key;
    },
  };
}
