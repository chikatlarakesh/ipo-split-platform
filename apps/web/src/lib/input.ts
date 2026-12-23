import type { EngineInput, ShortagePolicy } from "@ipo/engine";
import { one, q } from "./db";

/**
 * Builds the engine input for an IPO from the database.
 * Kept out of the server-actions file on purpose: every export there becomes a public endpoint.
 */
export async function buildInput(ipoId: string): Promise<EngineInput> {
  const ipo = await one<{
    price_paise: number;
    lot_size: number;
    splits_per_app: number;
    policy: ShortagePolicy;
  }>("SELECT price_paise, lot_size, splits_per_app, policy FROM ipos WHERE id=$1", [ipoId]);
  if (!ipo) throw new Error("IPO not found");
  const people = await q<{ id: string; name: string; friends: string[] }>("SELECT id, name, friends FROM people ORDER BY id");
  const pans = await q<{ id: string; label: string; controller_id: string; is_self: boolean }>(
    "SELECT id, label, controller_id, is_self FROM pans ORDER BY id",
  );
  const off = new Set(
    (await q<{ pan_id: string }>("SELECT pan_id FROM ipo_pan_unavailable WHERE ipo_id=$1", [ipoId])).map((r) => r.pan_id),
  );
  const reqs = await q<{ person_id: string; splits: number; requested_at: number }>(
    "SELECT person_id, splits, requested_at FROM requests WHERE ipo_id=$1 ORDER BY requested_at, person_id",
    [ipoId],
  );
  return {
    splitsPerApp: ipo.splits_per_app,
    lotPaise: ipo.price_paise * ipo.lot_size,
    shortagePolicy: ipo.policy,
    people: people.map((p) => ({ id: p.id, name: p.name, friends: p.friends })),
    pans: pans.map((p) => ({
      id: p.id,
      label: p.label,
      controllerId: p.controller_id,
      isSelf: p.is_self,
      available: !off.has(p.id),
    })),
    requests: reqs.filter((r) => r.splits > 0).map((r) => ({ personId: r.person_id, splits: r.splits, requestedAt: r.requested_at })),
  };
}
