"use client";

import { useRef } from "react";

/**
 * Small search box that filters the items inside it as you type (case-insensitive).
 * Items opt in with a `data-search="text"` attribute. Items are only hidden, never removed, so form fields inside
 * them (such as friend checkboxes) keep their values and are still submitted.
 */
export function Searchable({ placeholder, children }: { placeholder: string; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const filter = (value: string) => {
    const v = value.trim().toLowerCase();
    box.current?.querySelectorAll<HTMLElement>("[data-search]").forEach((el) => {
      el.style.display = !v || (el.dataset.search ?? "").toLowerCase().includes(v) ? "" : "none";
    });
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <input
        type="search"
        className="compact-search"
        placeholder={placeholder}
        aria-label={placeholder}
        onInput={(e) => filter(e.currentTarget.value)}
        onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
      />
      <div ref={box}>{children}</div>
    </div>
  );
}
