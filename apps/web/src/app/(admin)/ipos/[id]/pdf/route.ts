import { type MatchingResult } from "@ipo/engine";
import { requireAdmin } from "@/lib/auth";
import { one, q } from "@/lib/db";
import { buildGroupMeta } from "@/lib/group-meta";
import { buildPdf } from "@/lib/pdf";

export const dynamic = "force-dynamic";

/** Downloads the final (locked) arrangement of one IPO as a PDF. Admin only. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await params;
  const ipo = await one<{ name: string; abbr: string | null; issue_size_cr: number | null; price_paise: number; lot_size: number; splits_per_app: number }>(
    "SELECT name, abbr, issue_size_cr, price_paise, lot_size, splits_per_app FROM ipos WHERE id=$1",
    [id],
  );
  if (!ipo) return new Response("IPO not found", { status: 404 });
  const m = await one<{ id: string; version: number; locked_at: number | null; group_base: number; result: MatchingResult }>(
    "SELECT id, version, locked_at, group_base, result FROM matchings WHERE ipo_id=$1 AND status='LOCKED' ORDER BY version DESC LIMIT 1",
    [id],
  );
  if (!m) return new Response("Only a locked matching can be exported. Approve and lock it first.", { status: 409 });

  const people = await q<{ id: string; name: string }>("SELECT id, name FROM people");
  const pans = await q<{ id: string; label: string; controller_id: string; is_self: boolean }>("SELECT id, label, controller_id, is_self FROM pans");
  const names = Object.fromEntries(people.map((p) => [p.id, p.name]));
  const panLabels = Object.fromEntries(pans.map((p) => [p.id, p.label]));
  const paid = await q<{ from_id: string; to_id: string; amount_paise: number }>("SELECT from_id, to_id, amount_paise FROM payment_status WHERE matching_id=$1", [m.id]);
  const abbr = ipo.abbr ?? "IPO";
  const meta = buildGroupMeta(abbr, m.group_base, m.result, pans.map((p) => ({ id: p.id, controllerId: p.controller_id, isSelf: p.is_self })), names);

  const pdf = await buildPdf({
    ipoName: ipo.name,
    abbr,
    issueSizeCr: ipo.issue_size_cr,
    pricePaise: ipo.price_paise,
    lotSize: ipo.lot_size,
    splitsPerApp: ipo.splits_per_app,
    version: m.version,
    lockedAt: m.locked_at,
    result: m.result,
    names,
    panLabels,
    meta,
    paidKeys: new Set(paid.map((p) => `${p.from_id}|${p.to_id}|${p.amount_paise}`)),
  });
  const file = `${abbr.replace(/[^A-Za-z0-9]/g, "")}-final-v${m.version}.pdf`;
  return new Response(new Uint8Array(pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${file}"`, "Cache-Control": "no-store" },
  });
}
