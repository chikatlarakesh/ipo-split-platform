import { allocate, type AllocationResult } from "./allocation";
import { makeAffinity } from "./affinity";
import { arrangeGroup, improveByNetting, type AppState } from "./arrange";
import { splitSlots } from "./money";
import { assignAppsToGroups, chooseLeaders, composeGroups } from "./compose";
import { assignPeopleToGroups, formGroups, groupSizes } from "./groups";
import { computeBalances, DEFAULT_LIMITS, limitViolations, planTransfers } from "./settlement";
import type { EngineInput, MatchingResult, PaymentLimits, GroupResult, PanAccount } from "./types";

export function validateInput(input: EngineInput): void {
  const K = input.splitsPerApp;
  if (!Number.isInteger(K) || K < 1) throw new Error("splitsPerApp must be a positive integer");
  const ids = new Set<string>();
  for (const p of input.people) {
    if (ids.has(p.id)) throw new Error(`Duplicate person id ${p.id}`);
    ids.add(p.id);
  }
  const panIds = new Set<string>();
  for (const p of input.pans) {
    if (panIds.has(p.id)) throw new Error(`Duplicate PAN account id ${p.id}`);
    panIds.add(p.id);
    if (!ids.has(p.controllerId)) throw new Error(`PAN account ${p.id} has unknown controller ${p.controllerId}`);
  }
  const seen = new Set<string>();
  for (const r of input.requests) {
    if (!ids.has(r.personId)) throw new Error(`Request from unknown person ${r.personId}`);
    if (seen.has(r.personId)) throw new Error(`Duplicate request for ${r.personId}`);
    seen.add(r.personId);
    if (!Number.isInteger(r.splits) || r.splits < 0) throw new Error(`Invalid split count for ${r.personId}`);
  }
  if (input.lotPaise !== undefined && (!Number.isInteger(input.lotPaise) || input.lotPaise < 0)) {
    throw new Error("lotPaise must be a non-negative integer");
  }
}

/** Pure, deterministic, side-effect free. Produces a DRAFT matching; nothing is locked here. */
export function runMatching(input: EngineInput): MatchingResult {
  validateInput(input);
  const K = input.splitsPerApp;
  const aff = makeAffinity(input.people);
  const slotAmounts = splitSlots(input.lotPaise ?? K, K);
  const limits: PaymentLimits = { ...DEFAULT_LIMITS, ...input.limits };

  // With fewer investors than splits-per-lot no lot can hold all-different people. Instead of waitlisting
  // everything, fall back to letting a person hold several slots in one lot (flagged on the result).
  const investorCount = input.requests.filter((r) => r.splits > 0).length;
  const requestedTotal = input.requests.reduce((s, r) => s + r.splits, 0);
  const repeat = investorCount < K && requestedTotal >= K;
  const al = allocate(input, { allowRepeat: repeat });
  const allocMap = new Map(al.rows.map((r) => [r.personId, r.allocated]));
  const panById = new Map(input.pans.map((p) => [p.id, p]));
  const activePans = al.activePanIds.map((id) => panById.get(id)!);

  const limit = input.maxPeoplePerGroup ?? K + 1;
  let relaxed = false;
  const extraNotes: string[] = [];
  let groupStates: AppState[][] = [];
  if (repeat && activePans.length > 0) {
    groupStates = dealRepeated(activePans, allocMap, groupSizes(activePans.length));
    extraNotes.push(
      `Only ${investorCount} investor(s) requested splits, fewer than the ${K} needed for all-different people in a lot, so some people hold more than one split in the same lot.`,
    );
  } else if (activePans.length > 0) {
    const sizes = groupSizes(activePans.length);
    const comp = composeGroups(allocMap, sizes, K, limit, aff);
    let groupPans: typeof activePans[];
    let perGroup: Map<string, number>[];
    if (comp) {
      relaxed = comp.cap > limit;
      if (relaxed) extraNotes.push(`Could not keep every group to ${limit} people; the smallest possible limit was ${comp.cap}.`);
      const idx = assignAppsToGroups(activePans, comp.groups, sizes, aff);
      groupPans = idx.map((ix) => ix.map((i) => activePans[i]));
      perGroup = comp.groups;
    } else {
      relaxed = true;
      extraNotes.push(`Could not keep groups to ${limit} people with this data; groups were formed by friendship instead and may be larger.`);
      const groupIdx = formGroups(activePans, aff);
      groupPans = groupIdx.map((ix) => ix.map((i) => activePans[i]));
      perGroup = assignPeopleToGroups(groupPans, allocMap, aff, K);
    }
    groupStates = groupPans.map((apps, pi) => {
      const sets = arrangeGroup(apps, perGroup[pi], K);
      return apps.map((a, j) => ({
        panId: a.id,
        controllerId: a.controllerId,
        isSelf: a.isSelf,
        members: sets[j],
      }));
    });
    improveByNetting(groupStates, { slotAmounts, limits });
  }

  const countsPerGroup = groupStates.map((apps) => {
    const counts = new Map<string, number>();
    for (const a of apps) for (const m of a.members) counts.set(m, (counts.get(m) ?? 0) + 1);
    return counts;
  });
  // Leaders are spread over different people so one person does not run every group chat.
  const leaders =
    groupStates.length > 0
      ? chooseLeaders(
          groupStates.map((apps, i) => ({ counts: countsPerGroup[i], holders: new Set(apps.map((a) => a.controllerId)) })),
          aff,
        )
      : [];
  const maxMembers = Math.max(0, ...countsPerGroup.map((c) => c.size));

  const groups: GroupResult[] = groupStates.map((apps, i) => {
    const counts = countsPerGroup[i];
    const memberIds = [...counts.keys()].sort();
    const leaderId = leaders[i];
    return {
      id: `GROUP-${i + 1}`,
      leaderId,
      apps: apps.map((a) => ({
        panId: a.panId,
        controllerId: a.controllerId,
        slots: [...a.members].sort(),
        slotAmountsPaise: slotAmounts,
      })),
      members: memberIds.map((personId) => ({ personId, splits: counts.get(personId)! })),
    };
  });

  const allApps = groupStates.flat();
  const balances = computeBalances(allApps, slotAmounts);
  const transfers = planTransfers(balances);

  const contrib = new Map<string, { splits: number; amountPaise: number }>();
  for (const group of groups) {
    for (const app of group.apps) {
      app.slots.forEach((m, idx) => {
        const c = contrib.get(m) ?? { splits: 0, amountPaise: 0 };
        c.splits += 1;
        c.amountPaise += slotAmounts[idx];
        contrib.set(m, c);
      });
    }
  }

  const requested = al.rows.reduce((s, r) => s + r.requested, 0);
  const notes = [...al.notes, ...extraNotes];
  const shortfall = explainShortfall(al, K, requestedTotal);
  const morePansNeeded = shortfall.morePansNeeded;
  notes.push(...shortfall.notes);
  if (al.inactivePanIds.length > 0) {
    notes.push(`${al.inactivePanIds.length} PAN account(s) not needed for this IPO.`);
  }

  return {
    status: "DRAFT",
    splitsPerApp: K,
    totals: {
      requestedSplits: requested,
      allocatedSplits: al.allocatedSplits,
      waitlistedSplits: al.unmetSplits,
      capacitySlots: al.capacitySlots,
      activeApps: al.activePanIds.length,
      inactiveApps: al.inactivePanIds.length,
      morePansNeeded,
    },
    allocation: al.rows,
    groups,
    groupPeopleLimit: { limit: relaxed ? Math.max(limit, maxMembers) : limit, relaxed },
    inactivePanIds: al.inactivePanIds,
    contributions: [...contrib.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([personId, c]) => ({ personId, ...c })),
    settlement: {
      balancesPaise: [...balances.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([personId, netPaise]) => ({ personId, netPaise })),
      transfers,
      limitViolations: limitViolations(transfers, limits),
    },
    notes,
    ...(repeat && activePans.length > 0 ? { repeatedSlots: true } : {}),
  };
}

/** Deal each person's splits round-robin over the lots (person by person) so repeats inside a lot stay minimal. */
function dealRepeated(apps: PanAccount[], alloc: Map<string, number>, sizes: number[]): AppState[][] {
  const states: AppState[] = apps.map((a) => ({ panId: a.id, controllerId: a.controllerId, isSelf: a.isSelf, members: [] }));
  let i = 0;
  for (const [id, n] of [...alloc.entries()].filter(([, v]) => v > 0).sort(([a], [b]) => a.localeCompare(b))) {
    for (let k = 0; k < n; k++) states[i++ % states.length].members.push(id);
  }
  const out: AppState[][] = [];
  let at = 0;
  for (const size of sizes) {
    out.push(states.slice(at, at + size));
    at += size;
  }
  return out;
}


/** Plain-language reason for waitlisted splits, and how many more PAN accounts would really help (often none). */
export function explainShortfall(
  al: AllocationResult,
  K: number,
  requestedTotal: number,
): { notes: string[]; morePansNeeded: number } {
  if (al.unmetSplits <= 0) return { notes: [], morePansNeeded: al.morePansNeeded };
  const spare = al.inactivePanIds.length;
  if (al.activePanIds.length === 0 && requestedTotal < K) {
    return {
      morePansNeeded: 0,
      notes: [
        `${al.unmetSplits} split(s) waitlisted: a lot has ${K} splits but only ${requestedTotal} split(s) were requested in total. More requested splits are needed, not more PANs.`,
      ],
    };
  }
  if (spare > 0) {
    // PANs are not the bottleneck; the leftover cannot fill another whole lot.
    return {
      morePansNeeded: 0,
      notes: [
        `${al.unmetSplits} split(s) waitlisted: they cannot fill another whole lot of ${K} (${spare} PAN account(s) are free). More requested splits or investors are needed, not more PANs.`,
      ],
    };
  }
  return {
    morePansNeeded: al.morePansNeeded,
    notes: [`${al.unmetSplits} split(s) waitlisted. About ${al.morePansNeeded} more PAN account(s) would be needed to serve them.`],
  };
}
