"use client";

import { useState } from "react";
import { Searchable } from "./searchable";
import { Submit } from "./submit-button";

/** Add a person: optional own PAN (card number required when ticked) and friends, which become mutual. */
export function AddPersonForm({ people, action }: { people: { id: string; name: string }[]; action: (formData: FormData) => Promise<void> }) {
  const [hasPan, setHasPan] = useState(true);
  return (
    <form action={action} className="card stack">
      <div className="row" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end" }}>
        <label className="f">Name<input name="name" required /></label>
        <label className="f" style={{ gridAutoFlow: "column", alignItems: "center" }}>
          <input type="checkbox" name="hasPan" checked={hasPan} onChange={(e) => setHasPan(e.target.checked)} style={{ width: "auto" }} /> Has own PAN account
        </label>
        {hasPan && (
          <label className="f">
            PAN card number (required)
            <input
              name="panNumber"
              required
              placeholder="ABCDE1234F"
              maxLength={10}
              pattern="[A-Za-z]{5}[0-9]{4}[A-Za-z]"
              title="5 letters, 4 digits, 1 letter, like ABCDE1234F"
              autoComplete="off"
              style={{ textTransform: "uppercase" }}
            />
          </label>
        )}
        <Submit>Add person</Submit>
      </div>
      {people.length > 0 && (
        <div className="stack" style={{ gap: 4 }}>
          <span className="muted small">Close friends (optional). Friendships work both ways: they will list this person too.</span>
          <Searchable placeholder="Search friends…">
            <div className="friends">
              {people.map((o) => (
                <label key={o.id} data-search={o.name}>
                  <input type="checkbox" name="friend" value={o.id} /> {o.name}
                </label>
              ))}
            </div>
          </Searchable>
        </div>
      )}
    </form>
  );
}
