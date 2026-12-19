# IPO Split Matching

Admin-only planning and record-keeping tool for group IPO splits. It does not move money, store PAN numbers, or submit applications.

## Layout
- `packages/engine` – pure TypeScript matching, group-forming and payment-netting engine (all money in integer paise). Tested with Vitest.
- `apps/web` – Next.js admin app + public read-only share page, using an embedded Postgres (PGlite) saved in `apps/web/data/`.

## Run
```powershell
npm install
copy apps\web\.env.example apps\web\.env.local   # then edit ADMIN_PASSWORD and AUTH_SECRET
npm test        # engine tests
npm run dev     # http://localhost:3000
```

## Flow
1. **People & PANs** – add people, their PAN account labels (own / relation), and close-friend lists.
2. **Create IPO** – price, shares per lot, splits per lot, shortage policy.
3. On the IPO page: choose available PANs, enter each person's fixed splits, **Generate matching** (a draft).
4. **Approve & lock**. Reopening a locked matching needs a reason and is written to the audit log.
5. Share the `/s/<token>` link: everyone sees the arrangement read-only.

## Friend lists
Real data is never committed. Put your group in `apps/web/private/group.json` and `apps/web/private/friends.txt` (git-ignored), or upload/paste them in the app. Fictional examples live in `apps/web/seed/`. Friend line format: `Name - {Friend, Friend}`. Friendship is a preference only; lists are directed and stored as written.

## Rules the engine enforces
- A group holds at most `splits per lot + 1` people (5 by default). Extra people mean extra groups, never bigger ones. If some data cannot meet the limit, the draft says so.
- Each group has its own leader; leaders are spread over different people.
- Each investor is guaranteed min(requested, splits-per-lot × available PANs they bring) first.
- Remaining capacity follows the shortage policy (round-robin, first-come, proportional). Nobody is silently cut; the shortfall is shown as "more PANs needed".
- One split per person per application. Only whole applications are filled.
- Groups of about 4 applications, grouped by friendship; own accounts are filled first; payments are netted to as few transfers as possible and checked against daily UPI limits.

## Admin login, group names, editing
- One admin account (stored hashed in the database). First start creates user `admin` with `ADMIN_PASSWORD`; change it on the Settings page.
- Group names look like `IPO-CB-SU13015`: company code, leader's first 2 letters, main investors, intermediate investors, 3-digit group number (counter starts at 010 and is remembered across IPOs, consumed when a matching is locked).
- On a draft matching the admin can swap people between lots or groups (blocked if a group would exceed the people cap unless explicitly allowed), change leaders, and rename people and PAN labels. Everything recomputes.

## Deploy (free): Vercel + Neon
The app uses embedded files locally and real Postgres when `DATABASE_URL` is set.
1. Create a free Postgres database at neon.tech and copy its connection string.
2. Import this repo at vercel.com and set environment variables: `DATABASE_URL`, `ADMIN_PASSWORD`, `AUTH_SECRET` (any long random string).
3. Deploy. Every push to `main` redeploys. Then sign in as `admin` and upload your private group/friends files from the dashboard.
