import { describe, expect, it } from "vitest";
import { checkInvariants, rearrange, runMatching, type EngineInput, type MatchingResult } from "../src";
import { person, relPan, rng, selfPan } from "./helpers";

/** How many (lot, person) placements in `next` did not exist in `prev`. */
function movement(prev: MatchingResult, next: MatchingResult): number {
  const old = new Map(prev.groups.flatMap((g) => g.apps.map((a) => [a.panId, [...a.slots]] as const)));
  let n = 0;
  for (const a of next.groups.flatMap((g) => g.apps)) {
    const o = [...(old.get(a.panId) ?? [])];
    for (const s of a.slots) {
      const i = o.indexOf(s);
      if (i >= 0) o.splice(i, 1);
      else n++;
    }
  }
  return n;
}

function base(n: number, want: number): EngineInput {
  const ids = Array.from({ length: n }, (_, i) => `P${String(i).padStart(2, "0")}`);
  return {
    splitsPerApp: 4,
    lotPaise: 14875_00,
    people: ids.map((id) => person(id)),
    pans: ids.map(selfPan),
    requests: ids.map((personId) => ({ personId, splits: want })),
  };
}

describe("minimal re-arrangement", () => {
  it("changing nothing moves nobody", () => {
    const input = base(12, 4);
    const prev = runMatching(input);
    const r = rearrange(input, prev)!;
    expect(r).not.toBeNull();
    expect(r.movedSlots).toBe(0);
    expect(checkInvariants(input, r.result)).toEqual([]);
    expect(r.result.groups.map((g) => g.apps.map((a) => a.slots))).toEqual(prev.groups.map((g) => g.apps.map((a) => a.slots)));
  });

  it("one person asks for 4 more splits (a new lot): far fewer moves than a full re-run", () => {
    const input = base(12, 4);
    const prev = runMatching(input);
    const next: EngineInput = {
      ...input,
      people: [...input.people, person("NEW")],
      pans: [...input.pans, selfPan("NEW")],
      requests: [...input.requests, { personId: "NEW", splits: 4 }],
    };
    const r = rearrange(next, prev)!;
    expect(r).not.toBeNull();
    expect(checkInvariants(next, r.result)).toEqual([]);
    expect(r.result.allocation.find((a) => a.personId === "NEW")!.allocated).toBe(4);
    const full = runMatching(next);
    expect(r.movedSlots).toBeLessThanOrEqual(movement(prev, full));
    expect(r.movedSlots).toBeLessThanOrEqual(8);
  });

  it("someone asking for fewer splits and another for more swap capacity without touching others", () => {
    const input = base(12, 4);
    const prev = runMatching(input);
    const next: EngineInput = {
      ...input,
      requests: input.requests.map((q) => (q.personId === "P00" ? { ...q, splits: 3 } : q.personId === "P01" ? { ...q, splits: 5 } : q)),
    };
    const r = rearrange(next, prev)!;
    expect(r).not.toBeNull();
    expect(checkInvariants(next, r.result)).toEqual([]);
    const alloc = new Map(r.result.allocation.map((a) => [a.personId, a.allocated]));
    expect(alloc.get("P00")).toBe(3);
    expect(alloc.get("P01")).toBe(5);
    expect(r.movedSlots).toBeLessThanOrEqual(4);
  });

  it("a lot whose PAN becomes unavailable is dropped and its people re-seated", () => {
    const input = base(12, 4);
    const prev = runMatching(input);
    const next: EngineInput = { ...input, pans: input.pans.map((p) => (p.id === "PAN-P03" ? { ...p, available: false } : p)) };
    const r = rearrange(next, prev);
    expect(r).not.toBeNull();
    expect(checkInvariants(next, r!.result)).toEqual([]);
    const used = r!.result.groups.flatMap((g) => g.apps.map((a) => a.panId));
    expect(used).not.toContain("PAN-P03");
  });

  it("keeps hand-chosen leaders", () => {
    const input = base(12, 4);
    const prev = runMatching(input);
    const leaders = prev.groups.map((g) => g.leaderId);
    const r = rearrange(input, prev)!;
    expect(r.result.groups.map((g) => g.leaderId)).toEqual(leaders);
  });

  it("returns null when it cannot apply (fewer investors than splits per lot)", () => {
    const input = base(12, 4);
    const prev = runMatching(input);
    const few: EngineInput = { ...input, requests: input.requests.slice(0, 3) };
    expect(rearrange(few, prev)).toBeNull();
  });
});

describe("re-arrangement fuzz", () => {
  it("always valid when it answers, and moves fewer people than a full re-run on average", () => {
    let answered = 0;
    let nulls = 0;
    let movedMin = 0;
    let movedFull = 0;
    const bad: string[] = [];
    for (let seed = 1; seed <= 150; seed++) {
      const r = rng(seed);
      const np = 10 + Math.floor(r() * 14);
      const ids = Array.from({ length: np }, (_, i) => `P${String(i).padStart(2, "0")}`);
      const people = ids.map((id) => person(id, ids.filter((o) => o !== id && r() < 0.2)));
      const pans = ids.flatMap((id) => [selfPan(id), ...(r() < 0.15 ? [relPan(id, 1)] : [])]);
      const input: EngineInput = {
        splitsPerApp: 4,
        lotPaise: 1000_00,
        people,
        pans,
        requests: ids.filter(() => r() < 0.85).map((personId) => ({ personId, splits: 1 + Math.floor(r() * 5) })),
      };
      const prev = runMatching(input);
      if (prev.groups.length === 0) continue;
      // one late change
      const kind = Math.floor(r() * 3);
      let next: EngineInput = input;
      if (kind === 0) {
        const t = ids[Math.floor(r() * ids.length)];
        const cur = input.requests.find((q) => q.personId === t)?.splits ?? 0;
        const splits = Math.max(0, cur + (r() < 0.5 ? -1 : 2));
        next = { ...input, requests: [...input.requests.filter((q) => q.personId !== t), { personId: t, splits }] };
      } else if (kind === 1) {
        const id = `N${seed}`;
        next = { ...input, people: [...people, person(id)], pans: [...pans, selfPan(id)], requests: [...input.requests, { personId: id, splits: 1 + Math.floor(r() * 4) }] };
      } else {
        const t = pans[Math.floor(r() * pans.length)].id;
        next = { ...input, pans: pans.map((p) => (p.id === t ? { ...p, available: !p.available } : p)) };
      }
      const out = rearrange(next, prev);
      if (!out) {
        nulls++;
        continue;
      }
      answered++;
      const errs = checkInvariants(next, out.result);
      if (errs.length) bad.push(`seed ${seed}: ${errs[0]}`);
      movedMin += out.movedSlots;
      movedFull += movement(prev, runMatching(next));
    }
    expect(bad).toEqual([]);
    expect(answered).toBeGreaterThan(60);
    expect(movedMin).toBeLessThan(movedFull);
    console.log(`rearrange fuzz: answered ${answered}, null ${nulls}, moved ${movedMin} vs full re-run ${movedFull}`);
  }, 120000);
});
