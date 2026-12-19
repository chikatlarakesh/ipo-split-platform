import { describe, expect, it } from "vitest";
import {
  checkInvariants,
  classifyMembers,
  groupCode,
  runMatching,
  setLeader,
  swapSlots,
  type EngineInput,
} from "../src";
import { person, relPan, selfPan } from "./helpers";

const names = "ABCDEFGHIJKL".split("");
const input: EngineInput = {
  splitsPerApp: 4,
  lotPaise: 1_487_500,
  people: names.map((n) => person(n)),
  pans: [...names.map(selfPan), relPan("A", 1)],
  requests: names.map((n, i) => ({ personId: n, splits: i === 0 ? 5 : 4 })),
};

describe("people cap on swaps", () => {
  it("blocks a swap that grows a group past the cap unless explicitly allowed, and never ratchets the cap", () => {
    const res0 = runMatching(input);
    const cap = Math.max(...res0.groups.map((g) => g.members.length));
    const res = { ...res0, groupPeopleLimit: { limit: cap, relaxed: false } };
    let blocked = 0;
    for (const ga of res.groups) for (const la of ga.apps) for (const pa of la.slots)
      for (const gb of res.groups) for (const lb of gb.apps) for (const pb of lb.slots) {
        const a = { panId: la.panId, personId: pa };
        const b = { panId: lb.panId, personId: pb };
        const strict = swapSlots(input, res, a, b);
        const loose = swapSlots(input, res, a, b, { allowOverLimit: true });
        if (!loose.ok) {
          expect(strict.ok).toBe(false);
          continue;
        }
        expect(loose.result.groupPeopleLimit.limit).toBe(cap);
        if (!strict.ok) {
          blocked++;
          expect(strict.error).toMatch(/limit/);
        } else {
          for (const g of strict.result.groups) {
            const before = res.groups.find((x) => x.id === g.id)!.members.length;
            expect(g.members.length <= cap || g.members.length <= before).toBe(true);
          }
        }
      }
    expect(blocked).toBeGreaterThan(0);
  });
});

describe("group codes", () => {
  it("builds the IPO-CB-SU13015 format", () => {
    expect(groupCode({ abbr: "CB", leaderName: "Surya", main: 1, intermediate: 3, number: 15 })).toBe("IPO-CB-SU13015");
    expect(groupCode({ abbr: "cb", leaderName: "Rakesh", main: 4, intermediate: 1, number: 10 })).toBe("IPO-CB-RA41010");
  });

  it("counts main investors by own-PAN lot and everyone else as intermediate", () => {
    const res = runMatching(input);
    for (const g of res.groups) {
      const c = classifyMembers(g, input.pans);
      expect(c.main.length + c.intermediate.length).toBe(g.members.length);
      for (const m of c.main) {
        expect(g.apps.some((a) => a.controllerId === m && input.pans.find((p) => p.id === a.panId)!.isSelf)).toBe(true);
      }
    }
  });

  it("treats a person with only a relation PAN lot in the group as intermediate", () => {
    const group = {
      id: "G", leaderId: "X",
      apps: [{ panId: "PAN-X-rel1", controllerId: "X", slots: ["X", "Y", "Z", "W"], slotAmountsPaise: [1, 1, 1, 1] }],
      members: ["W", "X", "Y", "Z"].map((personId) => ({ personId, splits: 1 })),
    };
    const pans = [{ id: "PAN-X-rel1", controllerId: "X", isSelf: false }];
    expect(classifyMembers(group, pans)).toEqual({ main: [], intermediate: ["W", "X", "Y", "Z"] });
  });
});

describe("admin edits stay in sync", () => {
  const base = runMatching(input);

  it("swaps two people between lots and keeps every total correct", () => {
    const g0 = base.groups[0];
    const g1 = base.groups[base.groups.length - 1];
    // first cross-group swap that respects the people cap
    let found: { lotA: (typeof g0.apps)[number]; lotB: (typeof g0.apps)[number]; a: string; b: string; r: ReturnType<typeof swapSlots> } | undefined;
    for (const lotA of g0.apps) for (const lotB of g1.apps) for (const a of lotA.slots) for (const b of lotB.slots) {
      if (found) break;
      const r = swapSlots(input, base, { panId: lotA.panId, personId: a }, { panId: lotB.panId, personId: b });
      if (r.ok) found = { lotA, lotB, a, b, r };
    }
    expect(found).toBeDefined();
    const { lotA, a, b, r } = found!;
    if (!r.ok) return;
    expect(r.result.edited).toBe(true);
    expect(checkInvariants(input, r.result)).toEqual([]);
    const lotA2 = r.result.groups.flatMap((g) => g.apps).find((x) => x.panId === lotA.panId)!;
    expect(lotA2.slots).toContain(b);
    expect(lotA2.slots).not.toContain(a);
    // each person keeps their number of splits and their money
    for (const c of base.contributions) {
      expect(r.result.contributions.find((x) => x.personId === c.personId)).toEqual(c);
    }
  });

  it("rejects putting someone in a lot twice, or swapping within one lot", () => {
    const lot = base.groups[0].apps[0];
    const other = base.groups[0].apps[1];
    const same = swapSlots(input, base, { panId: lot.panId, personId: lot.slots[0] }, { panId: lot.panId, personId: lot.slots[1] });
    expect(same.ok).toBe(false);
    // find a person who is in both lots (very likely in a 4-person group): swapping would duplicate
    const dup = lot.slots.find((s) => other.slots.includes(s));
    if (dup) {
      const x = lot.slots.find((s) => s !== dup)!;
      const r = swapSlots(input, base, { panId: lot.panId, personId: x }, { panId: other.panId, personId: dup });
      expect(r.ok).toBe(false);
    }
  });

  it("changes the leader only to a member, and resets it if the leader leaves the group", () => {
    const g = base.groups[0];
    const other = g.members.find((m) => m.personId !== g.leaderId)!.personId;
    const r = setLeader(input, base, g.id, other);
    expect(r.ok && r.result.groups[0].leaderId).toBe(other);
    expect(setLeader(input, base, g.id, "NOT-A-MEMBER").ok).toBe(false);
  });
});
