import type { Affinity } from "./affinity";
import { MinCostFlow } from "./mcmf";
import type { PanAccount } from "./types";

/**
 * Group sizes (number of applications per group). Default target is 4 (a square K×4 block when K=4);
 * leftovers use 3, 5 or 6 so every application belongs to a group of size 3..6 (or one small group if fewer exist).
 */
export function groupSizes(n: number): number[] {
  if (n <= 0) return [];
  if (n <= 6) return [n];
  const a = Math.floor(n / 4);
  const r = n % 4;
  const fours = (c: number) => Array<number>(c).fill(4);
  if (r === 0) return fours(a);
  if (r === 1) return [...fours(a - 1), 5];
  if (r === 2) return [...fours(a - 1), 6];
  return [...fours(a), 3];
}

/** Step 2a: group active applications into groups by friendship of their controllers. Returns indices into `apps`. */
export function formGroups(apps: PanAccount[], aff: Affinity): number[][] {
  const n = apps.length;
  const pa = (i: number, j: number) =>
    apps[i].controllerId === apps[j].controllerId ? 100 : 10 * aff(apps[i].controllerId, apps[j].controllerId);
  const unassigned = new Set<number>(Array.from({ length: n }, (_, i) => i));
  const groups: number[][] = [];
  for (const size of groupSizes(n)) {
    let seed = -1;
    let best = -1;
    for (const i of unassigned) {
      let deg = 0;
      for (const j of unassigned) if (j !== i) deg += pa(i, j);
      if (deg > best) {
        best = deg;
        seed = i;
      }
    }
    const group = [seed];
    unassigned.delete(seed);
    while (group.length < size) {
      let bj = -1;
      let bs = -1;
      for (const j of unassigned) {
        let s = 0;
        for (const i of group) s += pa(i, j);
        if (s > bs) {
          bs = s;
          bj = j;
        }
      }
      group.push(bj);
      unassigned.delete(bj);
    }
    groups.push(group);
  }
  return groups;
}

/**
 * Step 2b: decide how many splits each person puts into each group.
 * Constraints: a person gets at most one split per application (so ≤ group size per group); each group is filled exactly.
 * Preferences: own accounts first, then groups containing friends. Always feasible when each person's total ≤ #apps.
 */
export function assignPeopleToGroups(
  groups: PanAccount[][],
  alloc: Map<string, number>,
  aff: Affinity,
  K: number,
): Map<string, number>[] {
  const persons = [...alloc.entries()].filter(([, v]) => v > 0).map(([id]) => id).sort();
  const P = persons.length;
  const Q = groups.length;
  const S = 0;
  const T = 1 + P + Q;
  const flow = new MinCostFlow(T + 1);
  persons.forEach((p, i) => flow.addEdge(S, 1 + i, alloc.get(p)!, 0));
  const edges: { pi: number; qi: number; id: number }[] = [];
  groups.forEach((group, qi) => {
    flow.addEdge(1 + P + qi, T, K * group.length, 0);
    const controllers = [...new Set(group.map((a) => a.controllerId))];
    persons.forEach((p, pi) => {
      const self = group.filter((a) => a.controllerId === p && a.isSelf).length;
      const rel = group.filter((a) => a.controllerId === p && !a.isSelf).length;
      const rest = group.length - self - rel;
      let fs = 0;
      for (const q of controllers) if (q !== p) fs += aff(p, q);
      const node = 1 + pi;
      const groupNode = 1 + P + qi;
      if (self > 0) edges.push({ pi, qi, id: flow.addEdge(node, groupNode, self, -10000) });
      if (rel > 0) edges.push({ pi, qi, id: flow.addEdge(node, groupNode, rel, -1000) });
      if (rest > 0) edges.push({ pi, qi, id: flow.addEdge(node, groupNode, rest, 200 - 20 * Math.min(fs, 8)) });
    });
  });
  const need = persons.reduce((s, p) => s + alloc.get(p)!, 0);
  const { flow: got } = flow.run(S, T);
  if (got !== need) throw new Error(`Group assignment infeasible: routed ${got} of ${need} splits`);
  const out: Map<string, number>[] = groups.map(() => new Map());
  for (const e of edges) {
    const f = flow.flowOn(e.id);
    if (f > 0) out[e.qi].set(persons[e.pi], (out[e.qi].get(persons[e.pi]) ?? 0) + f);
  }
  return out;
}
