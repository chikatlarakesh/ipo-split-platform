import { Submit } from "@/components/submit-button";
import { ThemeToggle } from "@/components/theme-toggle";
import { login } from "@/lib/actions";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <div className="wrap" style={{ maxWidth: 380, paddingTop: 80 }}>
      <div style={{ float: "right" }}><ThemeToggle /></div>
      <h1>Admin sign in</h1>
      <form action={login} className="card stack">
        <label className="f">
          Username
          <input name="username" required autoFocus autoComplete="username" />
        </label>
        <label className="f">
          Password
          <input type="password" name="password" required autoComplete="current-password" />
        </label>
        {error && <div className="muted" style={{ color: "var(--danger)" }}>Wrong username or password.</div>}
        <Submit>Sign in</Submit>
      </form>
    </div>
  );
}
