/** Indian PAN card number helpers: 5 letters, 4 digits, 1 letter (e.g. ABCDE1234F). Pure, no storage here. */

const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

/** Trim, remove inner spaces and upper-case. */
export function normalizePan(input: string): string {
  return input.replace(/\s+/g, "").toUpperCase();
}

export function isValidPan(input: string): boolean {
  return PAN_RE.test(normalizePan(input));
}

/** Shows only the last 4 characters, e.g. XXXXXX234F. Never show a full PAN in the UI. */
export function maskPan(pan: string): string {
  const p = normalizePan(pan);
  return p.length <= 4 ? "XXXX" : `${"X".repeat(p.length - 4)}${p.slice(-4)}`;
}
