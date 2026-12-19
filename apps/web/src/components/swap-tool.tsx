"use client";

import { Submit } from "@/components/submit-button";
import { useState } from "react";

export interface SwapLot {
  panId: string;
  /** e.g. "IPO-CB-SU13010 · Lot 2 · Rakesh_DE" */
  title: string;
  members: { personId: string; name: string }[];
}

/**
 * Admin tool: pick a person in one lot and a person in another lot (same group or a different group) and swap them.
 * The server re-checks everything and recomputes members, contributions and payments.
 */
export function SwapTool({
  matchingId,
  lots,
  action,
}: {
  matchingId: string;
  lots: SwapLot[];
  action: (formData: FormData) => Promise<void>;
}) {
  const [aPan, setAPan] = useState("");
  const [aPerson, setAPerson] = useState("");
  const [bPan, setBPan] = useState("");
  const [bPerson, setBPerson] = useState("");
  const lotA = lots.find((l) => l.panId === aPan);
  const lotB = lots.find((l) => l.panId === bPan);
  const ready = aPan && aPerson && bPan && bPerson && aPan !== bPan;

  const lotSelect = (value: string, set: (v: string) => void, reset: () => void) => (
    <select
      value={value}
      onChange={(e) => {
        set(e.target.value);
        reset();
      }}
    >
      <option value="">Choose a lot…</option>
      {lots.map((l) => (
        <option key={l.panId} value={l.panId}>
          {l.title}
        </option>
      ))}
    </select>
  );

  return (
    <form action={action} className="card stack">
      <strong>Swap two people between lots</strong>
      <div className="muted small">
        Works inside a group or across groups. Each person keeps their number of splits; names, contributions and payments update automatically.
      </div>
      <input type="hidden" name="matchingId" value={matchingId} />
      <input type="hidden" name="aPan" value={aPan} />
      <input type="hidden" name="aPerson" value={aPerson} />
      <input type="hidden" name="bPan" value={bPan} />
      <input type="hidden" name="bPerson" value={bPerson} />
      <div className="row" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        {lotSelect(aPan, setAPan, () => setAPerson(""))}
        <select value={aPerson} onChange={(e) => setAPerson(e.target.value)} disabled={!lotA}>
          <option value="">Person…</option>
          {lotA?.members.map((m) => (
            <option key={m.personId} value={m.personId}>
              {m.name}
            </option>
          ))}
        </select>
        <span className="muted">⇄</span>
        {lotSelect(bPan, setBPan, () => setBPerson(""))}
        <select value={bPerson} onChange={(e) => setBPerson(e.target.value)} disabled={!lotB}>
          <option value="">Person…</option>
          {lotB?.members.map((m) => (
            <option key={m.personId} value={m.personId}>
              {m.name}
            </option>
          ))}
        </select>
        <Submit disabled={!ready}>
          Swap
        </Submit>
      </div>
      <label className="small" style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <input type="checkbox" name="allowOver" style={{ width: "auto" }} /> allow more people than the group limit
      </label>
    </form>
  );
}
