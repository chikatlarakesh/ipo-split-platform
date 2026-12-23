import { formatPaise, type MatchingResult, type Transfer } from "@ipo/engine";
import type { GroupMeta } from "./group-meta";

/** Plain-text lines for chat apps. WhatsApp shows *text* in bold. */

export function transferKey(t: Transfer): string {
  return `${t.fromId}|${t.toId}|${t.amountPaise}`;
}

/** Same wording as the page: PAN holders who invest nothing are asked for a UPI ID instead of being paid directly. */
export function transferLine(t: Transfer, n: (id: string) => string, investors: Set<string>): string {
  return investors.has(t.toId)
    ? `${n(t.fromId)} pays ${n(t.toId)} ${formatPaise(t.amountPaise)}`
    : `${n(t.fromId)} gives their UPI ID to ${n(t.toId)} for ${formatPaise(t.amountPaise)}.`;
}

interface Ctx {
  result: MatchingResult;
  names: Record<string, string>;
  panLabels: Record<string, string>;
  meta: GroupMeta[];
  ipoName: string;
  paidKeys: Set<string>;
  investors: Set<string>;
}

const nameFn = (names: Record<string, string>) => (id: string) => names[id] ?? id;

export function groupMessage(c: Ctx, gi: number): string {
  const g = c.result.groups[gi];
  const n = nameFn(c.names);
  const m = c.meta[gi];
  const lot = g.apps[0]?.slotAmountsPaise ?? [];
  const lotTotal = lot.reduce((s, x) => s + x, 0);
  const members = new Set(g.members.map((x) => x.personId));
  const lines: string[] = [
    `*${m ? `Group ${m.number} - ${m.code}` : g.id}*`,
    c.ipoName,
    `Leader: ${n(g.leaderId)}`,
    `Lot ${formatPaise(lotTotal)} · one split ${formatPaise(Math.floor(lotTotal / Math.max(1, lot.length)))}`,
    "",
    ...g.apps.map((a, i) => `Lot ${i + 1} · ${c.panLabels[a.panId] ?? a.panId}: ${a.slots.map(n).join(", ")}`),
    "",
    "*Payments involving this group*",
  ];
  const mine = c.result.settlement.transfers.filter((t) => members.has(t.fromId) || members.has(t.toId));
  if (mine.length === 0) lines.push("No payments needed.");
  for (const t of mine) lines.push(`• ${transferLine(t, n, c.investors)}${c.paidKeys.has(transferKey(t)) ? " ✅ paid" : ""}`);
  return lines.join("\n");
}

export function paymentsMessage(c: Ctx): string {
  const n = nameFn(c.names);
  const ts = c.result.settlement.transfers;
  const lines = [`*Payments to settle - ${c.ipoName}*`];
  if (ts.length === 0) lines.push("No payments needed: everyone is square.");
  ts.forEach((t, i) => lines.push(`${i + 1}. ${transferLine(t, n, c.investors)} ${c.paidKeys.has(transferKey(t)) ? "✅ paid" : "⏳ pending"}`));
  if (ts.length > 0) {
    const total = ts.reduce((s, t) => s + t.amountPaise, 0);
    const paid = ts.filter((t) => c.paidKeys.has(transferKey(t))).reduce((s, t) => s + t.amountPaise, 0);
    lines.push("", `Paid ${formatPaise(paid)} of ${formatPaise(total)}`);
  }
  return lines.join("\n");
}
