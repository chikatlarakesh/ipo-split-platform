import { allocate } from "./allocation";
import { makeAffinity } from "./affinity";
import { recompute } from "./edit";
import { explainShortfall, validateInput } from "./engine";
import { splitSlots } from "./money";
import type { EngineInput, GroupResult, MatchingResult } from "./types";

/**
 * Minimal re-arrangement for late changes (a person joins, or changes a request, or a PAN is toggled).
 *
 * Instead of rebuilding every group, the existing arrangement is kept and only what must change is touched:
 *  - lots whose PAN account is still needed stay where they are, with the same people;
 *  - a person who now wants fewer splits gives up slots (lots they do not control first);
 *  - a person who wants more, or is new, takes free slots (their own groups first, then friends' groups);
 *  - lots whose PAN account is no longer needed are dropped, and their people are placed elsewhere.
 * Returns null when this cannot be done cleanly (then the caller should run a full re-match):
 * for example fewer investors than splits per lot, or no valid free slot for someone.
 */

interface Lot {
  panId: string;
  controllerId: string;
  slots: (string | null)[];
  before: string[];
}
interface Grp {
  id: string;
  leaderId: string;
  lots: Lot[];
}

const clone = (gs: Grp[]): Grp[] => gs.map((g) => ({ ...g, lots: g.lots.map((l) => ({ ...l, slots: [...l.slots] })) }));
const membersOf = (g: Grp): Set<string> => new Set(g.lots.flatMap((l) => l.slots.filter((s): s is string => s !== null)));
const MAX_LOTS_PER_GROUP = 6;

export function rearrange(input: EngineInput, prev: MatchingResult): { result: MatchingResult; movedSlots: number } | null {
  validateInput(input);
  const K = input.splitsPerApp;
  if (prev.repeatedSlots || prev.splitsPerApp !== K || prev.groups.length === 0) return null;
  if (input.requests.filter((r) => r.splits > 0).length < K) return null;

  // Keep the limit the existing arrangement already needed (it may have been relaxed when it was built).
  const limit = input.maxPeoplePerGroup ?? Math.max(K + 1, prev.groupPeopleLimit.limit);
  const aff = makeAffinity(input.people);
  const al = allocate(input);
  const nActive = al.activePanIds.length;
  if (nActive === 0) return null;
  const target = new Map(al.rows.map((r) => [r.personId, r.allocated]));
  const panById = new Map(input.pans.map((p) => [p.id, p]));

  // Which PAN accounts are used: keep the ones already in the arrangement, then the usual preference.
  const prevPanIds = new Set(prev.groups.flatMap((g) => g.apps.map((a) => a.panId)));
  const rank = (p: (typeof input.pans)[number]) =>
    (prevPanIds.has(p.id) ? 1000 : 0) + ((target.get(p.controllerId) ?? 0) > 0 ? 2 : 0) + (p.isSelf ? 1 : 0);
  const ranked = input.pans.filter((p) => p.available).sort((a, b) => rank(b) - rank(a) || a.id.localeCompare(b.id));
  const active = ranked.slice(0, nActive);
  const activeIds = new Set(active.map((p) => p.id));

  // Start from the current arrangement, minus lots that are no longer needed.
  const groups: Grp[] = [];
  for (const g of prev.groups) {
    const lots: Lot[] = g.apps
      .filter((a) => activeIds.has(a.panId))
      .map((a) => ({ panId: a.panId, controllerId: panById.get(a.panId)!.controllerId, slots: [...a.slots], before: [...a.slots] }));
    if (lots.length > 0) groups.push({ id: g.id, leaderId: g.leaderId, lots });
  }

  // Give up surplus slots (people who now want fewer splits).
  const count = new Map<string, number>();
  for (const g of groups) for (const l of g.lots) for (const s of l.slots) if (s) count.set(s, (count.get(s) ?? 0) + 1);
  for (const p of [...count.keys()].sort()) {
    let surplus = count.get(p)! - (target.get(p) ?? 0);
    while (surplus > 0) {
      const spots: { g: number; l: number; i: number }[] = [];
      groups.forEach((g, gi) => g.lots.forEach((l, li) => l.slots.forEach((s, i) => s === p && spots.push({ g: gi, l: li, i }))));
      spots.sort((a, b) => {
        const ca = groups[a.g].lots[a.l].controllerId === p ? 1 : 0;
        const cb = groups[b.g].lots[b.l].controllerId === p ? 1 : 0;
        return ca - cb || b.g - a.g || b.l - a.l;
      });
      const s = spots[0];
      groups[s.g].lots[s.l].slots[s.i] = null;
      surplus--;
    }
  }

  // Newly needed lots (empty) join the group where their holder already is, else the smallest group.
  const placedPans = new Set(groups.flatMap((g) => g.lots.map((l) => l.panId)));
  let nextGroupNo = prev.groups.length + 1;
  for (const pan of active.filter((p) => !placedPans.has(p.id))) {
    const lot: Lot = { panId: pan.id, controllerId: pan.controllerId, slots: Array<string | null>(K).fill(null), before: [] };
    let home = groups.find((g) => membersOf(g).has(pan.controllerId) && g.lots.length < MAX_LOTS_PER_GROUP);
    if (!home) {
      home = [...groups].filter((g) => g.lots.length < MAX_LOTS_PER_GROUP).sort((a, b) => a.lots.length - b.lots.length)[0];
    }
    if (!home) {
      while (prev.groups.some((g) => g.id === `GROUP-${nextGroupNo}`) || groups.some((g) => g.id === `GROUP-${nextGroupNo}`)) nextGroupNo++;
      home = { id: `GROUP-${nextGroupNo}`, leaderId: "", lots: [] };
      groups.push(home);
    }
    home.lots.push(lot);
  }

  // Who still needs slots.
  const have = new Map<string, number>();
  for (const g of groups) for (const l of g.lots) for (const s of l.slots) if (s) have.set(s, (have.get(s) ?? 0) + 1);
  const needs: { p: string; n: number }[] = [];
  for (const [p, t] of target) {
    const n = t - (have.get(p) ?? 0);
    if (n > 0) needs.push({ p, n });
  }
  needs.sort((a, b) => b.n - a.n || a.p.localeCompare(b.p));

  const placeAll = (state: Grp[], relax: boolean): boolean => {
    const tryPlace = (p: string): boolean => {
      let best: { l: Lot; score: number } | null = null;
      for (const g of state) {
        const m = membersOf(g);
        const has = m.has(p);
        if (!has && m.size >= limit && !relax) continue;
        let friends = 0;
        for (const x of m) friends += aff(p, x);
        for (const l of g.lots) {
          if (!l.slots.includes(null) || l.slots.includes(p)) continue;
          const score = (has ? 1000 : 0) + Math.min(friends, 8) * 50 + (l.controllerId === p ? 500 : 0) + l.slots.filter((s) => s === null).length;
          if (!best || score > best.score) best = { l, score };
        }
      }
      if (best) {
        best.l.slots[best.l.slots.indexOf(null)] = p;
        return true;
      }
      // No direct spot: move someone else (q) into a free slot, and put p where q was.
      for (const g1 of state) {
        for (const L of g1.lots) {
          if (!L.slots.includes(null) || !L.slots.includes(p)) continue;
          for (const g2 of state) {
            for (const M of g2.lots) {
              if (M === L || M.slots.includes(p)) continue;
              for (let i = 0; i < M.slots.length; i++) {
                const q = M.slots[i];
                if (q === null || L.slots.includes(q)) continue;
                if (!relax && g1 !== g2) {
                  if (!membersOf(g1).has(q) && membersOf(g1).size >= limit) continue;
                  if (!membersOf(g2).has(p) && membersOf(g2).size >= limit) continue;
                }
                L.slots[L.slots.indexOf(null)] = q;
                M.slots[i] = p;
                return true;
              }
            }
          }
        }
      }
      return false;
    };
    for (const { p, n } of needs) for (let k = 0; k < n; k++) if (!tryPlace(p)) return false;
    return state.every((g) => g.lots.every((l) => !l.slots.includes(null)));
  };

  let state = clone(groups);
  if (!placeAll(state, false)) {
    state = clone(groups);
    if (!placeAll(state, true)) return null;
  }

  const slotAmounts = splitSlots(input.lotPaise ?? K, K);
  const outGroups: GroupResult[] = state.map((g) => ({
    id: g.id,
    leaderId: g.leaderId,
    members: [],
    apps: g.lots.map((l) => ({
      panId: l.panId,
      controllerId: l.controllerId,
      slots: (l.slots as string[]).slice().sort(),
      slotAmountsPaise: slotAmounts,
    })),
  }));

  const requestedTotal = al.rows.reduce((s, r) => s + r.requested, 0);
  const shortfall = explainShortfall(al, K, requestedTotal);
  const notes = [...al.notes, ...shortfall.notes];
  if (al.inactivePanIds.length > 0) notes.push(`${al.inactivePanIds.length} PAN account(s) not needed for this IPO.`);

  let moved = 0;
  const prevLots = new Map(prev.groups.flatMap((g) => g.apps.map((a) => [a.panId, a.slots] as const)));
  for (const g of state) {
    for (const l of g.lots) {
      const old = [...(prevLots.get(l.panId) ?? [])];
      for (const s of l.slots as string[]) {
        const at = old.indexOf(s);
        if (at >= 0) old.splice(at, 1);
        else moved++;
      }
    }
  }
  notes.push(
    moved === 0
      ? "Updated without moving anyone."
      : `Updated with minimal changes: ${moved} slot(s) changed, everything else stayed where it was.`,
  );

  const draft: MatchingResult = {
    ...prev,
    status: "DRAFT",
    totals: {
      requestedSplits: requestedTotal,
      allocatedSplits: al.allocatedSplits,
      waitlistedSplits: al.unmetSplits,
      capacitySlots: al.capacitySlots,
      activeApps: nActive,
      inactiveApps: input.pans.filter((p) => p.available).length - nActive,
      morePansNeeded: shortfall.morePansNeeded,
    },
    allocation: al.rows,
    groups: outGroups,
    inactivePanIds: input.pans.filter((p) => p.available && !activeIds.has(p.id)).map((p) => p.id).sort(),
    groupPeopleLimit: { limit, relaxed: prev.groupPeopleLimit.relaxed },
    notes,
  };
  const result = recompute(input, draft);
  const maxMembers = Math.max(0, ...result.groups.map((g) => g.members.length));
  if (maxMembers > limit) {
    // Same convention as a full match: the limit shown is the one actually needed, and a note says so.
    result.groupPeopleLimit = { limit: maxMembers, relaxed: true };
    result.notes.push(`Could not keep every group to ${limit} people without moving many more people; the largest group has ${maxMembers}.`);
  }
  return { result, movedSlots: moved };
}
