import type { ReactNode } from "react";
import { formatPaise, type MatchingResult } from "@ipo/engine";
import type { GroupMeta } from "@/lib/group-meta";

/**
 * Read-only presentation of a matching. Used by the admin page and the public share page.
 * Lots are named by their PAN account label (e.g. Rakesh_DE) so it is always clear which account a lot is.
 */
export function MatchingView({
  result,
  names,
  panLabels,
  meta,
  groupExtra,
}: {
  result: MatchingResult;
  names: Record<string, string>;
  /** PAN account id -> label (e.g. "Rakesh_DE") */
  panLabels: Record<string, string>;
  meta: GroupMeta[];
  /** Admin-only extras per group (leader picker), supplied by the admin page. */
  groupExtra?: (groupIndex: number, groupId: string) => ReactNode;
}) {
  const n = (id: string) => names[id] ?? id;
  const t = result.totals;
  /** People with at least one split in this matching. Everyone else is a non-investor (holds a PAN only). */
  const investors = new Set(result.contributions.filter((c) => c.splits > 0).map((c) => c.personId));
  return (
    <div className="stack">
      <div className="cards">
        <Stat label="Lots used" value={`${t.activeApps}`} sub={t.inactiveApps ? `${t.inactiveApps} not needed` : undefined} />
        <Stat label="Splits assigned" value={`${t.allocatedSplits} / ${t.requestedSplits}`} sub="assigned / requested" />
        <Stat label="Waitlisted" value={`${t.waitlistedSplits}`} sub={t.morePansNeeded ? `≈ ${t.morePansNeeded} more PAN(s) needed` : undefined} />
        <Stat label="Groups" value={`${result.groups.length}`} sub={result.edited ? "edited by hand" : undefined} />
      </div>

      {result.notes.length > 0 && (
        <ul className="notes">
          {result.notes.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
      )}

      <h3>Who gets how many splits</h3>
      <table>
        <thead>
          <tr>
            <th>Investor</th>
            <th className="num">Requested</th>
            <th className="num">Guaranteed</th>
            <th className="num">Assigned</th>
            <th className="num">Waitlisted</th>
            <th className="num">Contribution</th>
          </tr>
        </thead>
        <tbody>
          {result.allocation.map((r) => {
            const c = result.contributions.find((x) => x.personId === r.personId);
            return (
              <tr key={r.personId}>
                <td>{n(r.personId)}</td>
                <td className="num">{r.requested}</td>
                <td className="num">{r.guaranteed}</td>
                <td className="num">{r.allocated}</td>
                <td className="num">{r.waitlisted || ""}</td>
                <td className="num">{formatPaise(c?.amountPaise ?? 0)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <h3>Groups and lots</h3>
      <div className="groups">
        {result.groups.map((group, gi) => (
          <section key={group.id} className="group">
            <header>
              <strong>{meta[gi] ? `Group ${meta[gi].number} - ${meta[gi].code}` : group.id}</strong>
              <span className="muted">
                Leader: <b>{n(group.leaderId)}</b> · {group.apps.length} lots · {meta[gi]?.main ?? 0} main + {meta[gi]?.intermediate ?? 0} intermediate investors
              </span>
            </header>
            <div className="apps">
              {group.apps.map((lot, i) => (
                <div key={lot.panId} className="app">
                  <div className="small">
                    Lot {i + 1} · <b>{panLabels[lot.panId] ?? lot.panId}</b>
                  </div>
                  <div className="slots">
                    {lot.slots.map((s, k) => (
                      <span key={k} className={s === lot.controllerId ? "chip holder" : "chip"} title={formatPaise(lot.slotAmountsPaise[k])}>
                        {n(s)}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            {groupExtra?.(gi, group.id)}
          </section>
        ))}
      </div>

      <h3>Payments to settle (netted)</h3>
      {result.settlement.transfers.length === 0 ? (
        <p className="muted">No payments needed: everyone is square.</p>
      ) : (
        <ul className="transfers">
          {result.settlement.transfers.map((x, i) =>
            investors.has(x.toId) ? (
              <li key={i}>
                <b>{n(x.fromId)}</b> pays <b>{n(x.toId)}</b> {formatPaise(x.amountPaise)}
              </li>
            ) : (
              // Receiver holds a PAN but invests nothing: shown as "X gives their UPI ID to Y for ₹Z" (X pays, Y receives).
              <li key={i}>
                <b>{n(x.fromId)}</b> gives their UPI ID to <b>{n(x.toId)}</b> for {formatPaise(x.amountPaise)}.
              </li>
            ),
          )}
        </ul>
      )}
      {result.settlement.limitViolations.length > 0 && (
        <ul className="notes warn">
          {result.settlement.limitViolations.map((v, i) => (
            <li key={i}>Daily limit: {v.replace(/^(\S+):/, (_, id: string) => `${n(id)}:`)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card">
      <div className="muted small">{label}</div>
      <div className="big">{value}</div>
      {sub && <div className="muted small">{sub}</div>}
    </div>
  );
}
