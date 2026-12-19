import { classifyMembers, groupCode, type MatchingResult } from "@ipo/engine";

export interface GroupMeta {
  code: string;
  main: number;
  intermediate: number;
  number: number;
}

/**
 * Group names follow IPO-<company code>-<leader 2 letters><main><intermediate><3-digit number>, e.g. IPO-CB-SU13015.
 * Derived every time from the live data, so renaming a person or changing a leader updates the name by itself.
 */
export function buildGroupMeta(
  abbr: string,
  base: number,
  result: MatchingResult,
  pans: { id: string; controllerId: string; isSelf: boolean }[],
  names: Record<string, string>,
): GroupMeta[] {
  return result.groups.map((g, i) => {
    const c = classifyMembers(g, pans);
    const number = base + i;
    return {
      number,
      main: c.main.length,
      intermediate: c.intermediate.length,
      code: groupCode({
        abbr,
        leaderName: names[g.leaderId] ?? g.leaderId,
        main: c.main.length,
        intermediate: c.intermediate.length,
        number,
      }),
    };
  });
}
