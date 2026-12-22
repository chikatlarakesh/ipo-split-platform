import { Submit } from "@/components/submit-button";
import { changeAdminCredentials } from "@/lib/actions";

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
    </div>
  );
}
