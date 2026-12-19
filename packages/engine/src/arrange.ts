import { MinCostFlow } from "./mcmf";
import { computeBalances, limitViolations, planTransfers } from "./settlement";
import type { PanAccount, PaymentLimits } from "./types";

export interface AppState {
  panId: string;
  controllerId: string;
  isSelf: boolean;
  members: string[];
}

/**
 * Step 3a: inside one group, decide which people sit in which application.
 * Feasible whenever every person's count ≤ #apps and the total equals K × #apps (Gale–Ryser).
 * Preference: a person's own accounts first (self strongest), solved as a min-cost max-flow.
 */
export function arrangeGroup(apps: PanAccount[], demand: Map<string, number>, K: number): string[][] {
  const persons = [...demand.entries()].filter(([, v]) => v > 0).map(([id]) => id).sort();
  const P = persons.length;
  const G = apps.length;
  const S = 0;
  const T = 1 + P + G;
  const flow = new MinCostFlow(T + 1);
  persons.forEach((p, i) => flow.addEdge(S, 1 + i, demand.get(p)!, 0));
  apps.forEach((_, j) => flow.addEdge(1 + P + j, T, K, 0));
  const edges: { pi: number; aj: number; id: number }[] = [];
  persons.forEach((p, pi) => {
    apps.forEach((a, aj) => {
      const cost = a.controllerId === p ? (a.isSelf ? -10000 : -1000) : 0;
      edges.push({ pi, aj, id: flow.addEdge(1 + pi, 1 + P + aj, 1, cost) });
    });
  });
  const need = persons.reduce((s, p) => s + demand.get(p)!, 0);
  const { flow: got } = flow.run(S, T);
  if (got !== need || need !== K * G) throw new Error(`Group arrangement infeasible: routed ${got} of ${need}`);
  const members: string[][] = apps.map(() => []);
  for (const e of edges) if (flow.flowOn(e.id) > 0) members[e.aj].push(persons[e.pi]);
  return members.map((m) => m.sort());
}

interface SearchCtx {
  slotAmounts: number[];
  limits: PaymentLimits;
}

/** Lower is better, compared lexicographically: [limit violations, −own-app placements, #payments, total moved]. */
function evaluate(all: AppState[], ctx: SearchCtx): number[] {
  const bal = computeBalances(all, ctx.slotAmounts);
  const transfers = planTransfers(bal);
  const viol = limitViolations(transfers, ctx.limits).length;
  const selfIn = all.filter((a) => a.isSelf && a.members.includes(a.controllerId)).length;
  let sumAbs = 0;
  for (const v of bal.values()) sumAbs += Math.abs(v);
  return [viol, -selfIn, transfers.length, sumAbs];
}

function better(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return false;
}

/**
 * Step 3b: local search. Swapping two people between two applications of the same group keeps every
 * person's total and every application's size unchanged, so it can only change who pays whom.
 * Accept a swap only if it strictly improves the score. Deterministic.
 */
export function improveByNetting(groups: AppState[][], ctx: SearchCtx): void {
  const all = groups.flat();
  let best = evaluate(all, ctx);
  let budget = 2000;
  const tryGroup = (group: AppState[]): boolean => {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const A = group[i];
        const B = group[j];
        for (const p of [...A.members].sort()) {
          if (B.members.includes(p)) continue;
          for (const q of [...B.members].sort()) {
            if (A.members.includes(q)) continue;
            const aOld = A.members;
            const bOld = B.members;
            A.members = aOld.map((x) => (x === p ? q : x));
            B.members = bOld.map((x) => (x === q ? p : x));
            const s = evaluate(all, ctx);
            if (better(s, best)) {
              best = s;
              return true;
            }
            A.members = aOld;
            B.members = bOld;
          }
        }
      }
    }
    return false;
  };
  for (const group of groups) {
    while (budget-- > 0 && tryGroup(group)) {
      /* keep improving this group */
    }
  }
}
