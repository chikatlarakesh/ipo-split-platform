import type { PanAccount, Person } from "../src/types";

export const person = (id: string, friends: string[] = []): Person => ({ id, name: id, friends });

export const selfPan = (personId: string): PanAccount => ({
  id: `PAN-${personId}`,
  label: personId,
  controllerId: personId,
  isSelf: true,
  available: true,
});

export const relPan = (personId: string, n: number): PanAccount => ({
  id: `PAN-${personId}-rel${n}`,
  label: `${personId}'s relation ${n}`,
  controllerId: personId,
  isSelf: false,
  available: true,
});

/** Small seeded RNG so "random" tests are reproducible. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
