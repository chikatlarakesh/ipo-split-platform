import type { AllocationRow, EngineInput, ShortagePolicy } from "./types";

export interface AllocationResult {
  rows: AllocationRow[];
  activePanIds: string[];
  inactivePanIds: string[];
  capacitySlots: number;
  allocatedSplits: number;
  unmetSplits: number;
  morePansNeeded: number;
  notes: string[];
}

interface Req {
  personId: string;
  splits: number;
  order: number;
}

/**
 * Step 1: decide HOW MANY splits each person gets (not yet where).
 *
 * Rules:
 *  1. Guarantee: every investor is first served min(requested, K × available PANs they bring).
 *  2. Any remaining capacity is shared out by the (pluggable) shortage policy.
 *  3. A person can hold at most one split per application, so never more than the number of active apps.
 *  4. Only whole applications are filled; the odd remainder is waitlisted (lowest priority first).
 */
export function allocate(input: EngineInput, opts: { allowRepeat?: boolean } = {}): AllocationResult {
  const K = input.splitsPerApp;
  const policy: ShortagePolicy = input.shortagePolicy ?? "ROUND_ROBIN";
  const notes: string[] = [];
  const pans = input.pans.filter((p) => p.available).sort((a, b) => a.id.localeCompare(b.id));
  const nApps = pans.length;

  const panCount = new Map<string, number>();
  for (const p of pans) panCount.set(p.controllerId, (panCount.get(p.controllerId) ?? 0) + 1);

  const reqs: Req[] = input.requests
    .map((r, i) => ({ personId: r.personId, splits: r.splits, order: r.requestedAt ?? i }))
    .sort((a, b) => a.order - b.order || a.personId.localeCompare(b.personId));

  const compute = (capPerson: number) => {
    const guar = new Map<string, number>();
    const alloc = new Map<string, number>();
    let sumG = 0;
    for (const r of reqs) {
      const want = Math.min(r.splits, capPerson);
      const g = Math.min(want, K * (panCount.get(r.personId) ?? 0));
      guar.set(r.personId, g);
      alloc.set(r.personId, g);
      sumG += g;
    }
    const remaining = K * nApps - sumG;
    const extras = reqs.map((r) => ({
      id: r.personId,
      e: Math.min(r.splits, capPerson) - (guar.get(r.personId) ?? 0),
    }));
    const given = distribute(extras, remaining, policy);
    for (const x of extras) alloc.set(x.id, (alloc.get(x.id) ?? 0) + (given.get(x.id) ?? 0));

    // Only whole applications: trim the odd remainder, lowest priority first, extras before guarantees.
    let total = 0;
    for (const v of alloc.values()) total += v;
    let trim = total % K;
    const rev = [...reqs].reverse();
    let trimmedGuarantee = false;
    while (trim > 0) {
      let moved = false;
      for (const r of rev) {
        if (trim === 0) break;
        if ((alloc.get(r.personId) ?? 0) > (guar.get(r.personId) ?? 0)) {
          alloc.set(r.personId, alloc.get(r.personId)! - 1);
          trim--;
          moved = true;
        }
      }
      if (!moved) break;
    }
    while (trim > 0) {
      for (const r of rev) {
        if (trim === 0) break;
        if ((alloc.get(r.personId) ?? 0) > 0) {
          alloc.set(r.personId, alloc.get(r.personId)! - 1);
          trim--;
          trimmedGuarantee = true;
        }
      }
    }
    total = 0;
    for (const v of alloc.values()) total += v;
    return { alloc, guar, total, trimmedGuarantee };
  };

  let capPerson = opts.allowRepeat ? Number.MAX_SAFE_INTEGER : nApps;
  let res = compute(capPerson);
  for (; !opts.allowRepeat; ) {
    const nAct = Math.floor(res.total / K);
    const maxAlloc = Math.max(0, ...res.alloc.values());
    if (maxAlloc <= nAct) break;
    capPerson = nAct;
    res = compute(capPerson);
  }
  const nActive = Math.floor(res.total / K);
  if (res.trimmedGuarantee) {
    notes.push("A few guaranteed splits were waitlisted because they could not fill a whole application.");
  }

  // Decide which PANs are used: keep apps whose controller is investing, own accounts first.
  const keepScore = (p: (typeof pans)[number]) =>
    ((res.alloc.get(p.controllerId) ?? 0) > 0 ? 2 : 0) + (p.isSelf ? 1 : 0);
  const ranked = [...pans].sort((a, b) => keepScore(b) - keepScore(a) || a.id.localeCompare(b.id));
  const active = ranked.slice(0, nActive).map((p) => p.id).sort();
  const inactive = ranked.slice(nActive).map((p) => p.id).sort();

  const rows: AllocationRow[] = reqs.map((r) => {
    const allocated = res.alloc.get(r.personId) ?? 0;
    return {
      personId: r.personId,
      requested: r.splits,
      guaranteed: Math.min(r.splits, K * (panCount.get(r.personId) ?? 0)),
      allocated,
      waitlisted: r.splits - allocated,
    };
  });
  const unmet = rows.reduce((s, r) => s + r.waitlisted, 0);
  const maxReq = Math.max(0, ...reqs.map((r) => r.splits));
  const morePansNeeded = unmet > 0 ? Math.max(Math.ceil(unmet / K), maxReq - nApps, 0) : 0;

  return {
    rows,
    activePanIds: active,
    inactivePanIds: inactive,
    capacitySlots: K * nApps,
    allocatedSplits: res.total,
    unmetSplits: unmet,
    morePansNeeded,
    notes,
  };
}

function distribute(
  extras: { id: string; e: number }[],
  remaining: number,
  policy: ShortagePolicy,
): Map<string, number> {
  const given = new Map<string, number>(extras.map((x) => [x.id, 0]));
  const totalE = extras.reduce((s, x) => s + x.e, 0);
  if (remaining <= 0 || totalE === 0) return given;
  if (totalE <= remaining) {
    for (const x of extras) given.set(x.id, x.e);
    return given;
  }
  if (policy === "FCFS") {
    let left = remaining;
    for (const x of extras) {
      const g = Math.min(x.e, left);
      given.set(x.id, g);
      left -= g;
    }
  } else if (policy === "PROPORTIONAL") {
    let used = 0;
    const rem: { id: string; r: number; idx: number }[] = [];
    extras.forEach((x, idx) => {
      const base = Math.floor((remaining * x.e) / totalE);
      given.set(x.id, base);
      used += base;
      rem.push({ id: x.id, r: (remaining * x.e) % totalE, idx });
    });
    rem.sort((a, b) => b.r - a.r || a.idx - b.idx);
    let left = remaining - used;
    for (const r of rem) {
      if (left === 0) break;
      if (r.r > 0) {
        given.set(r.id, given.get(r.id)! + 1);
        left--;
      }
    }
  } else {
    // ROUND_ROBIN (max-min fair): one split each per round until capacity runs out.
    let left = remaining;
    let progressed = true;
    while (left > 0 && progressed) {
      progressed = false;
      for (const x of extras) {
        if (left === 0) break;
        if (given.get(x.id)! < x.e) {
          given.set(x.id, given.get(x.id)! + 1);
          left--;
          progressed = true;
        }
      }
    }
  }
  return given;
}
