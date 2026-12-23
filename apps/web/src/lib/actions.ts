"use server";

import { readFile } from "node:fs/promises";
import path from "node:path";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isValidPan, normalizePan, rearrange, recompute, runMatching, parseFriends, parseRupees, setLeader, setMutualFriends, swapSlots, type EngineInput, type MatchingResult, type ShortagePolicy } from "@ipo/engine";
import { parseCrores } from "./format";
import { changeCredentials, checkLogin, endSession, requireAdmin, startSession } from "./auth";
import { audit, newId, one, q } from "./db";
import { encryptPan, panHash } from "./pan";
import { buildInput } from "./input";
import { matchingsReferencing } from "./refs";
import { describeInputChanges } from "./stale";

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
/** Redirect back to a page with an error message shown at the top. */
function fail(back: string, message: string): never {
  redirect(`${back}${back.includes("?") ? "&" : "?"}error=${encodeURIComponent(message)}`);
}

const PAN_FORMAT_HELP = "Invalid PAN card number. Use 5 letters, 4 digits, 1 letter, like ABCDE1234F";

/** Reads, validates and encrypts the optional/required PAN card number field. Never logs or returns it. */
async function readPanNumber(formData: FormData, required: boolean, back: string): Promise<{ enc: string; hash: string } | null> {
  const raw = str(formData, "panNumber");
  if (!raw) {
    if (required) fail(back, "A PAN card number is required for an own PAN account");
    return null;
  }
  if (!isValidPan(raw)) fail(back, PAN_FORMAT_HELP);
  const pan = normalizePan(raw);
  const hash = panHash(pan);
  const dup = await one<{ label: string }>("SELECT label FROM pans WHERE pan_number_hash=$1", [hash]);
  if (dup) fail(back, `This PAN card number is already saved on the PAN account "${dup.label}"`);
  return { enc: encryptPan(pan), hash };
}

/** Friend lists are mutual: apply a person's chosen friends to BOTH sides, with no duplicates. */
async function applyMutualFriends(personId: string, desired: string[]): Promise<void> {
  const rows = await q<{ id: string; friends: string[] }>("SELECT id, friends FROM people");
  const lists = Object.fromEntries(rows.map((r) => [r.id, r.friends]));
  const changes = setMutualFriends(lists, personId, desired);
  for (const [id, friends] of Object.entries(changes)) {
    await q("UPDATE people SET friends = $2::jsonb WHERE id = $1", [id, JSON.stringify(friends)]);
  }
}

const isUniqueViolation = (e: unknown) => (e as { code?: string })?.code === "23505";

export async function addPerson(formData: FormData): Promise<void> {
  await requireAdmin();
  const name = str(formData, "name");
  if (!name) throw new Error("Name is required");
  if (await one("SELECT 1 FROM people WHERE lower(trim(name))=lower($1)", [name])) redirect(`/people?error=${encodeURIComponent(`"${name}" already exists`)}`);
  const hasPan = formData.get("hasPan") === "on";
  const pan = hasPan ? await readPanNumber(formData, true, "/people") : null;
  const id = newId("p");
  await q("INSERT INTO people (id, name) VALUES ($1,$2)", [id, name]);
  if (hasPan) {
    try {
      await q("INSERT INTO pans (id, label, controller_id, is_self, pan_number_enc, pan_number_hash) VALUES ($1,$2,$3,true,$4,$5)", [
        newId("pan"), name, id, pan!.enc, pan!.hash,
      ]);
    } catch (e) {
      await q("DELETE FROM people WHERE id=$1", [id]); // do not leave a half-created person behind
      if (isUniqueViolation(e)) fail("/people", "That PAN card number or PAN label is already in use");
      throw e;
    }
  }
  const friendIds = formData.getAll("friend").map(String);
  if (friendIds.length > 0) await applyMutualFriends(id, friendIds);
  await audit("person.add", id, { name, hasOwnPan: hasPan, friends: friendIds.length });
  revalidatePath("/people");
  redirect(`/people?p=${id}`);
}

export async function addPan(formData: FormData): Promise<void> {
  await requireAdmin();
  const controllerId = str(formData, "controllerId");
  const back = `/people?p=${controllerId}`;
  const label = str(formData, "label");
  const isSelf = str(formData, "kind") === "self";
  const owner = await one<{ name: string }>("SELECT name FROM people WHERE id=$1", [controllerId]);
  if (!owner) fail("/people", "That person no longer exists");
  if (!label) throw new Error("Label is required");
  if (isSelf && (await one("SELECT 1 FROM pans WHERE controller_id=$1 AND is_self", [controllerId]))) {
    fail(back, `${owner.name} already has an own PAN account. A person can have only one; add a relation account instead.`);
  }
  if (!isSelf && label.toLowerCase() === `${owner.name}_`.toLowerCase()) {
    fail(back, `Add the rest of the name after "${owner.name}_", for example ${owner.name}_Sister`);
  }
  if (await one("SELECT 1 FROM pans WHERE lower(trim(label))=lower($1)", [label])) fail(back, `PAN label "${label}" already exists`);
  const pan = await readPanNumber(formData, isSelf, back);
  const id = newId("pan");
  try {
    await q("INSERT INTO pans (id, label, controller_id, is_self, pan_number_enc, pan_number_hash) VALUES ($1,$2,$3,$4,$5,$6)", [
      id, label, controllerId, isSelf, pan?.enc ?? null, pan?.hash ?? null,
    ]);
  } catch (e) {
    if (isUniqueViolation(e)) fail(back, isSelf ? `${owner.name} already has an own PAN account` : "That PAN card number is already saved on another account");
    throw e;
  }
  await audit("pan.add", id, { label, controllerId, isSelf, hasPanNumber: !!pan });
  revalidatePath("/people");
  redirect(back);
}

export async function saveFriends(formData: FormData): Promise<void> {
  await requireAdmin();
  const personId = str(formData, "personId");
  const friends = formData.getAll("friend").map(String);
  await applyMutualFriends(personId, friends);
  await audit("friends.save", personId, { friends });
  revalidatePath("/people");
}

// ---------- deleting people, PAN accounts and IPOs ----------
/** Returns the error text if a locked matching depends on these ids; otherwise discards stale drafts and returns null. */
async function releaseMatchings(ids: string[], what: string): Promise<{ error: string | null; draftsDiscarded: number }> {
  const refs = await matchingsReferencing(ids);
  const locked = [...new Set(refs.filter((r) => r.status === "LOCKED").map((r) => r.ipo_name))];
  if (locked.length > 0) {
    return { error: `Cannot delete ${what}: it is part of the locked matching of ${locked.join(", ")}. Reopen that matching first.`, draftsDiscarded: 0 };
  }
  const drafts = refs.filter((r) => r.status === "DRAFT");
  for (const d of drafts) await q("UPDATE matchings SET status='SUPERSEDED' WHERE id=$1", [d.id]);
  return { error: null, draftsDiscarded: drafts.length };
}

/** Deletes one PAN account only. The person who holds it stays. */
export async function deletePan(formData: FormData): Promise<void> {
  const admin = await requireAdmin();
  const panId = str(formData, "panId");
  const pan = await one<{ label: string; controller_id: string; is_self: boolean }>("SELECT label, controller_id, is_self FROM pans WHERE id=$1", [panId]);
  if (!pan) fail("/people", "That PAN account no longer exists");
  const back = `/people?p=${pan.controller_id}`;
  const r = await releaseMatchings([panId], `PAN account "${pan.label}"`);
  if (r.error) fail(back, r.error);
  await q("DELETE FROM pans WHERE id=$1", [panId]); // availability marks for IPOs go with it (ON DELETE CASCADE)
  await audit("pan.delete", panId, { label: pan.label, controllerId: pan.controller_id, wasOwn: pan.is_self, draftsDiscarded: r.draftsDiscarded, by: admin });
  revalidatePath("/", "layout");
  redirect(back);
}

/** Deletes a person with their PAN accounts and requests, and removes them from everyone's friend list. */
export async function deletePerson(formData: FormData): Promise<void> {
  const admin = await requireAdmin();
  const personId = str(formData, "personId");
  const person = await one<{ name: string }>("SELECT name FROM people WHERE id=$1", [personId]);
  if (!person) fail("/people", "That person no longer exists");
  const panIds = (await q<{ id: string }>("SELECT id FROM pans WHERE controller_id=$1", [personId])).map((x) => x.id);
  const r = await releaseMatchings([personId, ...panIds], `"${person.name}"`);
  if (r.error) fail(`/people?p=${personId}`, r.error);
  await q(
    `UPDATE people SET friends = COALESCE((SELECT jsonb_agg(x) FROM jsonb_array_elements(friends) x WHERE x <> to_jsonb($1::text)), '[]'::jsonb)
     WHERE friends @> jsonb_build_array($1::text)`,
    [personId],
  );
  await q("DELETE FROM people WHERE id=$1", [personId]); // PAN accounts, requests and availability marks cascade
  await audit("person.delete", personId, { name: person.name, panAccounts: panIds.length, draftsDiscarded: r.draftsDiscarded, by: admin });
  revalidatePath("/", "layout");
  redirect("/people");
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

/**
 * Deletes an IPO. The reason is saved in the same single SQL statement that deletes the IPO, so the IPO can never be
 * deleted unless its deletion record was stored (and if recording fails, nothing is deleted).
 */
export async function deleteIpo(formData: FormData): Promise<void> {
  const admin = await requireAdmin();
  const ipoId = str(formData, "ipoId");
  const reason = str(formData, "reason");
  if (reason.length < 5) throw new Error("Please give a reason for deleting this IPO (at least 5 characters)");
  const done = await q<{ id: string }>(
    `WITH log AS (
       INSERT INTO ipo_deletions (ipo_id, ipo_name, abbr, reason, deleted_by, deleted_at, detail)
       SELECT i.id, i.name, i.abbr, $2, $3, $4,
              jsonb_build_object(
                'matchings', (SELECT count(*) FROM matchings m WHERE m.ipo_id = i.id),
                'wasLocked', EXISTS (SELECT 1 FROM matchings m WHERE m.ipo_id = i.id AND m.status = 'LOCKED'),
                'requests', (SELECT count(*) FROM requests r WHERE r.ipo_id = i.id))
       FROM ipos i WHERE i.id = $1
       RETURNING ipo_id
     )
     DELETE FROM ipos WHERE id IN (SELECT ipo_id FROM log) RETURNING id`,
    [ipoId, reason, admin, Date.now()],
  );
  if (done.length === 0) throw new Error("IPO not found (it may already be deleted)");
  await audit("ipo.delete", ipoId, { reason, by: admin });
  revalidatePath("/", "layout");
  redirect("/");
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
    if (raw !== "" && !/^\d+$/.test(raw)) throw new Error("Splits must be whole numbers (digits only)");
    const n = raw === "" ? 0 : Number(raw);
    // Zero is stored too: it records "this person does not invest", so the form is not prefilled again next time.
    await q(
      `INSERT INTO requests (ipo_id, person_id, splits, requested_at) VALUES ($1,$2,$3,$4)
       ON CONFLICT (ipo_id, person_id) DO UPDATE SET splits = EXCLUDED.splits`,
      [ipoId, p.id, n, Date.now()],
    );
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

/** Makes every friend link two-way (used after loading a whole group from files). */
async function makeAllFriendsMutual(): Promise<void> {
  const rows = await q<{ id: string; friends: string[] }>("SELECT id, friends FROM people");
  const lists = new Map(rows.map((r) => [r.id, new Set(r.friends)]));
  for (const [id, set] of lists) for (const f of set) lists.get(f)?.add(id);
  for (const [id, set] of lists) await q("UPDATE people SET friends=$2::jsonb WHERE id=$1", [id, JSON.stringify([...set])]);
}

/** Replaces ALL current data with a group's data (uploaded files, private files, or the fictional example). */
export async function loadDemoData(formData: FormData): Promise<void> {
  await requireAdmin();
  // Server-side guard as well as the dialog: this erases everything, so it needs the typed word.
  if (str(formData, "confirmText") !== "REPLACE") fail("/settings", 'Nothing was changed. Type REPLACE to confirm that all current data should be erased.');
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
  await makeAllFriendsMutual();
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
  const m = await one<{ ipo_id: string; status: string; group_base: number; locked_at: number | null; result: MatchingResult; input: EngineInput }>(
    "SELECT ipo_id, status, group_base, locked_at, result, input FROM matchings WHERE id=$1",
    [id],
  );
  if (!m) throw new Error("Matching not found");
  if (m.status !== "DRAFT") throw new Error("Only a current draft can be locked");
  const changes = await staleChanges(m.ipo_id, m.input, m.result);
  if (changes.length > 0 && formData.get("acknowledgeStale") !== "on") {
    redirect(`/ipos/${m.ipo_id}?err=${encodeURIComponent("This draft is out of date, so it was not locked. " + changes.join(" ") + " Re-run or update the matching, or tick \"lock anyway\".")}`);
  }
  // Group numbers are consumed the first time a matching is locked; re-locking after a reopen keeps its numbers.
  let base = m.group_base;
  if (m.locked_at === null) {
    base = await nextGroupNumber();
    await q("UPDATE settings SET value=$1 WHERE key='next_group_number'", [String(base + m.result.groups.length)]);
  }
  else {
    // A reopened matching may have gained groups: make sure their numbers are not handed out again later.
    const need = base + m.result.groups.length;
    if (need > (await nextGroupNumber())) await q("UPDATE settings SET value=$1 WHERE key='next_group_number'", [String(need)]);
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

/** What changed since a draft was built (empty = up to date). */
async function staleChanges(ipoId: string, built: EngineInput, result: MatchingResult): Promise<string[]> {
  const now = await buildInput(ipoId);
  const people = await q<{ id: string; name: string }>("SELECT id, name FROM people");
  const pans = await q<{ id: string; label: string }>("SELECT id, label FROM pans");
  return describeInputChanges(
    built,
    now,
    result,
    Object.fromEntries(people.map((p) => [p.id, p.name])),
    Object.fromEntries(pans.map((p) => [p.id, p.label])),
  );
}

/**
 * Late change: keep the current draft and move as few people as possible to match today's requests and PAN
 * availability. If that cannot be done cleanly the draft is left alone and the admin is told to re-run.
 */
export async function rearrangeMatching(formData: FormData): Promise<void> {
  await requireAdmin();
  let matchingId = str(formData, "matchingId");
  if (!matchingId) {
    const d = await one<{ id: string }>("SELECT id FROM matchings WHERE ipo_id=$1 AND status='DRAFT' ORDER BY version DESC LIMIT 1", [str(formData, "ipoId")]);
    matchingId = d?.id ?? "";
  }
  const m = await one<{ id: string; ipo_id: string; status: string; result: MatchingResult }>(
    "SELECT id, ipo_id, status, result FROM matchings WHERE id=$1",
    [matchingId],
  );
  if (!m) throw new Error("Matching not found");
  if (m.status !== "DRAFT") throw new Error("Only a draft can be updated. Reopen a locked matching first (reason required).");
  const input = await buildInput(m.ipo_id);
  const out = rearrange(input, m.result);
  if (!out) {
    redirect(`/ipos/${m.ipo_id}?err=${encodeURIComponent("These changes are too big to apply without rebuilding the groups (for example fewer investors than splits per lot). Use Re-run matching instead.")}`);
  }
  await q("UPDATE matchings SET result=$2::jsonb, input=$3::jsonb WHERE id=$1", [m.id, JSON.stringify(out.result), JSON.stringify(input)]);
  await audit("matching.rearrange", m.id, { ipoId: m.ipo_id, movedSlots: out.movedSlots });
  revalidatePath(`/ipos/${m.ipo_id}`);
  redirect(`/ipos/${m.ipo_id}`);
}

/** Marks one planned payment of a LOCKED matching as paid or pending. */
export async function setPaymentPaid(formData: FormData): Promise<void> {
  const admin = await requireAdmin();
  const matchingId = str(formData, "matchingId");
  const fromId = str(formData, "fromId");
  const toId = str(formData, "toId");
  const paid = str(formData, "paid") === "1";
  const m = await one<{ ipo_id: string; status: string; result: MatchingResult }>("SELECT ipo_id, status, result FROM matchings WHERE id=$1", [matchingId]);
  if (!m || m.status !== "LOCKED") throw new Error("Payments can be marked only on a locked matching");
  const t = m.result.settlement.transfers.find((x) => x.fromId === fromId && x.toId === toId);
  if (!t) throw new Error("That payment is not part of this matching");
  if (paid) {
    await q(
      `INSERT INTO payment_status (matching_id, from_id, to_id, amount_paise, paid_at, paid_by) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (matching_id, from_id, to_id) DO UPDATE SET amount_paise=EXCLUDED.amount_paise, paid_at=EXCLUDED.paid_at, paid_by=EXCLUDED.paid_by`,
      [matchingId, fromId, toId, t.amountPaise, Date.now(), admin],
    );
  } else {
    await q("DELETE FROM payment_status WHERE matching_id=$1 AND from_id=$2 AND to_id=$3", [matchingId, fromId, toId]);
  }
  await audit("payment.mark", matchingId, { fromId, toId, amountPaise: t.amountPaise, paid });
  revalidatePath(`/ipos/${m.ipo_id}`);
}

/** Marks one lot (identified by its PAN account) of a LOCKED matching as applied or not applied. */
export async function setLotApplied(formData: FormData): Promise<void> {
  const admin = await requireAdmin();
  const matchingId = str(formData, "matchingId");
  const panId = str(formData, "panId");
  const applied = str(formData, "applied") === "1";
  const m = await one<{ ipo_id: string; status: string; result: MatchingResult }>("SELECT ipo_id, status, result FROM matchings WHERE id=$1", [matchingId]);
  if (!m || m.status !== "LOCKED") throw new Error("Lots can be marked as applied only on a locked matching");
  if (!m.result.groups.some((g) => g.apps.some((a) => a.panId === panId))) throw new Error("That lot is not part of this matching");
  if (applied) {
    await q(
      "INSERT INTO lot_status (matching_id, pan_id, applied_at, applied_by) VALUES ($1,$2,$3,$4) ON CONFLICT (matching_id, pan_id) DO UPDATE SET applied_at=EXCLUDED.applied_at, applied_by=EXCLUDED.applied_by",
      [matchingId, panId, Date.now(), admin],
    );
  } else {
    await q("DELETE FROM lot_status WHERE matching_id=$1 AND pan_id=$2", [matchingId, panId]);
  }
  await audit("lot.mark", matchingId, { panId, applied });
  revalidatePath(`/ipos/${m.ipo_id}`);
}

/** Adds or replaces the PAN card number of an existing PAN account. Own accounts must always keep one. */
export async function updatePanNumber(formData: FormData): Promise<void> {
  await requireAdmin();
  const panId = str(formData, "panId");
  const pan = await one<{ label: string; controller_id: string; is_self: boolean; pan_number_hash: string | null }>(
    "SELECT label, controller_id, is_self, pan_number_hash FROM pans WHERE id=$1",
    [panId],
  );
  if (!pan) fail("/people", "That PAN account no longer exists");
  const back = `/people?p=${pan.controller_id}`;
  const raw = str(formData, "panNumber");
  if (!raw) {
    if (pan.is_self) fail(back, "An own PAN account must keep its PAN card number. Enter the new number to replace it.");
    if (pan.pan_number_hash) {
      await q("UPDATE pans SET pan_number_enc=NULL, pan_number_hash=NULL WHERE id=$1", [panId]);
      await audit("pan.number", panId, { label: pan.label, change: "removed" });
    }
    revalidatePath("/people");
    redirect(back);
  }
  if (!isValidPan(raw)) fail(back, PAN_FORMAT_HELP);
  const normalized = normalizePan(raw);
  const hash = panHash(normalized);
  const dup = await one<{ label: string }>("SELECT label FROM pans WHERE pan_number_hash=$1 AND id<>$2", [hash, panId]);
  if (dup) fail(back, `This PAN card number is already saved on the PAN account "${dup.label}"`);
  await q("UPDATE pans SET pan_number_enc=$2, pan_number_hash=$3 WHERE id=$1", [panId, encryptPan(normalized), hash]);
  await audit("pan.number", panId, { label: pan.label, change: pan.pan_number_hash ? "replaced" : "added" });
  revalidatePath("/people");
  redirect(back);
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
  if (!/^\d{1,3}$/.test(str(formData, "next"))) throw new Error("The group number must be digits only (1 to 999)");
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
