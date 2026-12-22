import { createCipheriv, createDecipheriv, createHmac, randomBytes, scryptSync } from "node:crypto";
import { maskPan } from "@ipo/engine";

/**
 * PAN card numbers are sensitive. They are stored AES-256-GCM encrypted (column pans.pan_number_enc) and a keyed
 * hash (pans.pan_number_hash) is kept only to reject the same PAN being entered twice. The key comes from
 * PAN_ENCRYPTION_KEY, or AUTH_SECRET if that is not set. Changing the key makes stored PANs unreadable, so keep it.
 * The UI only ever shows a masked value (last 4 characters); nothing here is logged.
 */
function key(): Buffer {
  const s = process.env.PAN_ENCRYPTION_KEY || process.env.AUTH_SECRET;
  if (!s) throw new Error("PAN_ENCRYPTION_KEY or AUTH_SECRET must be set to store PAN card numbers");
  return scryptSync(s, "ipo-pan-v1", 32);
}

export function encryptPan(pan: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([c.update(pan, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), ct.toString("base64")].join(":");
}

export function decryptPan(stored: string): string | null {
  try {
    const [v, iv, tag, ct] = stored.split(":");
    if (v !== "v1") return null;
    const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
    d.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(ct, "base64")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export function panHash(pan: string): string {
  return createHmac("sha256", key()).update(`pan:${pan}`).digest("hex");
}

/** Masked display value, or null when no PAN is stored (or it cannot be decrypted). */
export function maskedFromStored(stored: string | null): string | null {
  if (!stored) return null;
  const p = decryptPan(stored);
  return p ? maskPan(p) : null;
}
