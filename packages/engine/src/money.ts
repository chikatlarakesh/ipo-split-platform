/** All money is integer paise. Never use floats for amounts. */

export function parseRupees(input: string): number {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!m) throw new Error(`Invalid rupee amount: ${input}`);
  const paise = (m[2] ?? "").padEnd(2, "0");
  return Number(m[1]) * 100 + Number(paise);
}

export function formatPaise(paise: number): string {
  const neg = paise < 0;
  const a = Math.abs(paise);
  const rupees = String(Math.floor(a / 100));
  const p = String(a % 100).padStart(2, "0");
  let grouped = rupees;
  if (rupees.length > 3) {
    const last3 = rupees.slice(-3);
    const rest = rupees.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
    grouped = `${rest},${last3}`;
  }
  return `${neg ? "-" : ""}₹${grouped}.${p}`;
}

/** Split a lot into `k` slot amounts that sum EXACTLY to the lot; the remainder goes to the first slots. */
export function splitSlots(totalPaise: number, k: number): number[] {
  if (!Number.isInteger(totalPaise) || totalPaise < 0) throw new Error("totalPaise must be a non-negative integer");
  if (!Number.isInteger(k) || k < 1) throw new Error("k must be a positive integer");
  const base = Math.floor(totalPaise / k);
  const rem = totalPaise - base * k;
  return Array.from({ length: k }, (_, i) => base + (i < rem ? 1 : 0));
}

export function lotCostPaise(pricePaise: number, lotSize: number): number {
  return pricePaise * lotSize;
}
