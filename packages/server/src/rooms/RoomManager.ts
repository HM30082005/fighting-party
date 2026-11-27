import { randomInt } from 'node:crypto';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '@fp/shared';
import type { FightFrame } from '@fp/shared';
import { Room, type FightHit, type RoomCheckpoint, type RoomOptions } from './Room.ts';

export interface RoomManagerOptions extends Omit<RoomOptions, 'onChange' | 'onHit' | 'onFrame'> {
  onChange: (room: Room) => void;
  onHit?: (room: Room, hit: FightHit) => void;
  onFrame?: (room: Room, frame: FightFrame) => void;
  /** A room with nobody connected is deleted after this long. */
  roomIdleMs: number;
  onDelete?: (code: string) => void;
}

export function randomRoomCode(): string {
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
  return code;
}

export class RoomManager {
  private readonly rooms = new Map<string, Room>();

  constructor(private readonly opts: RoomManagerOptions) {}

  create(): Room {
    let code = randomRoomCode();
    for (let tries = 0; this.rooms.has(code); tries++) {
      if (tries > 1000) throw new Error('Could not find a free room code');
      code = randomRoomCode();
    }
    const room = this.build(code);
    this.rooms.set(code, room);
    return room;
  }

  restore(checkpoint: RoomCheckpoint): void {
    const room = this.build(checkpoint.code, checkpoint.hostToken);
    room.restore(checkpoint);
    this.rooms.set(room.code, room);
  }

  private build(code: string, hostToken?: string): Room {
    const room: Room = new Room(code, {
      timings: this.opts.timings,
      random: this.opts.random,
      onGameEnd: this.opts.onGameEnd,
      onChange: (r) => this.opts.onChange(r),
      onHit: (hit) => this.opts.onHit?.(room, hit),
      onFrame: (frame) => this.opts.onFrame?.(room, frame),
      makeFighter: this.opts.makeFighter,
      survey: this.opts.survey,
      dealKit: this.opts.dealKit,
      abilities: this.opts.abilities,
      presets: this.opts.presets,
      botFighter: this.opts.botFighter,
      log: this.opts.log,
    }, hostToken);
    return room;
  }

  get(code: string): Room | undefined {
    return this.rooms.get(code.trim().toUpperCase());
  }

  delete(code: string): void {
    this.opts.onDelete?.(code);
    this.rooms.get(code)?.close();
    this.rooms.delete(code);
  }

  all(): Room[] {
    return [...this.rooms.values()];
  }

  /** Housekeeping: drop lobby players who left, and rooms nobody is using. Returns deleted codes. */
  sweep(now = Date.now()): string[] {
    const deleted: string[] = [];
    for (const room of this.rooms.values()) {
      room.pruneDisconnected(now);
      if (!room.hasAnyoneConnected() && now - room.lastActivity > this.opts.roomIdleMs) {
        this.delete(room.code);
        deleted.push(room.code);
      }
    }
    return deleted;
  }
}
