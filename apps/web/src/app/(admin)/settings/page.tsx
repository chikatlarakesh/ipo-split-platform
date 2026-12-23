import { ConfirmFormButton } from "@/components/confirm-form-button";
import { Submit } from "@/components/submit-button";
import { changeAdminCredentials, loadDemoData } from "@/lib/actions";

export default async function Settings({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { ok, error } = await searchParams;
  return (
    <div className="stack">
      <h1>Admin settings</h1>
      <p className="muted">There is a single admin account. Change its username or password here.</p>
      {ok && <div className="card" style={{ color: "var(--ok)" }}>Saved. Your new login is active.</div>}
      {error && <div className="card" style={{ color: "var(--danger)" }}>{error}</div>}
      <form action={changeAdminCredentials} className="card stack" style={{ maxWidth: 420 }}>
        <label className="f">Current password<input type="password" name="currentPassword" required autoComplete="current-password" /></label>
        <label className="f">New username<input name="newUsername" required defaultValue="admin" autoComplete="username" /></label>
        <label className="f">New password (min 8 characters)<input type="password" name="newPassword" required minLength={8} autoComplete="new-password" /></label>
        <div><Submit>Save credentials</Submit></div>
      </form>

      <form id="replace-all-form" action={loadDemoData} className="card stack">
        <span className="muted small">
          Loads a whole group at once (people, PAN accounts, requests, friends). This erases all current data.
          Upload your own group file and friends file, or leave both empty to use the private files on this
          machine (or the fictional example if there are none).
        </span>
        <div className="row">
          <label className="f">Group file (.json)<input type="file" name="groupFile" accept=".json,application/json" /></label>
          <label className="f">Friends file (.txt)<input type="file" name="friendsFile" accept=".txt,text/plain" /></label>
          <ConfirmFormButton
            formId="replace-all-form"
            buttonLabel="Replace all data"
            title="Replace all data?"
            word="REPLACE"
            confirmLabel="Erase everything and load"
          >
            <p style={{ marginTop: 0 }}>
              This <b>permanently erases</b> all people, PAN accounts (and saved PAN card numbers), friend lists, IPOs, requests and
              matchings, then loads the group from the files above (or the example group if none are chosen). It cannot be undone.
            </p>
          </ConfirmFormButton>
        </div>
      </form>
    </div>
  );
}
