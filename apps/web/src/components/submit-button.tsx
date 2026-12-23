"use client";

import { useFormStatus } from "react-dom";

/** Submit button that shows a spinner and disables itself while its form's server action is running. */
export function Submit({
  children,
  className,
  disabled,
  formAction,
  title,
}: {
  children: React.ReactNode;
  className?: string;
  disabled?: boolean;
  /** Send the form to a different server action than the form's own. */
  formAction?: (formData: FormData) => void | Promise<void>;
  title?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={disabled || pending} aria-busy={pending} formAction={formAction} title={title}>
      {pending && <span className="spinner" aria-hidden />}
      {children}
    </button>
  );
}
