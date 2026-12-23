import { Submit } from "@/components/submit-button";
import { ThemeToggle } from "@/components/theme-toggle";
import Link from "next/link";
import { logout } from "@/lib/actions";
import { requireAdmin } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireAdmin();
  return (
    <>
      <nav>
        <strong>IPO Split Matching</strong>
        <Link href="/">IPOs</Link>
        <Link href="/people">People &amp; PANs</Link>
        <Link href="/settings">Settings</Link>
        <span className="spacer" />
        <ThemeToggle />
        <form action={logout}>
          <Submit className="secondary">Sign out</Submit>
        </form>
      </nav>
      <div className="wrap">{children}</div>
    </>
  );
}
