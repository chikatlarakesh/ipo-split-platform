"use client";

import { useRef } from "react";
import { Submit } from "./submit-button";

/**
 * A button that opens a confirmation dialog before a destructive server action runs.
 * `children` explains the impact. With `askReason`, a reason (min 5 characters) must be typed first.
 */
export function ConfirmAction({
  buttonLabel,
  title,
  confirmLabel,
  action,
  fields,
  askReason,
  disabledReason,
  children,
}: {
  buttonLabel: string;
  title: string;
  confirmLabel: string;
  action: (formData: FormData) => Promise<void>;
  fields: Record<string, string>;
  askReason?: boolean;
  /** When set, the button is disabled and this text explains why. */
  disabledReason?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className="danger small-btn" onClick={() => ref.current?.showModal()} disabled={!!disabledReason} title={disabledReason}>
        {buttonLabel}
      </button>
      <dialog ref={ref} className="dialog" onClick={(e) => e.target === ref.current && ref.current?.close()}>
        <form action={action} className="stack">
          {Object.entries(fields).map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={v} />
          ))}
          <h3 style={{ margin: 0 }}>{title}</h3>
          <div className="small">{children}</div>
          {askReason && (
            <label className="f">
              Reason (required, at least 5 characters)
              <textarea name="reason" required minLength={5} rows={3} placeholder="Why is this being deleted?" />
            </label>
          )}
          <div className="row" style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
            <button type="button" className="secondary" onClick={() => ref.current?.close()}>Cancel</button>
            <Submit className="danger">{confirmLabel}</Submit>
          </div>
        </form>
      </dialog>
    </>
  );
}
