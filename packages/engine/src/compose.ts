import type { Affinity } from "./affinity";
import { MinCostFlow } from "./mcmf";
import type { PanAccount } from "./types";

/**
 * Group-first formation with a cap on people per group.
 *
 * Step 1 (composeGroups): split every person's allocated splits into "chunks" and pack the chunks into groups.
 *   - group of g applications has K*g slots; a person's chunk in a group is at most g (one split per application);
 *   - a group holds at most `cap` distinct people (so groups stay small and easy to manage);
 *   - when the cap forces it, MORE groups are not needed (the number of applications is fixed), but people are
 *     placed in the groups that keep each one small.
 * Step 2 (assignAppsToGroups): put each active application into the group where its controller already sits.
 */

export interface Composition {
  /** One map per group: personId -> chunk size in that group. Same order as the `sizes` argument. */
  groups: Map<string, number>[];
  /** The people cap that was actually achieved (may exceed the requested cap if the data forced it). */
  cap: number;
}

const NODE_BUDGET = 25_000; // per attempt; hard inputs fall back to a relaxed people limit or friendship grouping

export function composeGroups(
  alloc: Map<string, number>,
  sizes: number[],
  K: number,
  cap: number,
  aff: Affinity,
): Composition | null {
  const persons = [...alloc.entries()].filter(([, v]) => v > 0).map(([id]) => id).sort();
  if (persons.length === 0 || sizes.length === 0) return null;
  for (let c = cap; c <= cap + 3; c++) {
    const bins = tryCompose(persons, alloc, sizes, K, c, aff);
    if (bins) {
      improveComposition(bins, aff);
      return { groups: bins, cap: c };
    }
  }
  return null;
}

function tryCompose(
  persons: string[],
  alloc: Map<string, number>,
  sizes: number[],
  K: number,
  cap: number,
  aff: Affinity,
): Map<string, number>[] | null {
  const rem = new Map(persons.map((p) => [p, alloc.get(p)!] as const));
  const bins: Map<string, number>[] = [];
  let nodes = 0;

  const restOk = (b: number): boolean => {
    const left = sizes.slice(b);
    if (left.length === 0) {
      for (const v of rem.values()) if (v > 0) return false;
      return true;
    }
    const appsLeft = left.reduce((a, x) => a + x, 0);
    const gmax = Math.max(...left);
    let need = 0;
    for (const r of rem.values()) {
      if (r <= 0) continue;
      if (r > appsLeft) return false;
      need += Math.ceil(r / gmax);
    }
    return need <= cap * left.length;
  };

  const place = (b: number): boolean => {
    if (b === sizes.length) return true;
    const g = sizes[b];
    const seedList = persons.filter((p) => rem.get(p)! > 0).sort((x, y) => rem.get(y)! - rem.get(x)! || x.localeCompare(y));
    const seed = seedList[0];
    if (seed === undefined) return false;
    const order = [seed, ...persons
      .filter((p) => p !== seed && rem.get(p)! > 0)
      .sort((x, y) => aff(y, seed) - aff(x, seed) || rem.get(y)! - rem.get(x)! || x.localeCompare(y))];
    const r0 = rem.get(seed)!;
    for (let c = Math.min(g, r0); c >= 1; c--) {
      const bin = new Map<string, number>([[seed, c]]);
      rem.set(seed, r0 - c);
      if (choose(b, g, K * g - c, bin, order, 1)) return true;
      rem.set(seed, r0);
      if (nodes > NODE_BUDGET) return false;
    }
    return false;
  };

  const choose = (b: number, g: number, left: number, bin: Map<string, number>, order: string[], start: number): boolean => {
    if (left === 0) {
      bins.push(new Map(bin));
      if (restOk(b + 1) && place(b + 1)) return true;
      bins.pop();
      return false;
    }
    if (bin.size >= cap) return false;
    if (++nodes > NODE_BUDGET) return false;
    // Can the people still available fill what is left?
    const room = cap - bin.size;
    const caps: number[] = [];
    for (let i = start; i < order.length; i++) {
      const r = rem.get(order[i])!;
      if (r > 0) caps.push(Math.min(g, r));
    }
    caps.sort((x, y) => y - x);
    let maxFill = 0;
    for (let i = 0; i < Math.min(room, caps.length); i++) maxFill += caps[i];
    if (maxFill < left) return false;

    for (let i = start; i < order.length; i++) {
      const p = order[i];
      const r = rem.get(p)!;
      if (r <= 0) continue;
      const maxC = Math.min(g, r, left);
      const minC = bin.size === cap - 1 ? left : 1; // the last allowed person must close the group
      if (minC > maxC) continue;
      for (let c = maxC; c >= minC; c--) {
        bin.set(p, c);
        rem.set(p, r - c);
        if (choose(b, g, left - c, bin, order, i + 1)) return true;
        bin.delete(p);
        rem.set(p, r);
        if (nodes > NODE_BUDGET) return false;
      }
    }
    return false;
  };

  return place(0) ? bins : null;
}

/** Swap equal-sized chunks between two groups when it puts more friends together. Totals never change. */
function improveComposition(bins: Map<string, number>[], aff: Affinity): void {
  const pairScore = (p: string, members: Iterable<string>, skip: string): number => {
    let s = 0;
    for (const m of members) if (m !== p && m !== skip) s += aff(p, m);
    return s;
  };
  for (let pass = 0; pass < 200; pass++) {
    let improved = false;
    for (let a = 0; a < bins.length && !improved; a++) {
      for (let b = a + 1; b < bins.length && !improved; b++) {
        const A = bins[a];
        const B = bins[b];
        for (const [p, cp] of [...A].sort(([x], [y]) => x.localeCompare(y))) {
          if (B.has(p)) continue;
          for (const [q, cq] of [...B].sort(([x], [y]) => x.localeCompare(y))) {
            if (A.has(q) || cp !== cq) continue;
            const gain =
              pairScore(q, A.keys(), p) - pairScore(p, A.keys(), p) +
              pairScore(p, B.keys(), q) - pairScore(q, B.keys(), q);
            if (gain > 0) {
              A.delete(p);
              B.delete(q);
              A.set(q, cq);
              B.set(p, cp);
              improved = true;
              break;
            }
          }
          if (improved) break;
        }
      }
    }
    if (!improved) return;
  }
}

/**
 * Put each active application into a group, preferring the group where its controller already is
 * (own account strongest, then relation accounts, then friends of the controller).
 * Each group g gets exactly sizes[g] applications.
 */
export function assignAppsToGroups(
  apps: PanAccount[],
  groups: Map<string, number>[],
  sizes: number[],
  aff: Affinity,
): number[][] {
  const A = apps.length;
  const Q = groups.length;
  const S = 0;
  const T = 1 + A + Q;
  const flow = new MinCostFlow(T + 1);
  const edges: { ai: number; gi: number; id: number }[] = [];
  apps.forEach((app, ai) => {
    flow.addEdge(S, 1 + ai, 1, 0);
    groups.forEach((grp, gi) => {
      const chunk = grp.get(app.controllerId) ?? 0;
      let cost: number;
      if (chunk > 0) cost = (app.isSelf ? -10000 : -1000) - 10 * chunk;
      else {
        let fs = 0;
        for (const m of grp.keys()) fs += aff(app.controllerId, m);
        cost = 200 - 20 * Math.min(fs, 8);
      }
      edges.push({ ai, gi, id: flow.addEdge(1 + ai, 1 + A + gi, 1, cost) });
    });
  });
  groups.forEach((_, gi) => flow.addEdge(1 + A + gi, T, sizes[gi], 0));
  const { flow: got } = flow.run(S, T);
  if (got !== A) throw new Error(`Application placement infeasible: placed ${got} of ${A}`);
  const out: number[][] = groups.map(() => []);
  for (const e of edges) if (flow.flowOn(e.id) > 0) out[e.gi].push(e.ai);
  return out.map((l) => l.sort((x, y) => x - y));
}

/**
 * One leader per group, spread over different people (each person leads at most `L` groups, with L as
 * small as possible). A leader is chosen for being well connected to the group (friends), holding one
 * of its applications, and having splits in it.
 */
export function chooseLeaders(
  groups: { counts: Map<string, number>; holders: Set<string> }[],
  aff: Affinity,
): string[] {
  const people = [...new Set(groups.flatMap((g) => [...g.counts.keys()]))].sort();
  const Q = groups.length;
  for (let L = 1; L <= Q; L++) {
    const S = 0;
    const T = 1 + Q + people.length;
    const flow = new MinCostFlow(T + 1);
    const edges: { gi: number; pi: number; id: number }[] = [];
    groups.forEach((g, gi) => {
      flow.addEdge(S, 1 + gi, 1, 0);
      const members = [...g.counts.keys()];
      for (const p of members) {
        let s = 0;
        for (const m of members) if (m !== p) s += aff(p, m) * 10;
        s += g.counts.get(p)! + (g.holders.has(p) ? 5 : 0);
        edges.push({ gi, pi: people.indexOf(p), id: flow.addEdge(1 + gi, 1 + Q + people.indexOf(p), 1, -s) });
      }
    });
    people.forEach((_, pi) => flow.addEdge(1 + Q + pi, T, L, 0));
    const { flow: got } = flow.run(S, T);
    if (got === Q) {
      const leaders = new Array<string>(Q).fill("");
      for (const e of edges) if (flow.flowOn(e.id) > 0) leaders[e.gi] = people[e.pi];
      return leaders;
    }
  }
  throw new Error("Could not assign group leaders");
}
