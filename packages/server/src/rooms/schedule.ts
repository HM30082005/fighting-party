/**
 * Pure helpers for pairing players. Kept separate so they are easy to test.
 */
import { shuffleInPlace } from './stubContent.ts';

/**
 * Survey loop: shuffle players into one cycle so A writes about B, B about C ... and
 * the last about A. Nobody is ever assigned themselves. Returns author -> target.
 */
export function surveyLoop(playerIds: string[], random: () => number): Map<string, string> {
  const order = shuffleInPlace([...playerIds], random);
  const result = new Map<string, string>();
  order.forEach((id, i) => result.set(id, order[(i + 1) % order.length]!));
  return result;
}

/**
 * Round-robin with the circle method, so everyone fights everyone exactly once and
 * fights are spread out (nobody fights twice in a row where it can be avoided).
 */
export function roundRobin(playerIds: string[]): [string, string][] {
  const ids: (string | null)[] = [...playerIds];
  if (ids.length % 2 === 1) ids.push(null); // bye
  const n = ids.length;
  const pairs: [string, string][] = [];
  for (let round = 0; round < n - 1; round++) {
    for (let i = 0; i < n / 2; i++) {
      const a = ids[i];
      const b = ids[n - 1 - i];
      if (a != null && b != null) pairs.push(round % 2 === 0 ? [a, b] : [b, a]);
    }
    // rotate all but the first
    ids.splice(1, 0, ids.pop()!);
  }
  return pairs;
}
