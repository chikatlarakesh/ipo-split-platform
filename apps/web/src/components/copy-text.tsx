"use client";

import { useState } from "react";

/** Copies ready-made text (for WhatsApp etc.) to the clipboard. */
export function CopyText({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // Clipboard API blocked (plain http, old browser): fall back to a temporary text box.
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      }
      ta.remove();
    }
    setDone(ok ? "copied" : "failed");
    setTimeout(() => setDone("idle"), 2000);
  };
  return (
    <button type="button" className="secondary small-btn" onClick={copy} title="Copy a message you can paste into WhatsApp">
      {done === "copied" ? "Copied ✓" : done === "failed" ? "Copy failed" : label}
    </button>
  );
}
