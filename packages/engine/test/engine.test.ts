import { describe, expect, it } from "vitest";
import { checkInvariants, runMatching, type EngineInput } from "../src";
import { person, relPan, rng, selfPan } from "./helpers";

const LOT = 1_487_500; // ₹14,875.00

describe("Group 10 whiteboard example", () => {
  const input: EngineInput = {
    splitsPerApp: 4,
    lotPaise: LOT,
    people: [
      person("Rakesh", ["Shankar", "Sairam", "Amarnath"]),
      person("Shankar", ["Rakesh", "Sairam", "Amarnath"]),
      person("Sairam", ["Rakesh", "Shankar", "Sankeerth"]),
      person("Amarnath", ["Rakesh", "Shankar"]),
      person("Sankeerth", ["Sairam"]),
    ],
    pans: [selfPan("Rakesh"), selfPan("Shankar"), selfPan("Sairam"), selfPan("Amarnath")],
    requests: [
      { personId: "Rakesh", splits: 4 },
      { personId: "Shankar", splits: 4 },
      { personId: "Sairam", splits: 4 },
      { personId: "Amarnath", splits: 3 },
      { personId: "Sankeerth", splits: 1 },
    ],
  };
  const res = runMatching(input);

  it("is valid and fills all 4 applications (16 splits) in one group", () => {
    expect(checkInvariants(input, res)).toEqual([]);
    expect(res.groups).toHaveLength(1);
    expect(res.totals.allocatedSplits).toBe(16);
    expect(res.totals.waitlistedSplits).toBe(0);
  });

  it("puts every investor with a PAN in their own application", () => {
    for (const app of res.groups[0].apps) expect(app.slots).toContain(app.controllerId);
  });

  it("needs a single payment: Sankeerth pays one split (₹3,718.75) to Amarnath", () => {
    expect(res.settlement.transfers).toEqual([{ fromId: "Sankeerth", toId: "Amarnath", amountPaise: 371_875 }]);
  });

  it("picks a leader who is well connected inside the group", () => {
    expect(["Rakesh", "Shankar", "Sairam"]).toContain(res.groups[0].leaderId);
  });
});

describe("Carlsberg-style acceptance case: 28 PANs, 14 investors, 112 splits", () => {
  const names = "ABCDEFGHIJKLMN".split("");
  const asks = [18, 15, 12, 10, 9, 8, 7, 6, 6, 5, 4, 4, 4, 4];
  const input: EngineInput = {
    splitsPerApp: 4,
    lotPaise: LOT,
    people: names.map((n, i) => person(n, [names[(i + 1) % 14], names[(i + 2) % 14]])),
    pans: names.flatMap((n) => [selfPan(n), relPan(n, 1)]),
    requests: names.map((n, i) => ({ personId: n, splits: asks[i] })),
  };
  const res = runMatching(input);

  it("fills all 28 applications with exactly 112 distinct assignments", () => {
    expect(checkInvariants(input, res)).toEqual([]);
    expect(res.totals).toMatchObject({ activeApps: 28, allocatedSplits: 112, waitlistedSplits: 0, inactiveApps: 0 });
    expect(res.groups.flatMap((p) => p.apps)).toHaveLength(28);
  });

  it("gives Participant A 18 splits in 18 different applications costing ₹66,937.50", () => {
    const apps = res.groups.flatMap((p) => p.apps).filter((a) => a.slots.includes("A"));
    expect(apps).toHaveLength(18);
    const a = res.contributions.find((c) => c.personId === "A")!;
    expect(a).toEqual({ personId: "A", splits: 18, amountPaise: 6_693_750 });
  });

  it("conserves money: contributions sum to 28 × ₹14,875 = ₹4,16,500", () => {
    expect(res.contributions.reduce((s, c) => s + c.amountPaise, 0)).toBe(41_650_000);
  });

  it("is deterministic", () => {
    expect(runMatching(input)).toEqual(res);
  });
});

describe("PAN guarantee and shortage policies", () => {
  // X brings 4 PANs (16 slots) and only wants 4. A–D have no PAN and want 4 each: demand 20 vs 16 slots.
  const base: EngineInput = {
    splitsPerApp: 4,
    lotPaise: LOT,
    people: ["X", "A", "B", "C", "D"].map((n) => person(n)),
    pans: [selfPan("X"), relPan("X", 1), relPan("X", 2), relPan("X", 3)],
    requests: [
      { personId: "X", splits: 4 },
      { personId: "A", splits: 4 },
      { personId: "B", splits: 4 },
      { personId: "C", splits: 4 },
      { personId: "D", splits: 4 },
    ],
  };
  const alloc = (r: ReturnType<typeof runMatching>) => Object.fromEntries(r.allocation.map((x) => [x.personId, x.allocated]));

  it("round-robin shares leftover capacity evenly", () => {
    const r = runMatching(base);
    expect(checkInvariants(base, r)).toEqual([]);
    expect(alloc(r)).toEqual({ X: 4, A: 3, B: 3, C: 3, D: 3 });
    expect(r.totals.waitlistedSplits).toBe(4);
    expect(r.totals.morePansNeeded).toBe(1);
  });

  it("FCFS serves earliest first", () => {
    const r = runMatching({ ...base, shortagePolicy: "FCFS" });
    expect(checkInvariants(base, r)).toEqual([]);
    expect(alloc(r)).toEqual({ X: 4, A: 4, B: 4, C: 4, D: 0 });
  });

  it("proportional splits leftovers by size", () => {
    const r = runMatching({ ...base, shortagePolicy: "PROPORTIONAL" });
    expect(checkInvariants(base, r)).toEqual([]);
    expect(Object.values(alloc(r)).reduce((a, b) => a + b, 0)).toBe(16);
  });

  it("an investor's PAN guarantee beats later requests even if they asked last", () => {
    const input: EngineInput = {
      ...base,
      requests: [
        { personId: "A", splits: 4 },
        { personId: "B", splits: 4 },
        { personId: "C", splits: 4 },
        { personId: "D", splits: 4 },
        { personId: "X", splits: 4 },
      ],
      shortagePolicy: "FCFS",
    };
    const r = runMatching(input);
    expect(alloc(r).X).toBe(4);
  });
});

describe("capacity edge cases", () => {
  const mk = (pans: number, asks: number[]): EngineInput => {
    const names = asks.map((_, i) => `P${String(i).padStart(2, "0")}`);
    return {
      splitsPerApp: 4,
      lotPaise: LOT,
      people: names.map((n) => person(n)),
      pans: Array.from({ length: pans }, (_, i) => selfPan(names[i % names.length])).map((p, i) => ({
        ...p,
        id: `PAN-${i}`,
        isSelf: i < names.length,
      })),
      requests: names.map((n, i) => ({ personId: n, splits: asks[i] })),
    };
  };

  it("lower demand uses fewer, fully-filled applications (100 splits → 25 of 28)", () => {
    const asks = [20, 20, 20, 20, 20];
    const input = mk(28, asks);
    const r = runMatching(input);
    expect(checkInvariants(input, r)).toEqual([]);
    expect(r.totals).toMatchObject({ activeApps: 25, allocatedSplits: 100, inactiveApps: 3 });
  });

  it("102 splits → 25 complete applications, 2 splits waitlisted", () => {
    const input = mk(28, [22, 20, 20, 20, 20]);
    const r = runMatching(input);
    expect(checkInvariants(input, r)).toEqual([]);
    expect(r.totals).toMatchObject({ activeApps: 25, allocatedSplits: 100, waitlistedSplits: 2 });
  });

  it("one person asking for more than the number of applications is capped, never doubled up", () => {
    const input = mk(28, [35, 20, 20, 20, 20, 20, 20]);
    const r = runMatching(input);
    expect(checkInvariants(input, r)).toEqual([]);
    for (const row of r.allocation) expect(row.allocated).toBeLessThanOrEqual(r.totals.activeApps);
  });

  it("no applications, no members, or one participant never crash", () => {
    expect(runMatching({ splitsPerApp: 4, people: [], pans: [], requests: [] }).groups).toEqual([]);
    const none = mk(0, [4, 4]);
    expect(runMatching(none).totals.waitlistedSplits).toBe(8);
    const one = mk(8, [8]);
    const r = runMatching(one);
    expect(checkInvariants(one, r)).toEqual([]);
    // fewer investors than splits per lot: lots are still filled, with repeated slots (flagged)
    expect(r.totals.allocatedSplits).toBe(8);
    expect(r.repeatedSlots).toBe(true);
  });

  it("supports other split counts (2, 3, 5)", () => {
    for (const K of [2, 3, 5]) {
      const names = "ABCDEFGH".split("");
      const input: EngineInput = {
        splitsPerApp: K,
        lotPaise: 1_000_003,
        people: names.map((n) => person(n)),
        pans: names.map(selfPan),
        requests: names.map((n) => ({ personId: n, splits: K })),
      };
      const r = runMatching(input);
      expect(checkInvariants(input, r)).toEqual([]);
      expect(r.totals.activeApps).toBe(8);
    }
  });

  it("rejects invalid input", () => {
    expect(() => runMatching({ splitsPerApp: 4, people: [], pans: [], requests: [{ personId: "x", splits: 1 }] })).toThrow();
  });
});

describe("invariants hold on many random scenarios", () => {
  it("500 seeded random cases", { timeout: 120_000 }, () => {
    const rand = rng(12345);
    for (let t = 0; t < 500; t++) {
      const K = [2, 3, 4, 4, 4, 5][Math.floor(rand() * 6)];
      const nPeople = 1 + Math.floor(rand() * 30);
      const names = Array.from({ length: nPeople }, (_, i) => `P${String(i).padStart(2, "0")}`);
      const nPans = Math.floor(rand() * 40);
      const pans = Array.from({ length: nPans }, (_, i) => {
        const c = names[Math.floor(rand() * nPeople)];
        return { id: `PAN-${i}`, label: c, controllerId: c, isSelf: rand() < 0.6, available: rand() < 0.9 };
      });
      const input: EngineInput = {
        splitsPerApp: K,
        lotPaise: 100_000 + Math.floor(rand() * 2_000_000),
        people: names.map((n) =>
          person(n, names.filter(() => rand() < 0.15)),
        ),
        pans,
        requests: names
          .filter(() => rand() < 0.9)
          .map((n) => ({ personId: n, splits: Math.floor(rand() * 20) })),
        shortagePolicy: (["ROUND_ROBIN", "FCFS", "PROPORTIONAL"] as const)[Math.floor(rand() * 3)],
      };
      const r = runMatching(input);
      expect(checkInvariants(input, r), `case ${t}`).toEqual([]);
      expect(runMatching(input)).toEqual(r);
    }
  });
});
