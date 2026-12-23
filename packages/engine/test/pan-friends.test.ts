import { describe, expect, it } from "vitest";
import { isValidPan, maskPan, normalizePan, setMutualFriends } from "../src";

describe("PAN helpers", () => {
  it("accepts the standard format, normalising case and spaces", () => {
    expect(isValidPan("ABCDE1234F")).toBe(true);
    expect(isValidPan(" abcde1234f ")).toBe(true);
    expect(normalizePan(" abcde 1234f")).toBe("ABCDE1234F");
  });
  it("rejects bad formats", () => {
    for (const bad of ["", "ABCDE1234", "ABCD1234FG", "12345ABCDE", "ABCDE12345", "ABCDE1234F1", "ABC-E1234F"]) {
      expect(isValidPan(bad)).toBe(false);
    }
  });
  it("masks all but the last four characters", () => {
    expect(maskPan("abcde1234f")).toBe("XXXXXX234F");
    expect(maskPan("abcde1234f")).not.toContain("ABCDE");
  });
});

describe("mutual friends", () => {
  const base = { A: ["B"], B: ["A"], C: [] as string[] };
  it("example from the spec: C added with A and B gives A->B,C  B->A,C  C->A,B", () => {
    const out = setMutualFriends(base, "C", ["A", "B"]);
    expect({ ...base, ...out }).toEqual({ A: ["B", "C"], B: ["A", "C"], C: ["A", "B"] });
  });
  it("never creates duplicates and ignores self and unknown ids", () => {
    const out = setMutualFriends({ A: ["B", "B"], B: ["A"] }, "A", ["B", "B", "A", "ZZ"]);
    expect(out.A).toEqual(["B"]);
    expect(out.B).toBeUndefined();
  });
  it("one-way legacy links become mutual, and removals are mutual too", () => {
    expect(setMutualFriends({ A: [], B: [] }, "A", ["B"])).toEqual({ A: ["B"], B: ["A"] });
    expect(setMutualFriends({ A: ["B"], B: ["A"] }, "A", [])).toEqual({ A: [], B: [] });
  });
  it("saving twice is idempotent", () => {
    const once = { ...base, ...setMutualFriends(base, "C", ["A", "B"]) };
    expect(setMutualFriends(once, "C", ["A", "B"])).toEqual({ C: ["A", "B"] });
  });
});
