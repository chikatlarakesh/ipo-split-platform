import type { EngineInput, MatchingResult } from "@ipo/engine";

/**
 * Compares the inputs a draft was built from with today's inputs, and says in plain words what changed.
 * Names are not compared (a rename does not change the matching). The price is compared against the draft's
 * own slot amounts, because price edits recompute a draft without regenerating it.
 */
export function describeInputChanges(
  built: EngineInput,
  now: EngineInput,
  result: MatchingResult,
  names: Record<string, string>,
  panLabels: Record<string, string>,
): string[] {
  const out: string[] = [];
  const n = (id: string) => names[id] ?? id;
  const lbl = (id: string) => panLabels[id] ?? id;

  const reqMap = (i: EngineInput) => new Map(i.requests.filter((r) => r.splits > 0).map((r) => [r.personId, r.splits]));
  const a = reqMap(built);
  const b = reqMap(now);
  const people = [...new Set([...a.keys(), ...b.keys()])].sort((x, y) => n(x).localeCompare(n(y)));
  const reqChanges = people.filter((p) => (a.get(p) ?? 0) !== (b.get(p) ?? 0));
  if (reqChanges.length > 0) {
    out.push(`Split requests changed: ${reqChanges.map((p) => `${n(p)} ${a.get(p) ?? 0} → ${b.get(p) ?? 0}`).join(", ")}.`);
  }

  const panMap = (i: EngineInput) => new Map(i.pans.map((p) => [p.id, p.available]));
  const pa = panMap(built);
  const pb = panMap(now);
  const panChanges: string[] = [];
  for (const id of [...new Set([...pa.keys(), ...pb.keys()])].sort()) {
    const was = pa.get(id) ?? false;
    const is = pb.get(id) ?? false;
    if (was !== is) panChanges.push(`${lbl(id)} ${is ? "now available" : "no longer available"}`);
  }
  if (panChanges.length > 0) out.push(`PAN accounts changed: ${panChanges.join(", ")}.`);

  const firstApp = result.groups[0]?.apps[0];
  if (firstApp) {
    const lotThen = firstApp.slotAmountsPaise.reduce((s, x) => s + x, 0);
    if (now.lotPaise !== undefined && lotThen !== now.lotPaise) out.push("The lot price changed.");
  }
  if (built.splitsPerApp !== now.splitsPerApp) out.push("Splits per lot changed.");

  const fr = (i: EngineInput) =>
    JSON.stringify(
      [...i.people].sort((x, y) => x.id.localeCompare(y.id)).map((p) => [p.id, [...new Set(p.friends)].sort()]).filter(([, f]) => (f as string[]).length > 0),
    );
  // Friend lists only matter for people who are in the arrangement or asked for splits.
  const involved = new Set([...a.keys(), ...b.keys()]);
  const trim = (i: EngineInput): EngineInput => ({ ...i, people: i.people.filter((p) => involved.has(p.id)) });
  if (fr(trim(built)) !== fr(trim(now))) out.push("Friend lists changed.");
  return out;
}
