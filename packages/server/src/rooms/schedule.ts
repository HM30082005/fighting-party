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
 * Stage 10 survey: authors (the people) write about targets (people playing a new fighter; bots
 * and saved fighters are never asked about). Targets form a loop as before; authors who are not
 * targets themselves (saved fighters) are spread over the targets. With one target and nobody
 * else to write, nobody writes. Returns author -> target.
 */
export function surveyAssign(authors: string[], targets: string[], random: () => number): Map<string, string> {
  if (targets.length >= 2) {
    const result = surveyLoop(targets, random);
    const extra = shuffleInPlace(authors.filter((a) => !result.has(a)), random);
    // Spread extra authors over the targets, fewest writers first.
    const count = new Map(targets.map((t) => [t, 1]));
    for (const a of extra) {
      const t = shuffleInPlace([...targets], random).sort((x, y) => count.get(x)! - count.get(y)!)[0]!;
      result.set(a, t);
      count.set(t, count.get(t)! + 1);
    }
    return result;
  }
  const result = new Map<string, string>();
  if (targets.length === 1) for (const a of authors) if (a !== targets[0]) result.set(a, targets[0]!);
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
