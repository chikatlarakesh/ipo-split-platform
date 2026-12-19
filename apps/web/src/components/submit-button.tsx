"use client";

import { useFormStatus } from "react-dom";

/** Submit button that shows a spinner and disables itself while its form's server action is running. */
export function Submit({
  children,
  className,
  disabled,
}: {
  children: React.ReactNode;
  className?: string;
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={disabled || pending} aria-busy={pending}>
      {pending && <span className="spinner" aria-hidden />}
      {children}
    </button>
  );
}
