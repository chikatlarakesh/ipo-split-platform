"use client";

import { useRef, useState } from "react";
import { Submit } from "./submit-button";

/**
 * Add a PAN account for one person. A relation account's label starts as "<Name>_" (editable);
 * an own account is limited to one per person, so that option is disabled when they already have it.
 */
export function AddPanForm({
  personId,
  personName,
  hasOwn,
  action,
}: {
  personId: string;
  personName: string;
  hasOwn: boolean;
  action: (formData: FormData) => Promise<void>;
}) {
  const prefix = `${personName}_`;
  const [kind, setKind] = useState<"relation" | "self">("relation");
  const [label, setLabel] = useState(prefix);
  const labelRef = useRef<HTMLInputElement>(null);
  const changeKind = (k: "relation" | "self") => {
    setKind(k);
    setLabel(k === "relation" ? prefix : personName);
  };
  return (
    <form action={action} className="row">
      <input type="hidden" name="controllerId" value={personId} />
      <label className="f">Type
        <select name="kind" value={kind} onChange={(e) => changeKind(e.target.value as "relation" | "self")}>
          <option value="relation">Relation's account</option>
          <option value="self" disabled={hasOwn}>Own account{hasOwn ? " (already added)" : ""}</option>
        </select>
      </label>
      <label className="f">PAN label
        <input
          ref={labelRef}
          name="label"
          required
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onFocus={(e) => {
            const el = e.currentTarget;
            if (el.value === prefix) requestAnimationFrame(() => el.setSelectionRange(el.value.length, el.value.length));
          }}
        />
      </label>
      <label className="f">PAN card number{kind === "self" ? " (required)" : " (optional)"}
        <input
          name="panNumber"
          required={kind === "self"}
          placeholder="ABCDE1234F"
          maxLength={10}
          pattern="[A-Za-z]{5}[0-9]{4}[A-Za-z]"
          title="5 letters, 4 digits, 1 letter, like ABCDE1234F"
          autoComplete="off"
          style={{ textTransform: "uppercase" }}
        />
      </label>
      <Submit className="secondary">Add PAN account</Submit>
      {hasOwn && <span className="muted small">{personName} already has an own PAN account; only relation accounts can be added.</span>}
    </form>
  );
}
