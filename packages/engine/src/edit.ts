import { splitSlots } from "./money";
import { computeBalances, DEFAULT_LIMITS, limitViolations, planTransfers } from "./settlement";
import type { EngineInput, GroupResult, MatchingResult } from "./types";

/**
 * Admin editing of an existing arrangement. Everything derived (group members, contributions, payments,
 * allocation counts) is recomputed from the lots, so edits can never leave the numbers out of sync.
 */

export interface SlotRef {
  /** The lot (PAN account) the person currently sits in. */
  panId: string;
  personId: string;
}

export type EditResult = { ok: true; result: MatchingResult } | { ok: false; error: string };

/** Rebuild every derived field from the lots. Pure; also used after price or name changes. */
export function recompute(input: EngineInput, prev: MatchingResult): MatchingResult {
  const K = input.splitsPerApp;
  const slotAmounts = splitSlots(input.lotPaise ?? K, K);
  const limits = { ...DEFAULT_LIMITS, ...input.limits };

  const groups: GroupResult[] = prev.groups.map((g) => {
    const apps = g.apps.map((a) => ({ ...a, slots: [...a.slots].sort(), slotAmountsPaise: slotAmounts }));
    const counts = new Map<string, number>();
    for (const a of apps) for (const m of a.slots) counts.set(m, (counts.get(m) ?? 0) + 1);
    const members = [...counts.entries()]
      .sort(([x], [y]) => x.localeCompare(y))
      .map(([personId, splits]) => ({ personId, splits }));
    const leaderId = counts.has(g.leaderId)
      ? g.leaderId
      : ([...members].sort((x, y) => y.splits - x.splits || x.personId.localeCompare(y.personId))[0]?.personId ?? g.leaderId);
    return { ...g, apps, members, leaderId };
  });

  const allLots = groups.flatMap((g) => g.apps.map((a) => ({ controllerId: a.controllerId, members: a.slots })));
  const balances = computeBalances(allLots, slotAmounts);
  const transfers = planTransfers(balances);

  const contrib = new Map<string, { splits: number; amountPaise: number }>();
  const counts = new Map<string, number>();
  for (const g of groups) {
    for (const a of g.apps) {
      a.slots.forEach((m, idx) => {
        const c = contrib.get(m) ?? { splits: 0, amountPaise: 0 };
        c.splits += 1;
        c.amountPaise += slotAmounts[idx];
        contrib.set(m, c);
        counts.set(m, (counts.get(m) ?? 0) + 1);
      });
    }
  }
  const allocation = prev.allocation.map((r) => {
    const allocated = counts.get(r.personId) ?? 0;
    return { ...r, allocated, waitlisted: r.requested - allocated };
  });
  const maxMembers = Math.max(0, ...groups.map((g) => g.members.length));
  const limit = prev.groupPeopleLimit.limit;
  return {
    ...prev,
    groups,
    allocation,
    totals: { ...prev.totals, allocatedSplits: [...counts.values()].reduce((a, b) => a + b, 0) },
    // The cap itself never ratchets up from edits, so one allowed exception does not loosen it for other groups.
    groupPeopleLimit: { limit, relaxed: prev.groupPeopleLimit.relaxed || maxMembers > limit },
    contributions: [...contrib.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([personId, c]) => ({ personId, ...c })),
    settlement: {
      balancesPaise: [...balances.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([personId, netPaise]) => ({ personId, netPaise })),
      transfers,
      limitViolations: limitViolations(transfers, limits),
    },
  };
}

function findLot(result: MatchingResult, panId: string) {
  for (const g of result.groups) {
    const lot = g.apps.find((a) => a.panId === panId);
    if (lot) return { group: g, lot };
  }
  return undefined;
}

/**
 * Swap two people between two different lots (same group or different groups).
 * Each person keeps their total number of splits. A person can never be in the same lot twice.
 */
export function swapSlots(
  input: EngineInput,
  prev: MatchingResult,
  a: SlotRef,
  b: SlotRef,
  opts: { allowOverLimit?: boolean } = {},
): EditResult {
  const A = findLot(prev, a.panId);
  const B = findLot(prev, b.panId);
  if (!A || !B) return { ok: false, error: "Lot not found" };
  if (a.panId === b.panId) return { ok: false, error: "Pick two different lots" };
  if (!A.lot.slots.includes(a.personId) || !B.lot.slots.includes(b.personId)) {
    return { ok: false, error: "That person is not in that lot (the page may be out of date)" };
  }
  if (A.lot.slots.filter((s) => s === a.personId).length > 1 || B.lot.slots.filter((s) => s === b.personId).length > 1) {
    return { ok: false, error: "That person holds more than one slot in this lot; swapping is not supported for repeated slots" };
  }
  if (a.personId === b.personId) return { ok: false, error: "Both slots belong to the same person; nothing to swap" };
  if (B.lot.slots.includes(a.personId)) return { ok: false, error: "The first person is already in the second lot" };
  if (A.lot.slots.includes(b.personId)) return { ok: false, error: "The second person is already in the first lot" };

  const next: MatchingResult = {
    ...prev,
    edited: true,
    groups: prev.groups.map((g) => ({
      ...g,
      apps: g.apps.map((lot) => {
        if (lot.panId === a.panId) return { ...lot, slots: lot.slots.map((s) => (s === a.personId ? b.personId : s)) };
        if (lot.panId === b.panId) return { ...lot, slots: lot.slots.map((s) => (s === b.personId ? a.personId : s)) };
        return lot;
      }),
    })),
  };
  const result = recompute(input, next);
  if (!opts.allowOverLimit) {
    // A swap changes who is in each group: the incoming person may be new to it, and the outgoing person may
    // have had their only slot there. Block only groups that grow AND end above the people cap.
    const limit = prev.groupPeopleLimit.limit;
    for (const g of result.groups) {
      const before = prev.groups.find((x) => x.id === g.id)?.members.length ?? 0;
      if (g.members.length > limit && g.members.length > before) {
        return {
          ok: false,
          error: `${g.id} would have ${g.members.length} people (limit ${limit}). Tick "allow more people than the limit" to do it anyway.`,
        };
      }
    }
  }
  return { ok: true, result };
}

export function setLeader(input: EngineInput, prev: MatchingResult, groupId: string, personId: string): EditResult {
  const g = prev.groups.find((x) => x.id === groupId);
  if (!g) return { ok: false, error: "Group not found" };
  if (!g.members.some((m) => m.personId === personId)) return { ok: false, error: "The leader must be a member of the group" };
  const next: MatchingResult = {
    ...prev,
    edited: true,
    groups: prev.groups.map((x) => (x.id === groupId ? { ...x, leaderId: personId } : x)),
  };
  return { ok: true, result: recompute(input, next) };
}

/**
 * Main investors = people in the group whose OWN PAN account's lot is in the group.
 * Intermediate investors = everyone else investing in the group (no own-PAN lot in it, even if a relation's
 * PAN lot is there, or they have no PAN at all). PAN holders with no splits are not investors.
 */
export function classifyMembers(
  group: GroupResult,
  pans: { id: string; controllerId: string; isSelf: boolean }[],
): { main: string[]; intermediate: string[] } {
  const self = new Map(pans.map((p) => [p.id, p]));
  const holdersOwn = new Set(
    group.apps.filter((a) => self.get(a.panId)?.isSelf).map((a) => a.controllerId),
  );
  const main: string[] = [];
  const intermediate: string[] = [];
  for (const m of group.members) (holdersOwn.has(m.personId) ? main : intermediate).push(m.personId);
  return { main, intermediate };
}

/** IPO-CB-SU13015: IPO, company code, leader's first two letters, #main, #intermediate, 3-digit group number. */
export function groupCode(o: { abbr: string; leaderName: string; main: number; intermediate: number; number: number }): string {
  const leader = o.leaderName.replace(/[^A-Za-z]/g, "").slice(0, 2).toUpperCase().padEnd(2, "X");
  return `IPO-${o.abbr.toUpperCase()}-${leader}${o.main}${o.intermediate}${String(o.number).padStart(3, "0")}`;
}
