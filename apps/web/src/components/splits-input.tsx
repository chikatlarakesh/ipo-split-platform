"use client";

/** Digits-only splits field: no spinner, the mouse wheel cannot change it, pasted letters are dropped. */
export function SplitsInput({ name, defaultValue, disabled }: { name: string; defaultValue: string; disabled?: boolean }) {
  return (
    <input
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      autoComplete="off"
      name={name}
      defaultValue={defaultValue}
      disabled={disabled}
      onWheel={(e) => e.currentTarget.blur()}
      onInput={(e) => {
        const el = e.currentTarget;
        const clean = el.value.replace(/\D+/g, "");
        if (clean !== el.value) el.value = clean;
      }}
      style={{ width: 90, textAlign: "right" }}
    />
  );
}
