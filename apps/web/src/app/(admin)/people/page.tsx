import Link from "next/link";
import { Submit } from "@/components/submit-button";
import { addPan, addPerson, renamePan, renamePerson, saveFriends, syncFriendsFromFile } from "@/lib/actions";
import { q } from "@/lib/db";

interface PersonRow { id: string; name: string; friends: string[] }
interface PanRow { id: string; label: string; controller_id: string; is_self: boolean }

export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ synced?: string; unknown?: string; p?: string; error?: string }>;
}) {
  const { synced, unknown, p: selectedId, error } = await searchParams;
  const people = await q<PersonRow>("SELECT id, name, friends FROM people ORDER BY name");
  const pans = await q<PanRow>("SELECT id, label, controller_id, is_self FROM pans ORDER BY label");
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const selected = people.find((x) => x.id === selectedId);
  return (
    <div className="stack">
      <h1>People &amp; PAN accounts</h1>
      <p className="muted">
        A PAN account is one possible IPO application. Only a label is stored, never a PAN number. Friends are a
        preference used when forming groups, and each person's list is stored exactly as given.
      </p>

      {error && <div className="card" style={{ color: "#b42318" }}>{error}</div>}

      <form action={syncFriendsFromFile} className="card stack">
        <span className="small">
          Paste friend lists (one line per person, like <code>Name - {"{"}Friend, Friend{"}"}</code>) or upload a .txt file,
          then update. Names are matched ignoring upper/lower case, repeated friends are counted once, and a person listing themselves is ignored.
          {synced && <b> Updated {synced} lists.</b>}
          {unknown && <span style={{ color: "#b54708" }}> Not recognised: {unknown}</span>}
        </span>
        <textarea name="friendsText" rows={4} placeholder="Rakesh - {Sairam, Chakri}" />
        <div className="row">
          <input type="file" name="friendsFile" accept=".txt,text/plain" />
          <Submit className="secondary">Update friends</Submit>
        </div>
      </form>

      <form action={addPerson} className="card row">
        <label className="f">Name<input name="name" required /></label>
        <label className="f" style={{ gridAutoFlow: "column", alignItems: "center" }}>
          <input type="checkbox" name="hasPan" defaultChecked style={{ width: "auto" }} /> Has own PAN account
        </label>
        <Submit>Add person</Submit>
      </form>

      {people.length === 0 && <p className="muted">No people yet.</p>}

      {people.length > 0 && (
        <div className="card stack">
          <strong>Everyone ({people.length})</strong>
          <span className="muted small">Select a name to see and edit that person.</span>
          <div className="friends">
            {people.map((o) => (
              <Link
                key={o.id}
                href={`/people?p=${o.id}`}
                className="chip"
                style={o.id === selected?.id ? { background: "var(--brand)", color: "#fff" } : undefined}
              >
                {o.name}
              </Link>
            ))}
          </div>
        </div>
      )}

      {!selected && people.length > 0 && <p className="muted">No one selected.</p>}

      {(selected ? [selected] : []).map((p) => {
        const mine = pans.filter((x) => x.controller_id === p.id);
        return (
          <section key={p.id} className="box stack">
            <form action={renamePerson} className="row">
              <input type="hidden" name="personId" value={p.id} />
              <input name="name" defaultValue={p.name} required style={{ maxWidth: 220 }} />
              <Submit className="secondary">Rename</Submit>
            </form>
            <div>
              <span className="muted small">
                · {mine.length} PAN account{mine.length === 1 ? "" : "s"} · guaranteed minimum {mine.length * 4} splits at 4 per lot
              </span>
            </div>

            <div className="small">
              {mine.length === 0 ? (
                <span className="muted">No PAN accounts (contributor only).</span>
              ) : (
                mine.map((x) => (
                  <form key={x.id} action={renamePan} className="row" style={{ display: "inline-flex", marginRight: 8 }}>
                    <input type="hidden" name="panId" value={x.id} />
                    <input name="label" defaultValue={x.label} required style={{ maxWidth: 160 }} />
                    <span className="muted small">{x.is_self ? "(own)" : "(relation)"}</span>
                    <Submit className="secondary">Save</Submit>
                  </form>
                ))
              )}
            </div>

            <form action={addPan} className="row">
              <input type="hidden" name="controllerId" value={p.id} />
              <label className="f">PAN label<input name="label" required placeholder={`${p.name}'s sister`} /></label>
              <label className="f">Type
                <select name="kind" defaultValue="relation">
                  <option value="relation">Relation's account</option>
                  <option value="self">Own account</option>
                </select>
              </label>
              <Submit className="secondary">Add PAN account</Submit>
            </form>

            <form action={saveFriends} className="stack">
              <input type="hidden" name="personId" value={p.id} />
              <div className="muted small">Close friends of {p.name}:</div>
              <div className="friends">
                {people.filter((o) => o.id !== p.id).map((o) => (
                  <label key={o.id}>
                    <input type="checkbox" name="friend" value={o.id} defaultChecked={p.friends.includes(o.id)} /> {nameOf.get(o.id)}
                  </label>
                ))}
                {people.length < 2 && <span className="muted small">Add more people to pick friends.</span>}
              </div>
              <div><Submit className="secondary">Save friends</Submit></div>
            </form>
          </section>
        );
      })}
    </div>
  );
}
