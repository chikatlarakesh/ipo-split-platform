import type { Person } from "./types";

export type Affinity = (a: string, b: string) => number;

/**
 * Friendship affinity between two people: 0 (none), 1 (one lists the other), 2 (mutual).
 * Friend lists are directed, exactly as members gave them.
 */
export function makeAffinity(people: Person[]): Affinity {
  const sets = new Map(people.map((p) => [p.id, new Set(p.friends)]));
  return (a, b) => {
    if (a === b) return 0;
    return (sets.get(a)?.has(b) ? 1 : 0) + (sets.get(b)?.has(a) ? 1 : 0);
  };
}
