/**
 * SQLite on the host laptop. Uses Node's built-in node:sqlite, so there is no
 * native module to compile on Windows/macOS. Records finished games, the saved fighter
 * library (stage 10) and how every drafted ability did.
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AbilityStat, PresetFile } from '@fp/shared';
import type { GameSummary, RoomCheckpoint } from './rooms/Room.ts';

export interface PresetRow {
  id: number;
  name: string;
  data: unknown;
  createdAt: number;
}

export class Storage {
  private db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS games (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room_code TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        ended_at INTEGER NOT NULL,
        players TEXT NOT NULL,
        standings TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS games_room_start ON games (room_code, started_at);
      CREATE TABLE IF NOT EXISTS room_checkpoints (
        room_code TEXT PRIMARY KEY,
        data TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS presets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        data TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ability_stats (
        name TEXT PRIMARY KEY,
        games INTEGER NOT NULL DEFAULT 0,
        uses INTEGER NOT NULL DEFAULT 0,
        fights INTEGER NOT NULL DEFAULT 0,
        wins INTEGER NOT NULL DEFAULT 0
      );
    `);
  }

  saveRoom(checkpoint: RoomCheckpoint): void {
    this.db.prepare(`INSERT INTO room_checkpoints (room_code, data) VALUES (?, ?)
      ON CONFLICT(room_code) DO UPDATE SET data = excluded.data`).run(checkpoint.code, JSON.stringify(checkpoint));
  }

  deleteRoom(code: string): void {
    this.db.prepare('DELETE FROM room_checkpoints WHERE room_code = ?').run(code);
  }

  loadRooms(onError: (code: string) => void): RoomCheckpoint[] {
    return this.db.prepare('SELECT room_code, data FROM room_checkpoints').all().flatMap((row) => {
      try {
        const checkpoint = JSON.parse(String(row.data)) as RoomCheckpoint;
        if (checkpoint.version !== 1 || checkpoint.code !== row.room_code || !checkpoint.hostToken) throw new Error();
        return [checkpoint];
      } catch {
        onError(String(row.room_code));
        return [];
      }
    });
  }

  /** Commit results and ability totals once even if recovery re-enters the results phase. */
  recordCompletedGame(game: GameSummary): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const recorded = this.db.prepare('SELECT 1 FROM games WHERE room_code = ? AND started_at = ? LIMIT 1')
        .get(game.roomCode, game.startedAt);
      if (!recorded) {
        this.recordGame(game);
        if (game.abilities?.length) this.recordAbilityStats(game.abilities);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private recordGame(g: GameSummary): void {
    this.db
      .prepare('INSERT INTO games (room_code, started_at, ended_at, players, standings) VALUES (?, ?, ?, ?, ?)')
      .run(g.roomCode, g.startedAt, g.endedAt, JSON.stringify(g.players), JSON.stringify(g.standings));
  }

  recentGames(limit = 20): GameSummary[] {
    const rows = this.db
      .prepare('SELECT * FROM games ORDER BY id DESC LIMIT ?')
      .all(limit) as Record<string, string | number>[];
    return rows.map((r) => ({
      roomCode: String(r.room_code),
      startedAt: Number(r.started_at),
      endedAt: Number(r.ended_at),
      players: JSON.parse(String(r.players)),
      standings: JSON.parse(String(r.standings)),
    }));
  }

  savePreset(name: string, data: unknown): number {
    const res = this.db
      .prepare('INSERT INTO presets (name, data, created_at) VALUES (?, ?, ?)')
      .run(name, JSON.stringify(data), Date.now());
    return Number(res.lastInsertRowid);
  }

  /** Saves a fighter: a new library entry, or an update of `id` when it still exists. */
  putPreset(file: PresetFile, id?: number | null): number {
    if (id != null) {
      const res = this.db.prepare('UPDATE presets SET name = ?, data = ? WHERE id = ?').run(file.name, JSON.stringify(file), id);
      if (Number(res.changes) > 0) return id;
    }
    return this.savePreset(file.name, file);
  }

  getPreset(id: number): PresetRow | null {
    const r = this.db.prepare('SELECT * FROM presets WHERE id = ?').get(id) as Record<string, string | number> | undefined;
    return r ? { id: Number(r.id), name: String(r.name), data: JSON.parse(String(r.data)), createdAt: Number(r.created_at) } : null;
  }

  deletePreset(id: number): boolean {
    return Number(this.db.prepare('DELETE FROM presets WHERE id = ?').run(id).changes) > 0;
  }

  /** Adds one game's ability results to the all-time table. */
  private recordAbilityStats(stats: AbilityStat[]): void {
    const up = this.db.prepare(`INSERT INTO ability_stats (name, games, uses, fights, wins) VALUES (?, 1, ?, ?, ?)
      ON CONFLICT(name) DO UPDATE SET games = games + 1, uses = uses + excluded.uses, fights = fights + excluded.fights, wins = wins + excluded.wins`);
    for (const s of stats) up.run(s.name, s.uses, s.fights, s.wins);
  }

  /** All-time ability results, most used first. */
  abilityStats(limit = 50): { name: string; games: number; uses: number; fights: number; wins: number }[] {
    return (this.db.prepare('SELECT * FROM ability_stats ORDER BY fights DESC, uses DESC LIMIT ?').all(limit) as Record<string, string | number>[]).map((r) => ({
      name: String(r.name),
      games: Number(r.games),
      uses: Number(r.uses),
      fights: Number(r.fights),
      wins: Number(r.wins),
    }));
  }

  listPresets(): PresetRow[] {
    const rows = this.db.prepare('SELECT * FROM presets ORDER BY id DESC').all() as Record<string, string | number>[];
    return rows.map((r) => ({
      id: Number(r.id),
      name: String(r.name),
      data: JSON.parse(String(r.data)),
      createdAt: Number(r.created_at),
    }));
  }

  close(): void {
    this.db.close();
  }
}
