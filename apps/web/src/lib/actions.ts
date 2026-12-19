"use server";

import { readFile } from "node:fs/promises";
import path from "node:path";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { recompute, runMatching, parseFriends, parseRupees, setLeader, swapSlots, type EngineInput, type MatchingResult, type ShortagePolicy } from "@ipo/engine";
import { parseCrores } from "./format";
import { changeCredentials, checkLogin, endSession, requireAdmin, startSession } from "./auth";
import { audit, newId, one, q } from "./db";

const POLICIES: ShortagePolicy[] = ["ROUND_ROBIN", "FCFS", "PROPORTIONAL"];

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const int = (f: FormData, k: string) => {
  const n = Number(str(f, k));
  if (!Number.isInteger(n)) throw new Error(`${k} must be a whole number`);
  return n;
};

// ---------- session ----------
export async function login(formData: FormData): Promise<void> {
  const username = str(formData, "username");
  if (!(await checkLogin(username, String(formData.get("password") ?? "")))) redirect("/login?error=1");
  await startSession(username);
  redirect("/");
}

export async function logout(): Promise<void> {
  await endSession();
  redirect("/login");
}

// ---------- people & PAN accounts ----------
export async function addPerson(formData: FormData): Promise<void> {
  await requireAdmin();
  const name = str(formData, "name");
  if (!name) throw new Error("Name is required");
  if (await one("SELECT 1 FROM people WHERE lower(trim(name))=lower($1)", [name])) redirect(`/people?error=${encodeURIComponent(`"${name}" already exists`)}`);
  const id = newId("p");
  await q("INSERT INTO people (id, name) VALUES ($1,$2)", [id, name]);
  if (formData.get("hasPan") === "on") {
    await q("INSERT INTO pans (id, label, controller_id, is_self) VALUES ($1,$2,$3,true)", [newId("pan"), name, id]);
  }
  await audit("person.add", id, { name });
  revalidatePath("/people");
  redirect(`/people?p=${id}`);
}

export async function addPan(formData: FormData): Promise<void> {
  await requireAdmin();
  const controllerId = str(formData, "controllerId");
  const label = str(formData, "label");
  const isSelf = str(formData, "kind") === "self";
  if (!label) throw new Error("Label is required");
  if (await one("SELECT 1 FROM pans WHERE lower(trim(label))=lower($1)", [label])) redirect(`/people?p=${controllerId}&error=${encodeURIComponent(`PAN label "${label}" already exists`)}`);
  const id = newId("pan");
  await q("INSERT INTO pans (id, label, controller_id, is_self) VALUES ($1,$2,$3,$4)", [id, label, controllerId, isSelf]);
  await audit("pan.add", id, { label, controllerId, isSelf });
  revalidatePath("/people");
}

export async function saveFriends(formData: FormData): Promise<void> {
  await requireAdmin();
  const personId = str(formData, "personId");
  const friends = formData.getAll("friend").map(String).filter((f) => f !== personId);
  await q("UPDATE people SET friends = $2::jsonb WHERE id = $1", [personId, JSON.stringify(friends)]);
  await audit("friends.save", personId, { friends });
  revalidatePath("/people");
}

// ---------- IPOs ----------
export async function createIpo(formData: FormData): Promise<void> {
  await requireAdmin();
  const name = str(formData, "name");
  if (!name) throw new Error("IPO name is required");
  const price = parseRupees(str(formData, "price"));
  const lotSize = int(formData, "lotSize");
  const splits = int(formData, "splitsPerApp");
  const policy = str(formData, "policy") as ShortagePolicy;
  if (!POLICIES.includes(policy)) throw new Error("Invalid shortage policy");
  const abbr = (str(formData, "abbr") || name.replace(/[^A-Za-z]/g, "").slice(0, 2)).toUpperCase();
  await assertAbbr(abbr, "");
  const issueSizeCr = parseCrores(str(formData, "issueSize"));
  const id = newId("ipo");
  await q(
    "INSERT INTO ipos (id, name, abbr, price_paise, lot_size, splits_per_app, policy, issue_size_cr, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    [id, name, abbr, price, lotSize, splits, policy, issueSizeCr, Date.now()],
  );
  await audit("ipo.create", id, { name, abbr, price, lotSize, splits, policy });
  redirect(`/ipos/${id}`);
}

/** Company code: 2 to 4 letters, unique across IPOs (lengthen it if it clashes with an earlier IPO). */
async function assertAbbr(abbr: string, exceptIpoId: string): Promise<void> {
  if (!/^[A-Z]{2,4}$/.test(abbr)) throw new Error("The company code must be 2 to 4 letters");
  const clash = await one<{ name: string }>("SELECT name FROM ipos WHERE upper(abbr)=$1 AND id <> $2", [abbr, exceptIpoId]);
  if (clash) throw new Error(`Company code ${abbr} is already used by ${clash.name}. Use a longer or different code.`);
}

async function assertUnlocked(ipoId: string): Promise<void> {
  const locked = await one("SELECT id FROM matchings WHERE ipo_id=$1 AND status='LOCKED'", [ipoId]);
  if (locked) throw new Error("This IPO's matching is locked. Reopen it (audited) before changing inputs.");
}

export async function savePanAvailability(formData: FormData): Promise<void> {
  await requireAdmin();
  const ipoId = str(formData, "ipoId");
  await assertUnlocked(ipoId);
  const available = new Set(formData.getAll("avail").map(String));
  const pans = await q<{ id: string }>("SELECT id FROM pans");
  await q("DELETE FROM ipo_pan_unavailable WHERE ipo_id=$1", [ipoId]);
  for (const p of pans) {
    if (!available.has(p.id)) await q("INSERT INTO ipo_pan_unavailable (ipo_id, pan_id) VALUES ($1,$2)", [ipoId, p.id]);
  }
  await audit("ipo.pans", ipoId, { available: [...available] });
  revalidatePath(`/ipos/${ipoId}`);
}

export async function saveRequests(formData: FormData): Promise<void> {
  await requireAdmin();
  const ipoId = str(formData, "ipoId");
  await assertUnlocked(ipoId);
  const people = await q<{ id: string }>("SELECT id FROM people");
  const changes: Record<string, number> = {};
  for (const p of people) {
    const raw = str(formData, `splits_${p.id}`);
    const n = raw === "" ? 0 : Number(raw);
    if (!Number.isInteger(n) || n < 0) throw new Error("Splits must be whole numbers");
    if (n === 0) {
      await q("DELETE FROM requests WHERE ipo_id=$1 AND person_id=$2", [ipoId, p.id]);
    } else {
      await q(
        `INSERT INTO requests (ipo_id, person_id, splits, requested_at) VALUES ($1,$2,$3,$4)
         ON CONFLICT (ipo_id, person_id) DO UPDATE SET splits = EXCLUDED.splits`,
        [ipoId, p.id, n, Date.now()],
      );
    }
    changes[p.id] = n;
  }
  await audit("requests.save", ipoId, changes);
  revalidatePath(`/ipos/${ipoId}`);
}

// ---------- load a group's data (people, PAN accounts, requests, friends) ----------
// Real data is NOT stored in the repository. It comes from, in order: an uploaded file, apps/web/private/*
// (git-ignored), or the fictional examples in apps/web/seed/.
// asks = total splits a person wants. extraPans = extra PAN accounts they bring (relations).
// A row with asks 0 is a PAN-only holder (own PAN, no investment).
interface SeedGroup {
  iponame: string;
  abbr: string;
  pricePaise: number;
  lotSize: number;
  people: { name: string; asks: number; extraPans?: string[] }[];
}

async function readSeed(privateName: string, exampleName: string): Promise<string> {
  for (const f of [path.join(process.cwd(), "private", privateName), path.join(process.cwd(), "seed", exampleName)]) {
    try {
      return await readFile(f, "utf8");
    } catch {
      /* try the next one */
    }
  }
  throw new Error(`No ${privateName} found`);
}

async function uploadedText(formData: FormData, field: string): Promise<string | null> {
  const f = formData.get(field);
  if (f instanceof File && f.size > 0) return await f.text();
  return null;
}

/** Applies friend lists from text ("Name - {A, B}" per line). Returns names not recognised. */
async function applyFriendsText(text: string): Promise<{ updated: number; unknown: string[] }> {
  const people = await q<{ id: string; name: string }>("SELECT id, name FROM people");
  const parsed = parseFriends(text, people.map((p) => p.name));
  const idOf = new Map(people.map((p) => [p.name, p.id]));
  let updated = 0;
  for (const [name, friends] of parsed.lists) {
    await q("UPDATE people SET friends=$2::jsonb WHERE id=$1", [idOf.get(name), JSON.stringify(friends.map((f) => idOf.get(f)!))]);
    updated++;
  }
  return { updated, unknown: parsed.unknown };
}

/** Friend lists: pasted text, an uploaded file, or apps/web/private/friends.txt. */
export async function syncFriendsFromFile(formData: FormData): Promise<void> {
  await requireAdmin();
  const pasted = String(formData.get("friendsText") ?? "").trim();
  const text = pasted || (await uploadedText(formData, "friendsFile")) || (await readSeed("friends.txt", "friends.example.txt"));
  const r = await applyFriendsText(text);
  await audit("friends.sync", "friends", r);
  revalidatePath("/people");
  redirect(`/people?synced=${r.updated}${r.unknown.length ? `&unknown=${encodeURIComponent(r.unknown.join(", "))}` : ""}`);
}

/** Replaces ALL current data with a group's data (uploaded files, private files, or the fictional example). */
export async function loadDemoData(formData: FormData): Promise<void> {
  await requireAdmin();
  const groupText = (await uploadedText(formData, "groupFile")) ?? (await readSeed("group.json", "group.example.json"));
  const friendsText = (await uploadedText(formData, "friendsFile")) ?? (await readSeed("friends.txt", "friends.example.txt"));
  const data = JSON.parse(groupText) as SeedGroup;
  await q("TRUNCATE people, ipos CASCADE");
  await q("UPDATE settings SET value='10' WHERE key='next_group_number'"); // first groups start at 010
  const ids = new Map<string, string>();
  for (const d of data.people) {
    const id = newId("p");
    ids.set(d.name, id);
    await q("INSERT INTO people (id, name) VALUES ($1,$2)", [id, d.name]);
    await q("INSERT INTO pans (id, label, controller_id, is_self) VALUES ($1,$2,$3,true)", [newId("pan"), d.name, id]);
    for (const label of d.extraPans ?? []) {
      await q("INSERT INTO pans (id, label, controller_id, is_self) VALUES ($1,$2,$3,false)", [newId("pan"), label, id]);
    }
  }
  await applyFriendsText(friendsText);
  const ipoId = newId("ipo");
  await q(
    "INSERT INTO ipos (id, name, abbr, price_paise, lot_size, splits_per_app, policy, created_at) VALUES ($1,$2,$3,$4,$5,4,'ROUND_ROBIN',$6)",
    [ipoId, data.iponame, data.abbr, data.pricePaise, data.lotSize, Date.now()],
  );
  let t = Date.now();
  for (const d of data.people) {
    if (d.asks > 0) {
      await q("INSERT INTO requests (ipo_id, person_id, splits, requested_at) VALUES ($1,$2,$3,$4)", [ipoId, ids.get(d.name), d.asks, t++]);
    }
  }
  await audit("data.load", ipoId, { source: data.iponame });
  redirect(`/ipos/${ipoId}`);
}
// ---------- matching ----------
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
    requests: reqs.map((r) => ({ personId: r.person_id, splits: r.splits, requestedAt: r.requested_at })),
  };
}

async function nextGroupNumber(): Promise<number> {
  const r = await one<{ value: string }>("SELECT value FROM settings WHERE key='next_group_number'");
  return Number(r?.value ?? "10");
}

export async function generateMatching(formData: FormData): Promise<void> {
  await requireAdmin();
  const ipoId = str(formData, "ipoId");
  await assertUnlocked(ipoId);
  const input = await buildInput(ipoId);
  const result: MatchingResult = runMatching(input);
  const v = await one<{ v: number }>("SELECT COALESCE(MAX(version),0)+1 AS v FROM matchings WHERE ipo_id=$1", [ipoId]);
  const id = newId("m");
  await q("UPDATE matchings SET status='SUPERSEDED' WHERE ipo_id=$1 AND status='DRAFT'", [ipoId]);
  await q(
    "INSERT INTO matchings (id, ipo_id, version, status, input, result, created_at, group_base) VALUES ($1,$2,$3,'DRAFT',$4::jsonb,$5::jsonb,$6,$7)",
    [id, ipoId, v!.v, JSON.stringify(input), JSON.stringify(result), Date.now(), await nextGroupNumber()],
  );
  await audit("matching.generate", id, { ipoId, version: v!.v });
  revalidatePath(`/ipos/${ipoId}`);
}

export async function lockMatching(formData: FormData): Promise<void> {
  await requireAdmin();
  const id = str(formData, "matchingId");
  const m = await one<{ ipo_id: string; status: string; group_base: number; locked_at: number | null; result: MatchingResult }>(
    "SELECT ipo_id, status, group_base, locked_at, result FROM matchings WHERE id=$1",
    [id],
  );
  if (!m) throw new Error("Matching not found");
  if (m.status !== "DRAFT") throw new Error("Only a current draft can be locked");
  // Group numbers are consumed the first time a matching is locked; re-locking after a reopen keeps its numbers.
  let base = m.group_base;
  if (m.locked_at === null) {
    base = await nextGroupNumber();
    await q("UPDATE settings SET value=$1 WHERE key='next_group_number'", [String(base + m.result.groups.length)]);
  }
  await q("UPDATE matchings SET status='LOCKED', locked_at=COALESCE(locked_at,$2), group_base=$3 WHERE id=$1", [id, Date.now(), base]);
  // Locking publishes a read-only link. It stays valid until the matching is reopened, which revokes it.
  const token = crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "");
  await q("UPDATE ipos SET share_token=$2 WHERE id=$1", [m.ipo_id, token]);
  await audit("matching.lock", id, { ipoId: m.ipo_id, firstGroupNumber: base, groups: m.result.groups.length });
  revalidatePath(`/ipos/${m.ipo_id}`);
}

export async function reopenMatching(formData: FormData): Promise<void> {
  await requireAdmin();
  const id = str(formData, "matchingId");
  const reason = str(formData, "reason");
  if (reason.length < 5) throw new Error("Please give a reason (at least 5 characters) to reopen a locked matching");
  const m = await one<{ ipo_id: string; status: string }>("SELECT ipo_id, status FROM matchings WHERE id=$1", [id]);
  if (!m || m.status !== "LOCKED") throw new Error("Matching is not locked");
  await q("UPDATE matchings SET status='DRAFT' WHERE id=$1", [id]); // editable again; keeps its group numbers
  await q("UPDATE ipos SET share_token=NULL WHERE id=$1", [m.ipo_id]); // revoke the public link
  await audit("matching.reopen", id, { ipoId: m.ipo_id, reason });
  revalidatePath(`/ipos/${m.ipo_id}`);
}

// ---------- admin editing ----------
async function draftMatching(id: string) {
  const m = await one<{ id: string; ipo_id: string; status: string; result: MatchingResult }>(
    "SELECT id, ipo_id, status, result FROM matchings WHERE id=$1",
    [id],
  );
  if (!m) throw new Error("Matching not found");
  if (m.status !== "DRAFT") throw new Error("Only a draft can be edited. Reopen a locked matching first (reason required).");
  return m;
}

async function saveResult(m: { id: string; ipo_id: string }, result: MatchingResult, action: string, detail: unknown) {
  await q("UPDATE matchings SET result=$2::jsonb WHERE id=$1", [m.id, JSON.stringify(result)]);
  await audit(action, m.id, detail);
  revalidatePath(`/ipos/${m.ipo_id}`);
}

/** Swap two people between two different lots, in the same group or across groups. Everything is recomputed. */
export async function swapLots(formData: FormData): Promise<void> {
  await requireAdmin();
  const m = await draftMatching(str(formData, "matchingId"));
  const a = { panId: str(formData, "aPan"), personId: str(formData, "aPerson") };
  const b = { panId: str(formData, "bPan"), personId: str(formData, "bPerson") };
  const allowOverLimit = formData.get("allowOver") === "on";
  const r = swapSlots(await buildInput(m.ipo_id), m.result, a, b, { allowOverLimit });
  if (!r.ok) redirect(`/ipos/${m.ipo_id}?swapError=${encodeURIComponent(r.error)}`);
  await saveResult(m, r.result, "matching.swap", { a, b, allowOverLimit });
  redirect(`/ipos/${m.ipo_id}`);
}

export async function setGroupLeader(formData: FormData): Promise<void> {
  await requireAdmin();
  const m = await draftMatching(str(formData, "matchingId"));
  const groupId = str(formData, "groupId");
  const personId = str(formData, "personId");
  const r = setLeader(await buildInput(m.ipo_id), m.result, groupId, personId);
  if (!r.ok) throw new Error(r.error);
  await saveResult(m, r.result, "matching.leader", { groupId, personId });
}

export async function renamePerson(formData: FormData): Promise<void> {
  await requireAdmin();
  const id = str(formData, "personId");
  const name = str(formData, "name");
  if (!name) throw new Error("Name is required");
  if (await one("SELECT 1 FROM people WHERE lower(trim(name))=lower($1) AND id<>$2", [name, id])) redirect(`/people?p=${id}&error=${encodeURIComponent(`"${name}" already exists`)}`);
  await q("UPDATE people SET name=$2 WHERE id=$1", [id, name]);
  await audit("person.rename", id, { name });
  revalidatePath("/", "layout");
}

export async function renamePan(formData: FormData): Promise<void> {
  await requireAdmin();
  const id = str(formData, "panId");
  const label = str(formData, "label");
  if (!label) throw new Error("Label is required");
  if (await one("SELECT 1 FROM pans WHERE lower(trim(label))=lower($1) AND id<>$2", [label, id])) redirect(`/people?error=${encodeURIComponent(`PAN label "${label}" already exists`)}`);
  await q("UPDATE pans SET label=$2 WHERE id=$1", [id, label]);
  await audit("pan.rename", id, { label });
  revalidatePath("/", "layout");
}

export async function updateIpoMeta(formData: FormData): Promise<void> {
  await requireAdmin();
  const ipoId = str(formData, "ipoId");
  const name = str(formData, "name");
  const abbr = str(formData, "abbr").toUpperCase();
  if (!name) throw new Error("IPO name is required");
  await assertAbbr(abbr, ipoId);
  const issueSizeCr = parseCrores(str(formData, "issueSize"));
  await q("UPDATE ipos SET name=$2, abbr=$3, issue_size_cr=$4 WHERE id=$1", [ipoId, name, abbr, issueSizeCr]);
  await audit("ipo.meta", ipoId, { name, abbr, issueSizeCr });
  revalidatePath("/", "layout");
}

/** Price or lot size change: allowed unless locked; drafts are recomputed so every amount stays in sync. */
export async function updateIpoPricing(formData: FormData): Promise<void> {
  await requireAdmin();
  const ipoId = str(formData, "ipoId");
  await assertUnlocked(ipoId);
  const price = parseRupees(str(formData, "price"));
  const lotSize = int(formData, "lotSize");
  if (lotSize < 1) throw new Error("Shares per lot must be at least 1");
  await q("UPDATE ipos SET price_paise=$2, lot_size=$3 WHERE id=$1", [ipoId, price, lotSize]);
  const input = await buildInput(ipoId);
  const drafts = await q<{ id: string; result: MatchingResult }>("SELECT id, result FROM matchings WHERE ipo_id=$1 AND status='DRAFT'", [ipoId]);
  for (const d of drafts) {
    await q("UPDATE matchings SET result=$2::jsonb WHERE id=$1", [d.id, JSON.stringify(recompute(input, d.result))]);
  }
  await audit("ipo.pricing", ipoId, { price, lotSize });
  revalidatePath(`/ipos/${ipoId}`);
}

export async function setNextGroupNumber(formData: FormData): Promise<void> {
  await requireAdmin();
  const n = int(formData, "next");
  if (n < 1 || n > 999) throw new Error("The group number must be between 1 and 999");
  await q("UPDATE settings SET value=$1 WHERE key='next_group_number'", [String(n)]);
  await audit("settings.group_number", "next_group_number", { next: n });
  revalidatePath("/", "layout");
}

export async function changeAdminCredentials(formData: FormData): Promise<void> {
  const current = await requireAdmin();
  const err = await changeCredentials(
    current,
    String(formData.get("currentPassword") ?? ""),
    str(formData, "newUsername"),
    String(formData.get("newPassword") ?? ""),
  );
  if (err) redirect(`/settings?error=${encodeURIComponent(err)}`);
  await audit("admin.credentials", "admin", { username: str(formData, "newUsername") || current });
  await startSession(str(formData, "newUsername") || current);
  redirect("/settings?ok=1");
}
