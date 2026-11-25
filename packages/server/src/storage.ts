/**
 * SQLite on the host laptop. Uses Node's built-in node:sqlite, so there is no
 * native module to compile on Windows/macOS. Stage 10 fills in fighter presets;
 * stage 1 only records finished games.
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { GameSummary } from './rooms/Room.ts';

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
      CREATE TABLE IF NOT EXISTS presets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        data TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
  }

  recordGame(g: GameSummary): void {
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
