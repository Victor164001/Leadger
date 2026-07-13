# Flat Ledger — Vercel edition

Same app, rebuilt to actually work on Vercel:

- **Hosting:** Vercel (free tier) — your Express app deploys as a single Vercel Function, zero config
- **Database:** [Turso](https://turso.tech) (libSQL — SQLite-compatible, generous free tier, doesn't expire)
- **Receipt files:** [Vercel Blob](https://vercel.com/docs/storage/vercel-blob) (free tier)
- **AI receipt reading:** optional, uses your own Anthropic API key

Locally, none of the above accounts are required — it falls back to a plain
SQLite file and local disk storage automatically, so `npm start` just works.

## Why not the plain SQLite version?

Vercel Functions have **no persistent disk at all** — not even the
"resets when idle" kind other free hosts have. Every request can run in a
different container, so a local SQLite file or an `uploads/` folder simply
won't be there on the next request. This version swaps those for a real
remote database and real file storage, so your data actually sticks around.

## 1. Run it locally first (optional, but good to sanity check)

```bash
npm install
npm start
```
Open http://localhost:3000. No accounts needed for this step.

## 2. Set up Turso (free, ~2 minutes)

```bash
curl -sSfL https://get.tur.so/install.sh | bash
turso auth signup        # or: turso auth login
turso db create flat-ledger
turso db show flat-ledger --url          # copy this → TURSO_DATABASE_URL
turso db tokens create flat-ledger       # copy this → TURSO_AUTH_TOKEN
```

## 3. Push this project to GitHub

```bash
git init
git add .
git commit -m "Flat Ledger"
```
Create an empty repo at github.com/new, then:
```bash
git remote add origin https://github.com/YOUR_USERNAME/flat-ledger.git
git push -u origin main
```

## 4. Deploy on Vercel

1. Go to vercel.com, sign up free, click **Add New → Project**, and import
   your GitHub repo. Vercel auto-detects the Express app — no configuration
   needed.
2. Before the first deploy (or right after, then redeploy), add these
   **Environment Variables** in the project settings:
   - `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` — from step 2
   - `ANTHROPIC_API_KEY` — optional, for AI receipt reading
3. In the same project, go to **Storage → Create Database → Blob**, and
   connect it to this project. Vercel sets `BLOB_READ_WRITE_TOKEN`
   automatically — you don't need to copy anything for this one.
4. Deploy. You'll get a permanent URL like `https://flat-ledger.vercel.app`.

That's it — unlike the free-Render version, this one keeps your data.

## Project layout

```
flat-ledger/
├── index.js              Express app — entry point Vercel looks for
├── server/
│   ├── db.js              Turso in production, local SQLite file in dev
│   ├── storage.js         Vercel Blob in production, local uploads/ in dev
│   └── ai.js               Calls Claude to read amount/transaction ID off a receipt
├── public/
│   ├── index.html
│   ├── app.js
│   └── styles.css
├── data/                  (local dev only) SQLite file lives here
├── uploads/               (local dev only) uploaded files live here
└── .env.example
```

## API reference

| Method | Path                          | Does |
|---|---|---|
| GET    | `/api/entries`                | List all entries (with their receipts) |
| GET    | `/api/entries/:id`             | Get one entry |
| POST   | `/api/entries`                  | Create an entry |
| PUT    | `/api/entries/:id`              | Update an entry's fields |
| DELETE | `/api/entries/:id`              | Delete an entry (and its receipts + files) |
| POST   | `/api/entries/:id/receipts`     | Upload one or more receipt files (`multipart/form-data`, field name `files`) |
| PATCH  | `/api/receipts/:id`             | Manually set a receipt's amount / transaction ID |
| DELETE | `/api/receipts/:id`              | Delete a single receipt |
| GET    | `/api/export`                    | Download everything as one JSON file, receipts included |

`status` (`Pending` / `Partial` / `Paid`) is derived automatically from
`amount` (total due) vs `paidAmount` (paid so far) — you never set it directly.
