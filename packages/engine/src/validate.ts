import type { EngineInput, MatchingResult } from "./types";

/** Independent invariant checker. Returns human-readable errors; empty array = the matching is valid. */
export function checkInvariants(input: EngineInput, result: MatchingResult): string[] {
  const errs: string[] = [];
  const K = input.splitsPerApp;
  const lot = input.lotPaise ?? K;
  const counts = new Map<string, number>();
  const seenPans = new Set<string>();
  let amountSum = 0;

  for (const group of result.groups) {
    for (const app of group.apps) {
      if (seenPans.has(app.panId)) errs.push(`PAN account ${app.panId} appears twice`);
      seenPans.add(app.panId);
      if (app.slots.length !== K) errs.push(`${app.panId} has ${app.slots.length} slots, expected ${K}`);
      if (!result.repeatedSlots && new Set(app.slots).size !== app.slots.length) errs.push(`${app.panId} has a person in two slots`);
      const sum = app.slotAmountsPaise.reduce((a, b) => a + b, 0);
      if (sum !== lot) errs.push(`${app.panId} slot amounts sum to ${sum}, expected ${lot}`);
      amountSum += sum;
      for (const m of app.slots) counts.set(m, (counts.get(m) ?? 0) + 1);
    }
  }

  for (const group of result.groups) {
    const people = new Set(group.apps.flatMap((a) => a.slots));
    if (people.size !== group.members.length) errs.push(`${group.id} member list does not match its slots`);
    if (!people.has(group.leaderId)) errs.push(`${group.id} leader is not a member`);
    if (people.size > result.groupPeopleLimit.limit) errs.push(`${group.id} has ${people.size} people, limit ${result.groupPeopleLimit.limit}`);
  }
  const activeApps = seenPans.size;
  if (activeApps !== result.totals.activeApps) errs.push("activeApps total mismatch");
  if (activeApps * K !== result.totals.allocatedSplits) errs.push("allocatedSplits != activeApps × K");
  if (amountSum !== activeApps * lot) errs.push("money not conserved across applications");

  for (const row of result.allocation) {
    if (row.allocated > row.requested) errs.push(`${row.personId} allocated above request`);
    if ((counts.get(row.personId) ?? 0) !== row.allocated) errs.push(`${row.personId} slot count != allocated`);
    if (row.allocated + row.waitlisted !== row.requested) errs.push(`${row.personId} waitlist arithmetic`);
  }
  for (const id of counts.keys()) {
    if (!result.allocation.some((r) => r.personId === id)) errs.push(`${id} placed without a request`);
  }

  const contribTotal = result.contributions.reduce((s, c) => s + c.amountPaise, 0);
  if (contribTotal !== amountSum) errs.push("participant contributions do not add up to application totals");
  const netTotal = result.settlement.balancesPaise.reduce((s, b) => s + b.netPaise, 0);
  if (netTotal !== 0) errs.push("settlement balances do not sum to zero");

  const net = new Map(result.settlement.balancesPaise.map((b) => [b.personId, b.netPaise]));
  const applied = new Map<string, number>();
  for (const t of result.settlement.transfers) {
    applied.set(t.fromId, (applied.get(t.fromId) ?? 0) - t.amountPaise);
    applied.set(t.toId, (applied.get(t.toId) ?? 0) + t.amountPaise);
  }
  for (const id of new Set([...net.keys(), ...applied.keys()])) {
    if ((net.get(id) ?? 0) !== (applied.get(id) ?? 0)) errs.push(`transfers do not settle ${id}`);
  }
  return errs;
}
