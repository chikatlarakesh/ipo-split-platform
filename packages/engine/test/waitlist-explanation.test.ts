import { describe, expect, it } from "vitest";
import { checkInvariants, runMatching } from "../src";
import { person, selfPan } from "./helpers";

const people = ["A", "B", "C", "D", "E"].map((i) => person(i));

describe("waitlist explanation", () => {
  it("fewer investors than splits-per-lot: still fills the lot, A holds 2 slots", () => {
    const input = {
      splitsPerApp: 4,
      people,
      pans: ["A", "C", "D", "E"].map(selfPan),
      requests: [{ personId: "A", splits: 2 }, { personId: "B", splits: 1 }, { personId: "E", splits: 1 }],
    };
    const r = runMatching(input);
    expect(r.totals.allocatedSplits).toBe(4);
    expect(r.totals.waitlistedSplits).toBe(0);
    expect(r.repeatedSlots).toBe(true);
    expect(r.groups).toHaveLength(1);
    expect(r.groups[0].apps[0].slots).toEqual(["A", "A", "B", "E"]);
    expect(r.groups[0].apps[0].controllerId).toBe("A");
    expect(checkInvariants(input, r)).toEqual([]);
  });

  it("two investors, two lots: dealt evenly", () => {
    const input = {
      splitsPerApp: 4,
      people,
      pans: ["A", "B", "C"].map(selfPan),
      requests: [{ personId: "A", splits: 4 }, { personId: "B", splits: 4 }],
    };
    const r = runMatching(input);
    expect(r.totals.allocatedSplits).toBe(8);
    for (const a of r.groups.flatMap((g) => g.apps)) expect([...a.slots].sort()).toEqual(["A", "A", "B", "B"]);
    expect(checkInvariants(input, r)).toEqual([]);
  });

  it("too few total splits is explained", () => {
    const r = runMatching({ splitsPerApp: 4, people, pans: ["A", "C"].map(selfPan), requests: [{ personId: "A", splits: 2 }, { personId: "B", splits: 1 }] });
    expect(r.totals.allocatedSplits).toBe(0);
    expect(r.notes.join(" ")).toContain("only 3 split(s) were requested in total");
  });

  it("works once a fourth investor asks (C joins)", () => {
    const r = runMatching({
      splitsPerApp: 4,
      people,
      pans: ["A", "C", "D", "E"].map(selfPan),
      requests: [{ personId: "A", splits: 1 }, { personId: "B", splits: 1 }, { personId: "C", splits: 1 }, { personId: "E", splits: 1 }],
    });
    expect(r.totals.allocatedSplits).toBe(4);
    expect(r.groups).toHaveLength(1);
  });

  it("odd leftover with spare PANs does not ask for more PANs", () => {
    const ids = ["A", "B", "C", "D", "E"];
    const r = runMatching({
      splitsPerApp: 4,
      people,
      pans: ids.map(selfPan),
      requests: ids.map((personId) => ({ personId, splits: 1 })),
    });
    expect(r.totals.waitlistedSplits).toBe(1);
    expect(r.totals.morePansNeeded).toBe(0);
    expect(r.notes.join(" ")).toContain("not more PANs");
  });
});
