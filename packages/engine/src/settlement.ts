import type { PaymentLimits, Transfer } from "./types";

export interface AppRef {
  controllerId: string;
  members: string[];
}

/**
 * Net money position per person, in paise.
 * Model: the controller of an application funds the whole lot; every other member of that application
 * owes the controller their slot amount. Slot amounts follow members sorted by id (deterministic remainder rule).
 * Positive = is owed money, negative = owes money. Always sums to zero.
 */
export function computeBalances(apps: AppRef[], slotAmounts: number[]): Map<string, number> {
  const bal = new Map<string, number>();
  const add = (id: string, v: number) => bal.set(id, (bal.get(id) ?? 0) + v);
  for (const app of apps) {
    const members = [...app.members].sort();
    members.forEach((m, idx) => {
      if (m === app.controllerId) return;
      const amt = slotAmounts[idx];
      add(m, -amt);
      add(app.controllerId, amt);
    });
  }
  for (const [k, v] of [...bal]) if (v === 0) bal.delete(k);
  return bal;
}

/**
 * Few payments that settle every balance. Exact matches first (one payment clears both sides),
 * then largest debtor → largest creditor. Greedy, so not provably minimal, but never more than n−1 payments.
 */
export function planTransfers(balances: Map<string, number>): Transfer[] {
  const cred: { id: string; amt: number }[] = [];
  const debt: { id: string; amt: number }[] = [];
  for (const [id, v] of balances) {
    if (v > 0) cred.push({ id, amt: v });
    else if (v < 0) debt.push({ id, amt: -v });
  }
  const byAmt = (a: { id: string; amt: number }, b: { id: string; amt: number }) =>
    b.amt - a.amt || a.id.localeCompare(b.id);
  cred.sort(byAmt);
  debt.sort(byAmt);
  const out: Transfer[] = [];
  for (const d of debt) {
    const i = cred.findIndex((c) => c.amt === d.amt);
    if (i >= 0) {
      out.push({ fromId: d.id, toId: cred[i].id, amountPaise: d.amt });
      cred.splice(i, 1);
      d.amt = 0;
    }
  }
  let rest = debt.filter((d) => d.amt > 0);
  while (rest.length > 0 && cred.length > 0) {
    rest.sort(byAmt);
    cred.sort(byAmt);
    const d = rest[0];
    const c = cred[0];
    const x = Math.min(d.amt, c.amt);
    out.push({ fromId: d.id, toId: c.id, amountPaise: x });
    d.amt -= x;
    c.amt -= x;
    if (c.amt === 0) cred.shift();
    rest = rest.filter((r) => r.amt > 0);
  }
  return out;
}

export const DEFAULT_LIMITS: PaymentLimits = {
  maxPaisePerDay: 10_000_000, // ₹1,00,000
  maxTransactionsPerDay: 20,
};

/** People whose planned outgoing payments exceed a daily limit. */
export function limitViolations(transfers: Transfer[], limits: PaymentLimits): string[] {
  const sent = new Map<string, { n: number; paise: number }>();
  for (const t of transfers) {
    const s = sent.get(t.fromId) ?? { n: 0, paise: 0 };
    s.n += 1;
    s.paise += t.amountPaise;
    sent.set(t.fromId, s);
  }
  const out: string[] = [];
  for (const [id, s] of [...sent].sort(([a], [b]) => a.localeCompare(b))) {
    if (s.n > limits.maxTransactionsPerDay) out.push(`${id}: ${s.n} payments exceeds ${limits.maxTransactionsPerDay}/day`);
    if (s.paise > limits.maxPaisePerDay) out.push(`${id}: amount exceeds daily limit`);
  }
  return out;
}
