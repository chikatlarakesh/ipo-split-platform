import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Embedded PostgreSQL (PGlite) so the app runs locally with zero setup.
 * It speaks real Postgres SQL, so moving to a managed Postgres later only changes this file.
 * All timestamps are epoch milliseconds stored as double precision; money is integer paise.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS people (
  id text PRIMARY KEY,
  name text NOT NULL,
  friends jsonb NOT NULL DEFAULT '[]'::jsonb
);
CREATE TABLE IF NOT EXISTS pans (
  id text PRIMARY KEY,
  label text NOT NULL,
  controller_id text NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  is_self boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS ipos (
  id text PRIMARY KEY,
  name text NOT NULL,
  price_paise integer NOT NULL CHECK (price_paise >= 0),
  lot_size integer NOT NULL CHECK (lot_size > 0),
  splits_per_app integer NOT NULL CHECK (splits_per_app > 0),
  policy text NOT NULL DEFAULT 'ROUND_ROBIN',
  share_token text UNIQUE,
  created_at double precision NOT NULL
);
CREATE TABLE IF NOT EXISTS ipo_pan_unavailable (
  ipo_id text NOT NULL REFERENCES ipos(id) ON DELETE CASCADE,
  pan_id text NOT NULL REFERENCES pans(id) ON DELETE CASCADE,
  PRIMARY KEY (ipo_id, pan_id)
);
CREATE TABLE IF NOT EXISTS requests (
  ipo_id text NOT NULL REFERENCES ipos(id) ON DELETE CASCADE,
  person_id text NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  splits integer NOT NULL CHECK (splits >= 0),
  requested_at double precision NOT NULL,
  PRIMARY KEY (ipo_id, person_id)
);
CREATE TABLE IF NOT EXISTS matchings (
  id text PRIMARY KEY,
  ipo_id text NOT NULL REFERENCES ipos(id) ON DELETE CASCADE,
  version integer NOT NULL,
  status text NOT NULL CHECK (status IN ('DRAFT','LOCKED','SUPERSEDED')),
  input jsonb NOT NULL,
  result jsonb NOT NULL,
  created_at double precision NOT NULL,
  locked_at double precision,
  UNIQUE (ipo_id, version)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_locked_per_ipo ON matchings (ipo_id) WHERE status = 'LOCKED';
CREATE TABLE IF NOT EXISTS audit_log (
  id bigserial PRIMARY KEY,
  at double precision NOT NULL,
  action text NOT NULL,
  entity text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb
);
ALTER TABLE ipos ADD COLUMN IF NOT EXISTS abbr text;
CREATE UNIQUE INDEX IF NOT EXISTS ipos_abbr_unique ON ipos (upper(abbr));
ALTER TABLE matchings ADD COLUMN IF NOT EXISTS group_base integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS settings (
  key text PRIMARY KEY,
  value text NOT NULL
);
INSERT INTO settings (key, value) VALUES ('next_group_number', '10') ON CONFLICT (key) DO NOTHING;
CREATE TABLE IF NOT EXISTS admins (
  username text PRIMARY KEY,
  password_hash text NOT NULL,
  created_at double precision NOT NULL
);
ALTER TABLE ipos ADD COLUMN IF NOT EXISTS issue_size_cr double precision;
-- the public read-only link exists only while an IPO's matching is locked
ALTER TABLE ipos ALTER COLUMN share_token DROP NOT NULL;
UPDATE ipos SET share_token = NULL
  WHERE share_token IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM matchings m WHERE m.ipo_id = ipos.id AND m.status = 'LOCKED');
-- PAN card numbers are stored encrypted (never plain text); the hash only enforces uniqueness
ALTER TABLE pans ADD COLUMN IF NOT EXISTS pan_number_enc text;
ALTER TABLE pans ADD COLUMN IF NOT EXISTS pan_number_hash text;
CREATE UNIQUE INDEX IF NOT EXISTS pans_pan_number_hash_unique ON pans (pan_number_hash) WHERE pan_number_hash IS NOT NULL;
-- a person has at most one own PAN account (skipped if old data already breaks this; the app also checks)
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pans WHERE is_self GROUP BY controller_id HAVING count(*) > 1) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS pans_one_own_per_person ON pans (controller_id) WHERE is_self;
  END IF;
END $$;
-- which planned payments of a locked matching have been paid (a row = paid; the amount guards against stale rows)
CREATE TABLE IF NOT EXISTS payment_status (
  matching_id text NOT NULL REFERENCES matchings(id) ON DELETE CASCADE,
  from_id text NOT NULL,
  to_id text NOT NULL,
  amount_paise double precision NOT NULL,
  paid_at double precision NOT NULL,
  paid_by text NOT NULL,
  PRIMARY KEY (matching_id, from_id, to_id)
);
-- which lots of a locked matching have been applied on the broker side (a row = applied)
CREATE TABLE IF NOT EXISTS lot_status (
  matching_id text NOT NULL REFERENCES matchings(id) ON DELETE CASCADE,
  pan_id text NOT NULL,
  applied_at double precision NOT NULL,
  applied_by text NOT NULL,
  PRIMARY KEY (matching_id, pan_id)
);
-- permanent record of deleted IPOs
CREATE TABLE IF NOT EXISTS ipo_deletions (
  id bigserial PRIMARY KEY,
  ipo_id text NOT NULL,
  ipo_name text NOT NULL,
  abbr text,
  reason text NOT NULL,
  deleted_by text NOT NULL,
  deleted_at double precision NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb
);
`;

type Runner = { query: (sql: string, params: unknown[]) => Promise<{ rows: unknown[] }> };
const g = globalThis as unknown as { __ipoDb?: Promise<Runner> };

/**
 * DATABASE_URL set (hosted Postgres such as Neon)  -> real Postgres.
 * Otherwise                                         -> embedded PGlite files on disk (local use).
 */
async function init(): Promise<Runner> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { Pool } = await import("pg");
    const pool = new Pool({ connectionString: url, max: 3, ssl: { rejectUnauthorized: false } });
    await pool.query(SCHEMA);
    return pool as unknown as Runner;
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const dir = process.env.DB_DIR ?? "./data/pgdata";
  mkdirSync(dirname(dir), { recursive: true });
  const db = new PGlite(dir);
  await db.waitReady;
  await db.exec(SCHEMA);
  return db as unknown as Runner;
}

export function getDb(): Promise<Runner> {
  if (!g.__ipoDb) {
    g.__ipoDb = init().catch((e) => {
      g.__ipoDb = undefined; // don't cache a failed start
      throw e;
    });
  }
  return g.__ipoDb;
}

export async function q<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  const db = await getDb();
  const res = await db.query(sql, params);
  return res.rows as T[];
}
export async function one<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
  return (await q<T>(sql, params))[0];
}

export async function audit(action: string, entity: string, detail: unknown = {}): Promise<void> {
  await q("INSERT INTO audit_log (at, action, entity, detail) VALUES ($1,$2,$3,$4::jsonb)", [
    Date.now(),
    action,
    entity,
    JSON.stringify(detail),
  ]);
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
}
