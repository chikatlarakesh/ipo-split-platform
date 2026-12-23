"use client";

import { useRef, useState } from "react";

/**
 * Button for an existing form (linked by id) that asks first. The admin must type `word` before the form is sent.
 * The typed word is posted as `confirmText`, so the server can check it too.
 */
export function ConfirmFormButton({
  formId,
  buttonLabel,
  title,
  word,
  confirmLabel,
  children,
}: {
  formId: string;
  buttonLabel: string;
  title: string;
  word: string;
  confirmLabel: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button type="button" className="secondary" onClick={() => ref.current?.showModal()}>{buttonLabel}</button>
      <dialog ref={ref} className="dialog" onClick={(e) => e.target === ref.current && ref.current?.close()}>
        <div className="stack">
          <h3 style={{ margin: 0 }}>{title}</h3>
          <div className="small">{children}</div>
          <label className="f">
            Type {word} to confirm
            <input name="confirmText" form={formId} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          </label>
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
            <button type="button" className="secondary" onClick={() => ref.current?.close()}>Cancel</button>
            <button type="submit" form={formId} className="danger" disabled={typed !== word || busy} onClick={() => setTimeout(() => setBusy(true), 0)}>
              {busy && <span className="spinner" aria-hidden />}
              {confirmLabel}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
