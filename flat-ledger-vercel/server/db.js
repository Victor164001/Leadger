const { createClient } = require('@libsql/client');
const path = require('path');
const fs = require('fs');

let client = null;
let initialized = null;

function getClient() {
  if (client) return client;

  if (process.env.TURSO_DATABASE_URL) {
    // Production / cloud mode: talk to a Turso (libSQL) database over HTTPS.
    client = createClient({
      url: process.env.TURSO_DATABASE_URL,
      authToken: process.env.TURSO_AUTH_TOKEN
    });
  } else {
    // Local dev fallback: a plain SQLite file on disk, no account needed.
    // This is the SAME libSQL engine, just pointed at a local file instead of a remote DB,
    // so the rest of the app never has to know which mode it's in.
    const dataDir = path.join(__dirname, '..', 'data');
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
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

module.exports = { getClient, init };
