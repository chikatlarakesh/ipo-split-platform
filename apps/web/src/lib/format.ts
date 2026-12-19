/** Issue size is shown in crores: 1 crore = 10,000,000 rupees. */
export function formatCrores(cr: number | null | undefined): string {
  if (cr === null || cr === undefined) return "";
  return `₹${Number(cr).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Cr`;
}

/** "1,957.5", "1957.50 Cr", "₹ 1957" -> number; empty -> null. Throws on anything else. */
export function parseCrores(input: string): number | null {
  const s = input.replace(/[₹,\s]/g, "").replace(/cr(ore)?s?\.?$/i, "");
  if (!s) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new Error("Issue size must be a number of crores, like 1957.50");
  const n = Number(s);
  if (!(n > 0)) throw new Error("Issue size must be more than zero");
  return n;
}
