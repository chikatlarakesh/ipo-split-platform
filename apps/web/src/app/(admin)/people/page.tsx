import Link from "next/link";
import { AddPanForm } from "@/components/add-pan-form";
import { AddPersonForm } from "@/components/add-person-form";
import { ConfirmAction } from "@/components/confirm-dialog";
import { Searchable } from "@/components/searchable";
import { Submit } from "@/components/submit-button";
import { addPan, addPerson, deletePan, deletePerson, renamePan, renamePerson, saveFriends, updatePanNumber } from "@/lib/actions";
import { q } from "@/lib/db";
import { decryptPan } from "@/lib/pan";
import { matchingsReferencing } from "@/lib/refs";

interface PersonRow { id: string; name: string; friends: string[] }
interface PanRow { id: string; label: string; controller_id: string; is_self: boolean; pan_number_enc: string | null }

export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string; error?: string }>;
}) {
  const { p: selectedId, error } = await searchParams;
  const people = await q<PersonRow>("SELECT id, name, friends FROM people ORDER BY name");
  const pans = await q<PanRow>("SELECT id, label, controller_id, is_self, pan_number_enc FROM pans ORDER BY label");
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const selected = people.find((x) => x.id === selectedId);

  // What deleting the selected person would affect, shown in the confirmation dialog.
  let impact: { pans: string[]; friendLinks: number; ipos: string[]; drafts: number; locked: string[] } | null = null;
  if (selected) {
    const mine = pans.filter((x) => x.controller_id === selected.id);
    const refs = await matchingsReferencing([selected.id, ...mine.map((x) => x.id)]);
    const reqIpos = await q<{ name: string }>(
      "SELECT i.name FROM requests r JOIN ipos i ON i.id = r.ipo_id WHERE r.person_id=$1 AND r.splits > 0",
      [selected.id],
    );
    impact = {
      pans: mine.map((x) => x.label),
      friendLinks: new Set([...selected.friends, ...people.filter((o) => o.friends.includes(selected.id)).map((o) => o.id)]).size,
      ipos: reqIpos.map((r) => r.name),
      drafts: refs.filter((r) => r.status === "DRAFT").length,
      locked: [...new Set(refs.filter((r) => r.status === "LOCKED").map((r) => r.ipo_name))],
    };
  }

  return (
    <div className="stack">
      <h1>People &amp; PAN accounts</h1>
      <p className="muted">
        A PAN account is one possible IPO application. PAN card numbers are stored encrypted and shown here to the admin only.
        Friends are a preference used when forming groups, and friendships always work both ways.
      </p>

      {error && <div className="card" style={{ color: "var(--danger)" }}>{error}</div>}

      <AddPersonForm people={people.map((o) => ({ id: o.id, name: o.name }))} action={addPerson} />

      {people.length === 0 && <p className="muted">No people yet.</p>}

      {people.length > 0 && (
        <div className="card stack">
          <strong>Everyone ({people.length})</strong>
          <span className="muted small">Select a name to see and edit that person.</span>
          <Searchable placeholder="Search people…">
            <div className="friends">
              {people.map((o) => (
                <Link
                  key={o.id}
                  href={`/people?p=${o.id}`}
                  data-search={o.name}
                  className={o.id === selected?.id ? "chip chip-active" : "chip"}
                >
                  {o.name}
                </Link>
              ))}
            </div>
          </Searchable>
        </div>
      )}

      {!selected && people.length > 0 && <p className="muted">No one selected.</p>}

      {(selected ? [selected] : []).map((p) => {
        const mine = pans.filter((x) => x.controller_id === p.id);
        const hasOwn = mine.some((x) => x.is_self);
        const mutual = people.filter((o) => p.friends.includes(o.id));
        return (
          <section key={p.id} className="box stack">
            <div className="row" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
              <form action={renamePerson} className="row" style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <input type="hidden" name="personId" value={p.id} />
                <input name="name" defaultValue={p.name} required style={{ maxWidth: 220 }} />
                <Submit className="secondary">Rename</Submit>
              </form>
              <span style={{ flex: 1 }} />
              <ConfirmAction
                buttonLabel="Delete person"
                title={`Delete ${p.name}?`}
                confirmLabel="Delete person"
                action={deletePerson}
                fields={{ personId: p.id }}
                disabledReason={impact && impact.locked.length > 0 ? `Part of the locked matching of ${impact.locked.join(", ")}. Reopen it first.` : undefined}
              >
                <p style={{ marginTop: 0 }}>This cannot be undone. Deleting <b>{p.name}</b> will:</p>
                <ul>
                  <li>delete {impact?.pans.length ?? 0} PAN account(s){impact && impact.pans.length > 0 ? `: ${impact.pans.join(", ")}` : ""} (and any saved PAN card numbers);</li>
                  <li>remove {impact?.friendLinks ?? 0} friend link(s), so {p.name} disappears from other people&apos;s friend lists;</li>
                  <li>delete split requests in {impact?.ipos.length ?? 0} IPO(s){impact && impact.ipos.length > 0 ? `: ${impact.ipos.join(", ")}` : ""};</li>
                  <li>discard {impact?.drafts ?? 0} draft matching(s) that include them. They must be generated again.</li>
                </ul>
              </ConfirmAction>
            </div>
            <div>
              <span className="muted small">
                · {mine.length} PAN account{mine.length === 1 ? "" : "s"} · guaranteed minimum {mine.length * 4} splits at 4 per lot
              </span>
            </div>

            <div className="small">
              {mine.length === 0 ? (
                <span className="muted">No PAN accounts (contributor only).</span>
              ) : (
                <Searchable placeholder="Search PAN accounts…">
                  <div className="stack" style={{ gap: 6 }}>
                    {mine.map((x) => {
                      const full = x.pan_number_enc ? decryptPan(x.pan_number_enc) : null;
                      const masked = full;
                      return (
                        <div key={x.id} data-search={x.label} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                          <form action={renamePan} className="row" style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
                            <input type="hidden" name="panId" value={x.id} />
                            <input name="label" defaultValue={x.label} required style={{ maxWidth: 160 }} />
                            <span className="muted small">{x.is_self ? "(own)" : "(relation)"}</span>
                            <span className="muted small">{full ? <>PAN <b style={{ fontFamily: "ui-monospace, monospace", letterSpacing: 1 }}>{full}</b></> : x.pan_number_enc ? "PAN number unreadable (key changed)" : "no PAN number"}</span>
                            <Submit className="secondary">Save</Submit>
                          </form>
                          <form action={updatePanNumber} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                            <input type="hidden" name="panId" value={x.id} />
                            <input
                              name="panNumber"
                              placeholder={masked ? "New PAN number" : "PAN number"}
                              maxLength={10}
                              pattern="[A-Za-z]{5}[0-9]{4}[A-Za-z]"
                              title="5 letters, 4 digits, 1 letter, like ABCDE1234F"
                              autoComplete="off"
                              aria-label={`PAN card number for ${x.label}`}
                              style={{ width: 120, textTransform: "uppercase" }}
                            />
                            <Submit className="secondary">{masked ? "Replace PAN no." : "Add PAN no."}</Submit>
                          </form>
                          <ConfirmAction
                            buttonLabel="Delete"
                            title={`Delete PAN account "${x.label}"?`}
                            confirmLabel="Delete PAN account"
                            action={deletePan}
                            fields={{ panId: x.id }}
                          >
                            <p style={{ marginTop: 0 }}>
                              This deletes only this {x.is_self ? "own" : "relation"} PAN account{masked ? " and its saved PAN card number" : ""}.
                              {" "}<b>{p.name}</b> and their other accounts stay. It is removed from every IPO&apos;s available accounts, and draft
                              matchings that use it are discarded and must be generated again.
                            </p>
                          </ConfirmAction>
                        </div>
                      );
                    })}
                  </div>
                </Searchable>
              )}
            </div>

            <AddPanForm key={p.id} personId={p.id} personName={p.name} hasOwn={hasOwn} action={addPan} />

            <form action={saveFriends} className="stack">
              <input type="hidden" name="personId" value={p.id} />
              <div className="muted small">Close friends of {p.name} (two-way: ticking someone also adds {p.name} to their list):</div>
              {people.length < 2 ? (
                <span className="muted small">Add more people to pick friends.</span>
              ) : (
                <Searchable placeholder="Search friends…">
                  <div className="friends">
                    {people.filter((o) => o.id !== p.id).map((o) => (
                      <label key={o.id} data-search={o.name}>
                        <input type="checkbox" name="friend" value={o.id} defaultChecked={p.friends.includes(o.id)} /> {nameOf.get(o.id)}
                      </label>
                    ))}
                  </div>
                </Searchable>
              )}
              <div><Submit className="secondary">Save friends</Submit></div>
            </form>

            <div className="stack" style={{ gap: 6 }}>
              <div className="muted small">Mapped relations of {p.name} ({mutual.length})</div>
              {mutual.length === 0 ? (
                <span className="muted small">No friends mapped yet.</span>
              ) : (
                <Searchable placeholder="Search mapped relations…">
                  <div className="friends">
                    {mutual.map((o) => (
                      <Link key={o.id} href={`/people?p=${o.id}`} className="chip" data-search={o.name}>{o.name}</Link>
                    ))}
                  </div>
                </Searchable>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
