/**
 * NOT USED ANY MORE: stage 4 replaced this with src/fight/FightSim.ts. Kept only because files in
 * the project folder are never deleted by Claude; safe to delete.
 *
 * A playable stand-in for the real fight (stage 4), so phones can drive matches now.
 * No positions or hitboxes: every attack lands, block cuts damage by 80%, abilities
 * hit for 12 and then go on cooldown. Stage 4 replaces this with the 60 tick/s simulation
 * but keeps the same buttons and events.
 */
import { FIGHT_MAX_HP, type FightButton, type HitEvent } from '@fp/shared';

/** Damage and how often each move can be repeated (ms). */
export const STUB_MOVES = {
  punch: { damage: 5, repeatMs: 300 },
  kick: { damage: 8, repeatMs: 500 },
  backKick: { damage: 8, repeatMs: 500 },
  ability: { damage: 12, repeatMs: 0 },
} as const;

export const BLOCK_FACTOR = 0.2;

interface Side {
  id: string;
  hp: number;
  held: Set<FightButton>;
  lastMove: Map<string, number>;
  readyAt: number[];
}

export interface StubHit {
  attackerId: string;
  victimId: string;
  hit: HitEvent;
  /** Ability slot the attacker used (0-2), if any. */
  abilitySlot: number | null;
}

export class StubFight {
  readonly a: Side;
  readonly b: Side;

  constructor(
    aId: string,
    bId: string,
    /** Cooldown in seconds for each ability slot of each fighter. */
    private readonly cooldowns: (id: string) => number[],
  ) {
    const side = (id: string): Side => ({ id, hp: FIGHT_MAX_HP, held: new Set(), lastMove: new Map(), readyAt: [0, 0, 0] });
    this.a = side(aId);
    this.b = side(bId);
  }

  side(id: string): Side | null {
    return this.a.id === id ? this.a : this.b.id === id ? this.b : null;
  }

  other(id: string): Side {
    return this.a.id === id ? this.b : this.a;
  }

  get over(): boolean {
    return this.a.hp <= 0 || this.b.hp <= 0;
  }

  /** Apply one press/release. Returns a hit if the press landed an attack. */
  input(id: string, button: FightButton, down: boolean, now = Date.now()): StubHit | null {
    const me = this.side(id);
    if (!me || this.over) return null;
    if (!down) {
      me.held.delete(button);
      return null;
    }
    me.held.add(button);

    // Fighter a starts on the left facing right, b on the right facing left.
    const back: FightButton = me === this.a ? 'left' : 'right';
    let move: keyof typeof STUB_MOVES | null = null;
    let slot: number | null = null;
    if (button === 'punch') move = 'punch';
    else if (button === 'kick') move = me.held.has(back) ? 'backKick' : 'kick';
    else if (button === 'ab0' || button === 'ab1' || button === 'ab2') {
      slot = Number(button[2]);
      if (me.readyAt[slot]! > now) return null; // still cooling down
      me.readyAt[slot] = now + (this.cooldowns(id)[slot] ?? 10) * 1000;
      move = 'ability';
    }
    if (!move) return null;

    const spec = STUB_MOVES[move];
    if (spec.repeatMs && now - (me.lastMove.get(move) ?? 0) < spec.repeatMs) return null;
    me.lastMove.set(move, now);

    const foe = this.other(id);
    const blocked = foe.held.has('block');
    const damage = Math.max(1, Math.round(spec.damage * (blocked ? BLOCK_FACTOR : 1)));
    foe.hp = Math.max(0, foe.hp - damage);
    return {
      attackerId: id,
      victimId: foe.id,
      abilitySlot: slot,
      hit: { move: move === 'backKick' ? 'back kick' : move, damage, blocked, hp: foe.hp },
    };
  }

  releaseAll(id: string): void {
    this.side(id)?.held.clear();
  }
}
