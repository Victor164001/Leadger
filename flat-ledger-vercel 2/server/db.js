const { createClient } = require('@libsql/client');
const path = require('path');
const fs = require('fs');
const os = require('os');

let client = null;
let initialized = null;

const isServerless = !!process.env.VERCEL;

function getClient() {
  if (client) return client;

  if (process.env.TURSO_DATABASE_URL) {
    // Production / cloud mode: talk to a Turso (libSQL) database over HTTPS.
    client = createClient({
      url: process.env.TURSO_DATABASE_URL,
      authToken: process.env.TURSO_AUTH_TOKEN
    });
  } else {
    // Fallback: a plain SQLite file, no account needed.
    // Locally this lives in the project's data/ folder and persists normally.
    // On Vercel (no TURSO_DATABASE_URL set), the project files are READ-ONLY —
    // only /tmp is writable, and /tmp is wiped between invocations. Using it
    // avoids crashing every request, but means data won't persist until
    // TURSO_DATABASE_URL is actually configured. See README for setup.
    const dataDir = isServerless ? os.tmpdir() : path.join(__dirname, '..', 'data');
    if (!isServerless && !fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    if (isServerless) {
      console.warn('TURSO_DATABASE_URL is not set — using a throwaway database in /tmp. ' +
        'Entries will not persist. Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in your Vercel project settings.');
    }
    client = createClient({ url: 'file:' + path.join(dataDir, 'flat-ledger.db') });
  }
  return client;
}

async function init() {
  if (initialized) return initialized;
  const db = getClient();
  await db.execute(`
    CREATE TABLE IF NOT EXISTS entries (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'Other',
      category_other TEXT DEFAULT '',
      paid_to TEXT DEFAULT '',
      amount REAL NOT NULL DEFAULT 0,
      paid_amount REAL NOT NULL DEFAULT 0,
      date TEXT DEFAULT '',
      source TEXT NOT NULL DEFAULT 'Personal savings',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS receipts (
      id TEXT PRIMARY KEY,
      entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
      file_name TEXT,
      storage_key TEXT NOT NULL,
      storage_provider TEXT NOT NULL DEFAULT 'local',
      url TEXT NOT NULL,
      mime_type TEXT,
      file_type TEXT NOT NULL,
      amount REAL,
      txn_id TEXT,
      created_at TEXT NOT NULL
    )
  `);
  await db.execute('CREATE INDEX IF NOT EXISTS idx_receipts_entry_id ON receipts(entry_id)');
  initialized = true;
  return initialized;
}

module.exports = { getClient, init, isServerless };
