# IPO Split Matching

Admin-only planning and record-keeping tool for group IPO splits. It does not move money or submit applications. PAN card numbers can be saved (encrypted, shown masked).

## Layout
- `packages/engine` – pure TypeScript matching, group-forming, editing and payment-netting engine (all money in integer paise). Tested with Vitest.
- `apps/web` – Next.js admin app + public read-only share page. Data lives in Postgres: embedded PGlite files in `apps/web/data/` locally, or a hosted Postgres when `DATABASE_URL` is set.

## Run locally
```powershell
npm install
copy apps\web\.env.example apps\web\.env.local   # then edit ADMIN_PASSWORD and AUTH_SECRET
npm test        # engine tests
npm run dev     # http://localhost:3000
```
Stop the dev server before running `npm run build`; both use `apps/web/.next` and a build under a running dev server corrupts its cache (delete `apps/web/.next` if that happens).

## Flow for each new IPO
Your people, PAN labels and friend lists persist between IPOs. Do not use **Replace all data** (it erases everything).
1. **People & PANs** – only if something changed: add people (own PAN card number is required when they have one), PAN accounts (own / relation) and friends. Friendships are two-way. A person can have only one own PAN account but any number of relation accounts. People, PAN accounts and IPOs can be deleted (with a confirmation; IPO deletion needs a reason that is stored in `ipo_deletions`).
2. **Create an IPO** (dashboard) – company, 2 to 4 letter company code (unique), optional issue size in crores (shown as e.g. ₹1,957.50 Cr), issue price, shares per lot, splits per lot, shortage policy.
3. On the IPO page: untick PAN accounts that cannot be used, enter each person's fixed splits and **Save requests**, then **Generate matching** (a draft).
4. Review the draft; swap people, change leaders. Re-running the matching discards hand edits, so edit last.
5. **Approve & lock**. Groups take the next free numbers and a read-only link appears.
6. Late change: **Reopen to edit** (reason required, audited). This revokes the link; locking again creates a new one and keeps the group numbers.

## Read-only share link
- Locking a matching creates a long random link, `/s/<token>`, shown on the IPO page with a Copy button. It works on any device without signing in and shows only the locked arrangement (never a draft).
- Reopening the matching revokes the link immediately; locking again creates a new one.

## Data and privacy
- Real data is never committed. Put your group in `apps/web/private/group.json` and `apps/web/private/friends.txt` (git-ignored), or upload them in the app (dashboard **Replace all data**). Fictional examples live in `apps/web/seed/`.
- Friend lists are mutual: adding a friend to someone also adds them to the friend's list; unticking removes both sides. (The old "paste friend lists" import on the People page was removed. The dashboard's **Replace all data** loader still reads a friends file and makes those links two-way.)
- Duplicate person names and duplicate PAN labels (ignoring case) are rejected.
- PAN card numbers (format `ABCDE1234F`) are optional for relation accounts and required for an own account. They are stored AES-256-GCM encrypted (key from `PAN_ENCRYPTION_KEY`, else `AUTH_SECRET`; do not lose or change it), only ever shown masked (`XXXXXX234F`), and never written to the audit log. No bank details or UPI IDs are stored.
- Admin password: stored only as a salted scrypt hash in the `admins` table. `ADMIN_PASSWORD` is read once, on first start, to create the admin; changing the password on the Settings page updates the database only. After that the env value is ignored.

## Rules the engine enforces
- A group holds at most `splits per lot + 1` people (5 by default). Extra people mean extra groups, never bigger ones. If some data cannot meet the limit, the draft says so.
- Each group has its own leader; leaders are spread over different people.
- Each investor is guaranteed min(requested, splits-per-lot × available PANs they bring) first.
- Remaining capacity follows the shortage policy (round-robin, first-come, proportional). Nobody is silently cut; the shortfall is shown as "more PANs needed".
- One split per person per lot. Only whole lots are filled.
- Groups of about 4 lots, grouped by friendship; own accounts are filled first; payments are netted to as few transfers as possible and checked against daily UPI limits.

## Admin login, group names, editing
- One admin account, stored hashed in the database. First start creates user `admin` with `ADMIN_PASSWORD`; change it on the Settings page. In production `ADMIN_PASSWORD` is required and is never written to a file.
- Group names look like `IPO-CB-SU13015`: company code, leader's first 2 letters, main investors (their own PAN lot is in the group), intermediate investors (everyone else), 3-digit group number. The counter starts at 010, is remembered across IPOs, and is consumed the first time a matching is locked. It can be changed on the dashboard.
- On a draft matching the admin can swap people between lots or groups, change leaders, rename people and PAN labels, and edit IPO details and pricing. Everything recomputes.
- A swap that would push a group over the people cap is blocked with a message, unless "allow more people than the group limit" is ticked. The cap itself is never raised by an exception.
- Light/Dark mode toggle in the top bar (saved in the browser).
- The admin pages show a spinner on every submit button and a loading screen while a page loads.

## Not built yet
- Minimal re-arrangement for late changes (people joining or changing their request after groups are formed); today you reopen and edit by hand or regenerate.

## Deploy (free): Vercel + Neon
The app uses embedded files locally and real Postgres when `DATABASE_URL` is set.
1. Create a free Postgres database at neon.tech and copy its connection string.
2. Import this repo at vercel.com with Root Directory `apps/web` and set environment variables: `DATABASE_URL`, `ADMIN_PASSWORD`, `AUTH_SECRET` (any long random string).
3. Deploy. Every push to `main` redeploys. Then sign in as `admin` and upload your private group/friends files from the dashboard.
Keep connection strings and secrets in the host's environment settings only, never in the repository.
