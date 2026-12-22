import { Submit } from "@/components/submit-button";
import Link from "next/link";
import { formatPaise } from "@ipo/engine";
import { ConfirmAction } from "@/components/confirm-dialog";
import { createIpo, deleteIpo, loadDemoData, setNextGroupNumber } from "@/lib/actions";
import { one, q } from "@/lib/db";
import { formatCrores } from "@/lib/format";

interface IpoRow {
  id: string;
  name: string;
  price_paise: number;
  issue_size_cr: number | null;
  lot_size: number;
  splits_per_app: number;
  locked: boolean;
}

export default async function Dashboard() {
  const ipos = await q<IpoRow>(
    `SELECT i.id, i.name, i.price_paise, i.issue_size_cr, i.lot_size, i.splits_per_app,
            EXISTS (SELECT 1 FROM matchings m WHERE m.ipo_id = i.id AND m.status='LOCKED') AS locked
     FROM ipos i ORDER BY i.created_at DESC`,
  );
  const nextRow = await one<{ value: string }>("SELECT value FROM settings WHERE key='next_group_number'");
  const nextNum = Number(nextRow?.value ?? 10);
  return (
    <div className="stack">
      <h1>IPOs</h1>
      {ipos.length === 0 ? (
        <p className="muted">No IPOs yet. Add people and PAN accounts first, then create an IPO below.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>IPO</th>
              <th className="num">Issue size</th>
              <th className="num">Price</th>
              <th className="num">Lot size</th>
              <th className="num">Lot cost</th>
              <th className="num">Split cost</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {ipos.map((i) => {
              const lot = i.price_paise * i.lot_size;
              return (
                <tr key={i.id}>
                  <td><Link href={`/ipos/${i.id}`}>{i.name}</Link></td>
                  <td className="num">{i.issue_size_cr === null ? "" : formatCrores(i.issue_size_cr)}</td>
                  <td className="num">{formatPaise(i.price_paise)}</td>
                  <td className="num">{i.lot_size}</td>
                  <td className="num">{formatPaise(lot)}</td>
                  <td className="num">{formatPaise(Math.floor(lot / i.splits_per_app))}{lot % i.splits_per_app ? "+" : ""}</td>
                  <td><span className={i.locked ? "badge locked" : "badge"}>{i.locked ? "Locked" : "Open"}</span></td>
                  <td>
                    <ConfirmAction
                      buttonLabel="Delete"
                      title={`Delete ${i.name}?`}
                      confirmLabel="Delete IPO"
                      action={deleteIpo}
                      fields={{ ipoId: i.id }}
                      askReason
                    >
                      <p style={{ marginTop: 0 }}>
                        This permanently deletes <b>{i.name}</b> with its split requests, PAN availability and all matchings.
                        {i.locked ? " Its matching is LOCKED and the public link will stop working." : ""} People and PAN accounts are not affected.
                        The reason, your username and the time are kept in a deletion record.
                      </p>
                    </ConfirmAction>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <form action={loadDemoData} className="card stack">
        <span className="muted small">
          Loads a whole group at once (people, PAN accounts, requests, friends). This erases all current data.
          Upload your own group file and friends file, or leave both empty to use the private files on this
          machine (or the fictional example if there are none).
        </span>
        <div className="row">
          <label className="f">Group file (.json)<input type="file" name="groupFile" accept=".json,application/json" /></label>
          <label className="f">Friends file (.txt)<input type="file" name="friendsFile" accept=".txt,text/plain" /></label>
          <Submit className="secondary">Replace all data</Submit>
        </div>
      </form>

      <form action={setNextGroupNumber} className="card row">
        <label className="f">Next group number (remembered across IPOs)
          <input type="number" name="next" min={1} max={999} defaultValue={nextNum} required />
        </label>
        <Submit className="secondary">Save</Submit>
      </form>

      <h2>Create an IPO</h2>
      <form action={createIpo} className="card row">
        <label className="f">Company<input name="name" required placeholder="e.g. Carlsberg India" /></label>
        <label className="f">Company code (2 to 4 letters)<input name="abbr" placeholder="CB" pattern="[A-Za-z]{2,4}" /></label>
        <label className="f">Issue size (₹ Cr, optional)<input name="issueSize" placeholder="1957.50" inputMode="decimal" /></label>
        <label className="f">Issue price (₹)<input name="price" required placeholder="425.00" inputMode="decimal" /></label>
        <label className="f">Shares per lot<input type="number" name="lotSize" required min={1} defaultValue={35} /></label>
        <label className="f">Splits per lot<input type="number" name="splitsPerApp" required min={1} defaultValue={4} /></label>
        <label className="f">If demand exceeds capacity
          <select name="policy" defaultValue="ROUND_ROBIN">
            <option value="ROUND_ROBIN">Round-robin (fair)</option>
            <option value="FCFS">First come, first served</option>
            <option value="PROPORTIONAL">Proportional</option>
          </select>
        </label>
        <Submit>Create IPO</Submit>
      </form>
    </div>
  );
}
