import { Submit } from "@/components/submit-button";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { CopyLink } from "@/components/copy-link";
import { formatPaise, type EngineInput, type MatchingResult, type Transfer } from "@ipo/engine";
import { MatchingView } from "@/components/matching-view";
import { SwapTool } from "@/components/swap-tool";
import { ConfirmAction } from "@/components/confirm-dialog";
import { SplitsInput } from "@/components/splits-input";
import {
  deleteIpo,
  generateMatching,
  lockMatching,
  rearrangeMatching,
  reopenMatching,
  setPaymentPaid,
  setLotApplied,
  saveRequests,
  savePanAvailability,
  setGroupLeader,
  swapLots,
  updateIpoMeta,
  updateIpoPricing,
} from "@/lib/actions";
import { one, q } from "@/lib/db";
import { formatCrores } from "@/lib/format";
import { buildGroupMeta } from "@/lib/group-meta";
import { buildInput } from "@/lib/input";
import { transferKey } from "@/lib/messages";
import { describeInputChanges } from "@/lib/stale";

interface Ipo {
  id: string; name: string; abbr: string | null; price_paise: number; lot_size: number; splits_per_app: number; policy: string; share_token: string | null; issue_size_cr: number | null;
}
interface MatchingRow { id: string; version: number; status: string; result: MatchingResult; input: EngineInput; created_at: number; group_base: number }

export default async function IpoPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ swapError?: string; err?: string }>;
}) {
  const { id } = await params;
  const { swapError, err } = await searchParams;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const origin = `${h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https")}://${host}`;
  const ipo = await one<Ipo>("SELECT * FROM ipos WHERE id=$1", [id]);
  if (!ipo) notFound();

  const people = await q<{ id: string; name: string }>("SELECT id, name FROM people ORDER BY name");
  const pans = await q<{ id: string; label: string; controller_id: string; is_self: boolean }>(
    "SELECT id, label, controller_id, is_self FROM pans ORDER BY label",
  );
  const off = new Set((await q<{ pan_id: string }>("SELECT pan_id FROM ipo_pan_unavailable WHERE ipo_id=$1", [id])).map((r) => r.pan_id));
  const reqs = new Map(
    (await q<{ person_id: string; splits: number }>("SELECT person_id, splits FROM requests WHERE ipo_id=$1", [id])).map((r) => [r.person_id, r.splits]),
  );
  const matchings = await q<MatchingRow>(
    "SELECT id, version, status, result, input, created_at, group_base FROM matchings WHERE ipo_id=$1 ORDER BY version DESC",
    [id],
  );
  const locked = matchings.find((m) => m.status === "LOCKED");
  const shown = locked ?? matchings.find((m) => m.status === "DRAFT");
  const names = Object.fromEntries(people.map((p) => [p.id, p.name]));
  const panLabels = Object.fromEntries(pans.map((p) => [p.id, p.label]));

  const lot = ipo.price_paise * ipo.lot_size;
  const K = ipo.splits_per_app;
  const nameOf = (pid: string) => names[pid] ?? pid;
  const availPans = pans.filter((p) => !off.has(p.id));
  const totalRequested = [...reqs.values()].reduce((a, b) => a + b, 0);
  const abbr = ipo.abbr ?? "??";

  // Has anything the draft was built from changed since? (Locked matchings cannot change their inputs.)
  const staleChanges =
    shown?.status === "DRAFT" ? describeInputChanges(shown.input, await buildInput(id), shown.result, names, panLabels) : [];
  const paidKeys =
    shown?.status === "LOCKED"
      ? (await q<{ from_id: string; to_id: string; amount_paise: number }>("SELECT from_id, to_id, amount_paise FROM payment_status WHERE matching_id=$1", [shown.id])).map(
          (r) => `${r.from_id}|${r.to_id}|${r.amount_paise}`,
        )
      : [];

  const appliedPanIds =
    shown?.status === "LOCKED" ? (await q<{ pan_id: string }>("SELECT pan_id FROM lot_status WHERE matching_id=$1", [shown.id])).map((r) => r.pan_id) : [];

  const meta = shown
    ? buildGroupMeta(abbr, shown.group_base, shown.result, pans.map((p) => ({ id: p.id, controllerId: p.controller_id, isSelf: p.is_self })), names)
    : [];
  const editable = shown?.status === "DRAFT";
  const swapLotsList = shown
    ? shown.result.groups.flatMap((g, gi) =>
        g.apps.map((a, li) => ({
          panId: a.panId,
          title: `${meta[gi]?.code ?? g.id} · Lot ${li + 1} · ${panLabels[a.panId] ?? a.panId}`,
          members: a.slots.map((s) => ({ personId: s, name: nameOf(s) })),
        })),
      )
    : [];

  return (
    <div className="stack">
      <h1>
        {ipo.name} <span className="muted small">({abbr})</span>{" "}
        <span className={locked ? "badge locked" : "badge"}>{locked ? "Matching locked" : "Open"}</span>
        <span style={{ float: "right" }}>
          <ConfirmAction
            buttonLabel="Delete IPO"
            title={`Delete ${ipo.name}?`}
            confirmLabel="Delete IPO"
            action={deleteIpo}
            fields={{ ipoId: ipo.id }}
            askReason
          >
            <p style={{ marginTop: 0 }}>
              This permanently deletes <b>{ipo.name}</b> with its split requests, PAN availability and all matchings
              ({matchings.length} version{matchings.length === 1 ? "" : "s"}).
              {locked ? " Its matching is LOCKED and the public read-only link will stop working." : ""}
              {" "}People and PAN accounts are not affected. The reason, your username and the time are kept in a deletion record.
            </p>
          </ConfirmAction>
        </span>
      </h1>

      {err && <div className="card" style={{ color: "var(--danger)" }}>{err}</div>}

      <div className="cards">
        {ipo.issue_size_cr !== null && <div className="card"><div className="muted small">Issue size</div><div className="big">{formatCrores(ipo.issue_size_cr)}</div></div>}
        <div className="card"><div className="muted small">Issue price</div><div className="big">{formatPaise(ipo.price_paise)}</div></div>
        <div className="card"><div className="muted small">Lot ({ipo.lot_size} shares)</div><div className="big">{formatPaise(lot)}</div></div>
        <div className="card"><div className="muted small">Split (1 of {K})</div><div className="big">{formatPaise(Math.floor(lot / K))}</div>
          {lot % K ? <div className="muted small">remainder paise spread exactly</div> : null}</div>
        <div className="card"><div className="muted small">Capacity / demand</div><div className="big">{availPans.length * K} / {totalRequested}</div><div className="muted small">{availPans.length} PAN accounts available</div></div>
      </div>

      <div className="card small stack">
        {locked && ipo.share_token ? (
          <>
            <b>Read-only link for everyone in the group</b>
            <CopyLink url={`${origin}/s/${ipo.share_token}`} />
            <span className="muted">Works until you reopen this matching; reopening revokes it, and locking again creates a new link.</span>
          </>
        ) : (
          <span className="muted">No public link yet. Locking the matching creates a read-only link; reopening it revokes the link.</span>
        )}
      </div>

      <details className="card">
        <summary><b>Edit IPO details</b></summary>
        <form action={updateIpoMeta} className="row" style={{ marginTop: 10 }}>
          <input type="hidden" name="ipoId" value={ipo.id} />
          <label className="f">Company<input name="name" defaultValue={ipo.name} required /></label>
          <label className="f">Company code (2 to 4 letters)<input name="abbr" defaultValue={abbr} required pattern="[A-Za-z]{2,4}" /></label>
          <label className="f">Issue size (₹ Cr)<input name="issueSize" defaultValue={ipo.issue_size_cr ?? ""} placeholder="1957.50" inputMode="decimal" /></label>
          <Submit className="secondary">Save</Submit>
        </form>
        <form action={updateIpoPricing} className="row" style={{ marginTop: 10 }}>
          <input type="hidden" name="ipoId" value={ipo.id} />
          <label className="f">Issue price (₹)<input name="price" defaultValue={(ipo.price_paise / 100).toFixed(2)} required disabled={!!locked} /></label>
          <label className="f">Shares per lot<input type="number" name="lotSize" defaultValue={ipo.lot_size} min={1} required disabled={!!locked} /></label>
          <Submit className="secondary" disabled={!!locked}>Update amounts</Submit>
          <span className="muted small">Draft matchings are recalculated automatically. Locked ones must be reopened first.</span>
        </form>
      </details>

      <h2>1. PAN accounts available for this IPO</h2>
      <form action={savePanAvailability} className="card stack">
        <input type="hidden" name="ipoId" value={ipo.id} />
        {pans.length === 0 && <span className="muted">No PAN accounts yet. Add them under People &amp; PANs.</span>}
        <div className="friends">
          {pans.map((p) => (
            <label key={p.id}>
              <input type="checkbox" name="avail" value={p.id} defaultChecked={!off.has(p.id)} disabled={!!locked} />
              {p.label} <span className="muted small">(held by {nameOf(p.controller_id)}{p.is_self ? "" : ", relation"})</span>
            </label>
          ))}
        </div>
        <div><Submit className="secondary" disabled={!!locked}>Save availability</Submit></div>
      </form>

      <h2>2. Splits each person wants</h2>
      <form action={saveRequests} className="stack">
        <input type="hidden" name="ipoId" value={ipo.id} />
        <table>
          <thead>
            <tr><th>Person</th><th className="num">PANs</th><th className="num">Guaranteed</th><th className="num">Splits wanted</th><th className="num">Amount</th></tr>
          </thead>
          <tbody>
            {people.map((p) => {
              const n = availPans.filter((x) => x.controller_id === p.id).length;
              const want = reqs.get(p.id) ?? 0;
              return (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td className="num">{n}</td>
                  <td className="num">{n * K}</td>
                  <td className="num"><SplitsInput name={`splits_${p.id}`} defaultValue={String(reqs.has(p.id) ? (want || "") : (n * K || ""))} disabled={!!locked} /></td>
                  <td className="num">{formatPaise(Math.floor((lot * want) / K))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div><Submit className="secondary" disabled={!!locked}>Save requests</Submit></div>
      </form>

      <h2>3. Matching</h2>
      <form action={generateMatching} className="row">
        <input type="hidden" name="ipoId" value={ipo.id} />
        <Submit disabled={!!locked || totalRequested === 0}>{matchings.length ? "Re-run matching (new draft)" : "Generate matching"}</Submit>
        {shown?.status === "DRAFT" && (
          <Submit className="secondary" formAction={rearrangeMatching} title="Keep the current groups and move as few people as possible">
            Update with minimal changes
          </Submit>
        )}
        {matchings.length > 0 && (
          <span className="muted small">
            Versions: {matchings.map((m) => `v${m.version} ${m.status.toLowerCase()}`).join(" · ")}. Re-running replaces the current draft and discards hand edits.
          </span>
        )}
      </form>

      {shown?.status === "DRAFT" && staleChanges.length > 0 && (
        <div className="notes warn" role="alert" style={{ paddingLeft: 14 }}>
          <b>This draft is out of date.</b> Inputs changed since it was built, so it does not reflect them:
          <ul style={{ margin: "6px 0 6px 18px", padding: 0 }}>
            {staleChanges.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
          Use <b>Update with minimal changes</b> (keeps the groups, moves as few people as possible) or <b>Re-run matching</b> (builds new groups, discards hand edits).
          <form action={rearrangeMatching} style={{ marginTop: 8 }}>
            <input type="hidden" name="matchingId" value={shown.id} />
            <Submit>Update with minimal changes</Submit>
          </form>
        </div>
      )}

      {shown && (
        <>
          <div className="card row" style={{ justifyContent: "space-between" }}>
            <div>
              Showing <b>v{shown.version}</b> <span className={shown.status === "LOCKED" ? "badge locked" : "badge draft"}>{shown.status}</span>
              <span className="muted small"> · groups numbered from {String(shown.group_base).padStart(3, "0")} · a draft changes nothing until you lock it</span>
            </div>
            {shown.status === "DRAFT" && (
              <form action={lockMatching} className="row" style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <input type="hidden" name="matchingId" value={shown.id} />
                {staleChanges.length > 0 && (
                  <label className="small" style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <input type="checkbox" name="acknowledgeStale" style={{ width: "auto" }} /> lock anyway (ignore the changes above)
                  </label>
                )}
                <Submit>Approve &amp; lock</Submit>
              </form>
            )}
            {shown.status === "LOCKED" && (
              <div className="row" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <a href={`/ipos/${ipo.id}/pdf`} className="secondary" style={{ border: "1px solid var(--line)", borderRadius: 8, padding: "8px 14px", color: "var(--text)" }}>Export PDF</a>
              <form action={reopenMatching} className="row">
                <input type="hidden" name="matchingId" value={shown.id} />
                <input name="reason" placeholder="Reason for reopening" required minLength={5} />
                <Submit className="danger">Reopen to edit (audited)</Submit>
              </form>
              </div>
            )}
          </div>

          {swapError && <div className="card" style={{ color: "var(--danger)" }}>Swap not done: {swapError}</div>}
          {editable && <SwapTool matchingId={shown.id} lots={swapLotsList} action={swapLots} />}

          <MatchingView
            result={shown.result}
            names={names}
            panLabels={panLabels}
            meta={meta}
            ipoName={ipo.name}
            locked={shown.status === "LOCKED"}
            paidKeys={paidKeys}
            appliedPanIds={appliedPanIds}
            lotToggle={
              shown.status === "LOCKED"
                ? (panId: string, isApplied: boolean) => (
                    <form action={setLotApplied}>
                      <input type="hidden" name="matchingId" value={shown.id} />
                      <input type="hidden" name="panId" value={panId} />
                      <input type="hidden" name="applied" value={isApplied ? "0" : "1"} />
                      <Submit className="secondary small-btn">{isApplied ? "Mark not applied" : "Mark applied"}</Submit>
                    </form>
                  )
                : undefined
            }
            paymentToggle={
              shown.status === "LOCKED"
                ? (t: Transfer, isPaid: boolean) => (
                    <form action={setPaymentPaid}>
                      <input type="hidden" name="matchingId" value={shown.id} />
                      <input type="hidden" name="fromId" value={t.fromId} />
                      <input type="hidden" name="toId" value={t.toId} />
                      <input type="hidden" name="paid" value={isPaid ? "0" : "1"} />
                      <Submit className="secondary small-btn">{isPaid ? "Mark pending" : "Mark paid"}</Submit>
                    </form>
                  )
                : undefined
            }
            groupExtra={
              editable
                ? (gi, groupId) => (
                    <form action={setGroupLeader} className="row" style={{ marginTop: 10 }}>
                      <input type="hidden" name="matchingId" value={shown.id} />
                      <input type="hidden" name="groupId" value={groupId} />
                      <label className="f">
                        Change leader
                        <select name="personId" defaultValue={shown.result.groups[gi].leaderId}>
                          {shown.result.groups[gi].members.map((m) => (
                            <option key={m.personId} value={m.personId}>{nameOf(m.personId)}</option>
                          ))}
                        </select>
                      </label>
                      <Submit className="secondary">Set leader</Submit>
                    </form>
                  )
                : undefined
            }
          />
        </>
      )}
    </div>
  );
}
