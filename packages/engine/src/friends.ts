/**
 * Friend lists live in a plain text file (apps/web/seed/friends.txt), one person per line:
 *
 *     Surya - {Sankeerth, Rakesh, Rahul}
 *
 * Tolerant on purpose: names may be separated by commas, full stops or semicolons; braces are optional;
 * blank lines and lines starting with # are ignored; a person listing themselves is ignored;
 * names are matched ignoring case.
 */
export interface ParsedFriends {
  /** canonical person name -> canonical friend names (directed, exactly as listed, in order, no duplicates) */
  lists: Map<string, string[]>;
  /** names that appeared in the file but are not known people */
  unknown: string[];
}

export function parseFriends(text: string, knownNames: string[]): ParsedFriends {
  const canon = new Map(knownNames.map((n) => [n.trim().toLowerCase(), n]));
  const lists = new Map<string, string[]>();
  const unknown = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^([^-:{}]+?)\s*[-:]\s*\{?(.*?)\}?\s*$/.exec(line);
    if (!m) continue;
    const owner = canon.get(m[1].trim().toLowerCase());
    if (!owner) {
      unknown.add(m[1].trim());
      continue;
    }
    const friends: string[] = lists.get(owner) ?? [];
    for (const piece of m[2].split(/[,.;]/)) {
      const name = piece.trim();
      if (!name) continue;
      const f = canon.get(name.toLowerCase());
      if (!f) {
        unknown.add(name);
        continue;
      }
      if (f !== owner && !friends.includes(f)) friends.push(f);
    }
    lists.set(owner, friends);
  }
  return { lists, unknown: [...unknown].sort() };
}
