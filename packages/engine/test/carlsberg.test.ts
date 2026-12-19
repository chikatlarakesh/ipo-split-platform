import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkInvariants, parseFriends, runMatching, type EngineInput, type PanAccount } from "../src";

// The real group list is private and NOT in the repository (apps/web/private/, git-ignored).
// These tests run only on a machine that has those files.
const GROUP = new URL("../../../apps/web/private/group.json", import.meta.url);
const FRIENDS = new URL("../../../apps/web/private/friends.txt", import.meta.url);
const HAS_PRIVATE = existsSync(GROUP) && existsSync(FRIENDS);
const DATA: { name: string; asks: number; extra?: string[] }[] = HAS_PRIVATE
  ? (JSON.parse(readFileSync(GROUP, "utf8")).people as { name: string; asks: number; extraPans?: string[] }[]).map((p) => ({
      name: p.name, asks: p.asks, extra: p.extraPans,
    }))
  : [];
function build(): EngineInput {
  const names = DATA.map((d) => d.name);
  const text = readFileSync(FRIENDS, "utf8");
  const parsed = parseFriends(text, names);
  const pans: PanAccount[] = DATA.flatMap((d) => [
    { id: `PAN-${d.name}`, label: d.name, controllerId: d.name, isSelf: true, available: true },
    ...(d.extra ?? []).map((l) => ({ id: `PAN-${l}`, label: l, controllerId: d.name, isSelf: false, available: true })),
  ]);
  return {
    splitsPerApp: 4,
    lotPaise: 1_487_500,
    people: DATA.map((d) => ({ id: d.name, name: d.name, friends: parsed.lists.get(d.name) ?? [] })),
    pans,
    requests: DATA.filter((d) => d.asks > 0).map((d) => ({ personId: d.name, splits: d.asks })),
  };
}

describe.skipIf(!HAS_PRIVATE)("friends file", () => {
  it("parses the real file with no unknown names", () => {
    const names = DATA.map((d) => d.name);
    const text = readFileSync(FRIENDS, "utf8");
    const p = parseFriends(text, names);
    expect(p.unknown).toEqual([]);
    expect(p.lists.size).toBe(23);
    expect(p.lists.get("Rakesh")).not.toContain("Rakesh"); // self reference dropped
    expect(p.lists.get("Bhoopesh")).toEqual(["Teja"]);
  });

  it("is tolerant of typos in separators and braces", () => {
    const p = parseFriends("a - {B. C}\nb : c, a\n# note\n", ["A", "B", "C"]);
    expect(p.lists.get("A")).toEqual(["B", "C"]);
    expect(p.lists.get("B")).toEqual(["C", "A"]);
  });
});

describe.skipIf(!HAS_PRIVATE)("real group data", () => {
  const input = HAS_PRIVATE ? build() : (undefined as never);
  const res = HAS_PRIVATE ? runMatching(input) : (undefined as never);

  it("is valid and fills 28 applications", () => {
    expect(checkInvariants(input, res)).toEqual([]);
    expect(res.totals).toMatchObject({ activeApps: 28, allocatedSplits: 112, waitlistedSplits: 0, inactiveApps: 2 });
  });

  it("keeps every group to at most 5 people (more groups instead of bigger ones)", () => {
    expect(res.groupPeopleLimit).toEqual({ limit: 5, relaxed: false });
    for (const g of res.groups) expect(g.members.length).toBeLessThanOrEqual(5);
  });

  it("spreads leaders over different people", () => {
    const leaders = res.groups.map((g) => g.leaderId);
    expect(new Set(leaders).size).toBe(leaders.length);
  });

  it("still gives each person exactly their splits, one per application", () => {
    const surya = res.contributions.find((c) => c.personId === "Surya")!;
    expect(surya.splits).toBe(21);
    expect(res.groups.flatMap((g) => g.apps).filter((a) => a.slots.includes("Surya"))).toHaveLength(21);
  });

  it("is deterministic", () => {
    expect(runMatching(input)).toEqual(res);
  });
});
