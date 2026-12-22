import { describe, expect, it } from "vitest";
import { runMatching } from "../src";
import { person, selfPan } from "./helpers";

const people = ["A", "B", "C", "D", "E"].map((i) => person(i));

describe("waitlist explanation", () => {
  it("fewer investors than splits-per-lot: asks for investors, not PANs", () => {
    const r = runMatching({
      splitsPerApp: 4,
      people,
      pans: ["A", "C", "D", "E"].map(selfPan),
      requests: [{ personId: "A", splits: 2 }, { personId: "B", splits: 1 }, { personId: "E", splits: 1 }],
    });
    expect(r.totals.allocatedSplits).toBe(0);
    expect(r.totals.morePansNeeded).toBe(0);
    expect(r.notes.join(" ")).toContain("each lot needs 4 different people but only 3 people have requested");
    expect(r.notes.join(" ")).not.toContain("more PAN account");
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
