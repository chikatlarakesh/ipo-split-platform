import { notFound } from "next/navigation";
import { formatPaise, type MatchingResult } from "@ipo/engine";
import { ThemeToggle } from "@/components/theme-toggle";
import { MatchingView } from "@/components/matching-view";
import { one, q } from "@/lib/db";
import { formatCrores } from "@/lib/format";
import { buildGroupMeta } from "@/lib/group-meta";

export const dynamic = "force-dynamic";

/** Public, read-only transparency page. Shows names, lots and amounts; never PAN numbers or bank details (none are stored). */
export default async function SharedIpo({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ipo = await one<{ id: string; name: string; abbr: string | null; issue_size_cr: number | null; price_paise: number; lot_size: number; splits_per_app: number }>(
    "SELECT id, name, abbr, issue_size_cr, price_paise, lot_size, splits_per_app FROM ipos WHERE share_token=$1",
    [token],
  );
  if (!ipo || token.length < 16) notFound(); // unknown or revoked link
  const m = await one<{ id: string; version: number; status: string; result: MatchingResult; group_base: number }>(
    `SELECT id, version, status, result, group_base FROM matchings
     WHERE ipo_id=$1 AND status='LOCKED' ORDER BY version DESC LIMIT 1`,
    [ipo.id],
  );
  const people = await q<{ id: string; name: string }>("SELECT id, name FROM people");
  const pans = await q<{ id: string; label: string; controller_id: string; is_self: boolean }>("SELECT id, label, controller_id, is_self FROM pans");
  const names = Object.fromEntries(people.map((p) => [p.id, p.name]));
  const panLabels = Object.fromEntries(pans.map((p) => [p.id, p.label]));
  const paid = m ? await q<{ from_id: string; to_id: string; amount_paise: number }>("SELECT from_id, to_id, amount_paise FROM payment_status WHERE matching_id=$1", [m.id]) : [];
  const appliedPanIds = m ? (await q<{ pan_id: string }>("SELECT pan_id FROM lot_status WHERE matching_id=$1", [m.id])).map((r) => r.pan_id) : [];
  const lot = ipo.price_paise * ipo.lot_size;
  const meta = m
    ? buildGroupMeta(ipo.abbr ?? "??", m.group_base, m.result, pans.map((p) => ({ id: p.id, controllerId: p.controller_id, isSelf: p.is_self })), names)
    : [];
  return (
    <div className="wrap stack">
      <div style={{ float: "right" }}><ThemeToggle /></div>
      <h1>{ipo.name}</h1>
      <div className="muted">
        {ipo.issue_size_cr !== null && <>Issue size {formatCrores(ipo.issue_size_cr)} · </>}Lot {formatPaise(lot)} · {ipo.splits_per_app} splits of {formatPaise(Math.floor(lot / ipo.splits_per_app))} each
      </div>
      {!m ? (
        <p className="muted">The arrangement has not been generated yet.</p>
      ) : (
        <>
          <div className="card">
            Arrangement v{m.version}{" "}
            <span className={m.status === "LOCKED" ? "badge locked" : "badge draft"}>
              {m.status === "LOCKED" ? "Final" : "Draft, may still change"}
            </span>
          </div>
          <MatchingView result={m.result} names={names} panLabels={panLabels} meta={meta} ipoName={ipo.name} locked appliedPanIds={appliedPanIds} paidKeys={paid.map((r) => `${r.from_id}|${r.to_id}|${r.amount_paise}`)} />
        </>
      )}
    </div>
  );
}
