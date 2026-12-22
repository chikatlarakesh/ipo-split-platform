import { q } from "./db";

export interface MatchingRef { id: string; ipo_id: string; status: string; ipo_name: string }

/** Draft and locked matchings whose stored result mentions any of these ids (people or PAN accounts). */
export async function matchingsReferencing(ids: string[]): Promise<MatchingRef[]> {
  if (ids.length === 0) return [];
  const patterns = ids.map((id) => `%"${id.replace(/[\\%_]/g, "\\$&")}"%`);
  return q<MatchingRef>(
    `SELECT m.id, m.ipo_id, m.status, i.name AS ipo_name FROM matchings m JOIN ipos i ON i.id = m.ipo_id
     WHERE m.status IN ('DRAFT','LOCKED') AND m.result::text LIKE ANY($1::text[])`,
    [patterns],
  );
}
