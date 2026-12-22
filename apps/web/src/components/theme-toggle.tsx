"use client";

import { useEffect, useState } from "react";

/** Light/Dark switch. The choice is saved in localStorage and applied before first paint (see the script in the root layout). */
export function ThemeToggle() {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
  }, []);
  const flip = () => {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("theme", next);
    } catch {
      /* private mode: the choice just will not persist */
    }
    setTheme(next);
  };
  return (
    <button type="button" className="secondary" onClick={flip} aria-label="Switch between light and dark mode" title="Switch theme">
      {theme === "dark" ? "☀ Light" : "☾ Dark"}
    </button>
  );
}
