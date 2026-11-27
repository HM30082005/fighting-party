/**
 * Lag evening-out for fights between friends on very different connections.
 *
 * A fighter reacts to what they see, and what they see is late by about their one-way trip to
 * the host (the live view travels the same road as their presses). So a full "see it, press,
 * it lands" loop takes one round trip for each player. We make that loop equally long for both:
 * the closer phone's presses are held back until its loop is as long as the farther one's.
 *
 * Example: Ana's round trip is 20 ms, Ben's 180 ms. Ben's presses land when they arrive (90 ms
 * after he pressed, his view is 90 ms late: 180 ms loop). Ana's presses are held until 170 ms
 * after she pressed (her view is 10 ms late: 180 ms loop). Neither has an edge.
 *
 * The delay is capped: past that fights feel sluggish, so a really bad connection only slows
 * down its own player. The host picks the cap in Settings (0 = off); MAX_EQUALIZE_MS is the most.
 */
export const MAX_EQUALIZE_MS = 200;
/** How far a phone's own press timestamp may disagree with our estimate before we ignore it. */
const STAMP_TOLERANCE_MS = 120;

interface Stats {
  rtt: number;
  jitter: number;
  samples: number;
}

export class LagTracker {
  private stats = new Map<string, Stats>();

  /** Record one measured round trip (ms) to a player's phone. */
  addSample(playerId: string, rttMs: number): void {
    if (!Number.isFinite(rttMs) || rttMs < 0) return;
    const rtt = Math.min(rttMs, 2000);
    const s = this.stats.get(playerId);
    if (!s) {
      this.stats.set(playerId, { rtt, jitter: 0, samples: 1 });
      return;
    }
    // Smooth, but react faster to things getting worse than to them getting better.
    const k = rtt > s.rtt ? 0.35 : 0.15;
    s.jitter = s.jitter * 0.8 + Math.abs(rtt - s.rtt) * 0.2;
    s.rtt = s.rtt + (rtt - s.rtt) * k;
    s.samples++;
  }

  forget(playerId: string): void {
    this.stats.delete(playerId);
  }

  /** Smoothed round trip in ms, or null before the first measurement. */
  ping(playerId: string): number | null {
    const s = this.stats.get(playerId);
    return s ? Math.round(s.rtt) : null;
  }

  /** Estimated time for a press to travel from the phone to us (ms). Unknown counts as 0. */
  oneWay(playerId: string): number {
    const s = this.stats.get(playerId);
    return s ? s.rtt / 2 : 0;
  }

  /** One "see it, press it, it lands" loop for this player, with some slack for jitter. */
  private loop(playerId: string): number {
    const s = this.stats.get(playerId);
    return s ? s.rtt + s.jitter : 0;
  }

  /** How long after the finger moves this player's presses land (ms). */
  inputDelay(playerId: string, opponentId: string, capMs: number = MAX_EQUALIZE_MS): number {
    return Math.round(this.oneWay(playerId) + this.extraDelay(playerId, opponentId, capMs));
  }

  /** The part of inputDelay we add on purpose (ms): 0 for the farther player or with evening-out off. */
  extraDelay(playerId: string, opponentId: string, capMs: number = MAX_EQUALIZE_MS): number {
    const loop = Math.max(this.loop(playerId), this.loop(opponentId));
    const mine = Math.max(this.oneWay(playerId), loop - this.oneWay(playerId));
    const cap = Math.max(0, Math.min(MAX_EQUALIZE_MS, capMs));
    return Math.round(Math.max(0, Math.min(cap, mine) - this.oneWay(playerId)));
  }

  /**
   * When did this press really happen (server clock)? Uses the phone's timestamp when it is
   * believable, otherwise the arrival time minus the measured travel time.
   */
  pressTime(playerId: string, arrivalMs: number, stampMs?: number): number {
    const estimate = arrivalMs - this.oneWay(playerId);
    if (stampMs === undefined) return estimate;
    if (stampMs > arrivalMs + 20 || Math.abs(stampMs - estimate) > STAMP_TOLERANCE_MS) return estimate;
    return Math.min(stampMs, arrivalMs);
  }

  /** When (server clock) a press should land in the simulation. Never earlier than it arrived. */
  applyAt(playerId: string, opponentId: string, arrivalMs: number, stampMs?: number, capMs: number = MAX_EQUALIZE_MS): number {
    const pressed = this.pressTime(playerId, arrivalMs, stampMs);
    const cap = Math.max(0, Math.min(MAX_EQUALIZE_MS, capMs));
    return Math.max(arrivalMs, pressed + Math.min(cap, this.inputDelay(playerId, opponentId, cap)));
  }
}
