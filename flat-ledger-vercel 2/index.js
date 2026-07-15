require('dotenv').config({ quiet: true });
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { nanoid } = require('nanoid');

const { getClient, init, isServerless } = require('./server/db');
const { extractReceiptInfo } = require('./server/ai');
const { storeReceiptFile, deleteReceiptFile, uploadsDir } = require('./server/storage');

const app = express();
const PORT = process.env.PORT || 3000;
const dbReady = init();

app.use(cors());
app.use(express.json());
// Local dev convenience only — on Vercel, express.static() is ignored and
// files in public/** are served directly by the platform instead.
app.use('/uploads', express.static(uploadsDir));
app.use(express.static(path.join(__dirname, 'public')));

// ---------- helpers ----------

async function db() {
  await dbReady;
  return getClient();
}

function now() {
  return new Date().toISOString();
}

function rowsFrom(result) {
  return result.rows || [];
}

async function fetchEntry(id) {
  const conn = await db();
  const entryRes = await conn.execute({ sql: 'SELECT * FROM entries WHERE id = ?', args: [id] });
  const row = rowsFrom(entryRes)[0];
  if (!row) return null;
  const receiptsRes = await conn.execute({ sql: 'SELECT * FROM receipts WHERE entry_id = ? ORDER BY created_at ASC', args: [id] });
  return rowToEntry(row, rowsFrom(receiptsRes));
}

function rowToEntry(row, receiptRows) {
  const paid = Math.min(row.paid_amount, row.amount);
  let status = 'Pending';
  if (paid > 0 && paid < row.amount) status = 'Partial';
  else if (paid >= row.amount && row.amount > 0) status = 'Paid';

  return {
    id: row.id,
    title: row.title,
    category: row.category,
    categoryOther: row.category_other,
    paidTo: row.paid_to,
    amount: row.amount,
    paidAmount: row.paid_amount,
    date: row.date,
    source: row.source,
    notes: row.notes,
    status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    receipts: (receiptRows || []).map(rowToReceipt)
  };
}

function rowToReceipt(row) {
  return {
    id: row.id,
    fileName: row.file_name,
    url: row.url,
    mimeType: row.mime_type,
    fileType: row.file_type,
    amount: row.amount,
    txnId: row.txn_id
  };
}

// ---------- config & backup ----------

app.get('/api/config', (req, res) => {
  const missingPersistence = isServerless && !process.env.TURSO_DATABASE_URL;
  res.json({
    ephemeralWarning: process.env.EPHEMERAL_WARNING === 'true' || missingPersistence,
    missingPersistence
  });
});

app.get('/api/export', async (req, res, next) => {
  try {
    const conn = await db();
    const entriesRes = await conn.execute('SELECT * FROM entries ORDER BY date DESC, created_at DESC');
    const entries = [];
    for (const row of rowsFrom(entriesRes)) {
      const receiptsRes = await conn.execute({ sql: 'SELECT * FROM receipts WHERE entry_id = ? ORDER BY created_at ASC', args: [row.id] });
      const entry = rowToEntry(row, rowsFrom(receiptsRes));
      for (const r of entry.receipts) {
        try {
          const fetched = await fetch(r.url.startsWith('http') ? r.url : `http://localhost:${PORT}${r.url}`);
          const buf = Buffer.from(await fetched.arrayBuffer());
          r.data = 'data:' + (r.mimeType || 'application/octet-stream') + ';base64,' + buf.toString('base64');
        } catch (e) {
          r.data = null;
        }
      }
      entries.push(entry);
    }
    res.setHeader('Content-Disposition', 'attachment; filename="flat-ledger-backup.json"');
    res.json({ exportedAt: now(), entries });
  } catch (err) { next(err); }
});

// ---------- entries ----------

app.get('/api/entries', async (req, res, next) => {
  try {
    const conn = await db();
    const entriesRes = await conn.execute('SELECT * FROM entries ORDER BY date DESC, created_at DESC');
    const rows = rowsFrom(entriesRes);
    const out = [];
    for (const row of rows) {
      const receiptsRes = await conn.execute({ sql: 'SELECT * FROM receipts WHERE entry_id = ? ORDER BY created_at ASC', args: [row.id] });
      out.push(rowToEntry(row, rowsFrom(receiptsRes)));
    }
    res.json(out);
  } catch (err) { next(err); }
});

app.get('/api/entries/:id', async (req, res, next) => {
  try {
    const entry = await fetchEntry(req.params.id);
    if (!entry) return res.status(404).json({ error: 'Entry not found' });
    res.json(entry);
  } catch (err) { next(err); }
});

app.post('/api/entries', async (req, res, next) => {
  try {
    const b = req.body || {};
    const id = nanoid();
    const ts = now();
    const conn = await db();
    await conn.execute({
      sql: `INSERT INTO entries (id, title, category, category_other, paid_to, amount, paid_amount, date, source, notes, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        id, b.title || '', b.category || 'Other', b.categoryOther || '', b.paidTo || '',
        Number(b.amount) || 0, Number(b.paidAmount) || 0, b.date || ts.slice(0, 10),
        b.source || 'Personal savings', b.notes || '', ts, ts
      ]
    });
    res.status(201).json(await fetchEntry(id));
  } catch (err) { next(err); }
});

app.put('/api/entries/:id', async (req, res, next) => {
  try {
    const conn = await db();
    const existingRes = await conn.execute({ sql: 'SELECT id FROM entries WHERE id = ?', args: [req.params.id] });
    if (!rowsFrom(existingRes)[0]) return res.status(404).json({ error: 'Entry not found' });

    const b = req.body || {};
    let amount = Number(b.amount);
    if (isNaN(amount) || amount < 0) return res.status(400).json({ error: 'A valid amount is required' });
    let paidAmount = Number(b.paidAmount) || 0;
    if (paidAmount > amount) paidAmount = amount;
    if (paidAmount < 0) paidAmount = 0;

    await conn.execute({
      sql: `UPDATE entries SET title=?, category=?, category_other=?, paid_to=?, amount=?, paid_amount=?, date=?, source=?, notes=?, updated_at=? WHERE id=?`,
      args: [
        (b.title || '').trim(), b.category || 'Other', b.categoryOther || '', b.paidTo || '',
        amount, paidAmount, b.date || '', b.source || 'Personal savings', b.notes || '', now(),
        req.params.id
      ]
    });
    res.json(await fetchEntry(req.params.id));
  } catch (err) { next(err); }
});

app.delete('/api/entries/:id', async (req, res, next) => {
  try {
    const conn = await db();
    const receiptsRes = await conn.execute({ sql: 'SELECT storage_key, storage_provider FROM receipts WHERE entry_id = ?', args: [req.params.id] });
    for (const r of rowsFrom(receiptsRes)) {
      await deleteReceiptFile(r.storage_key, r.storage_provider);
    }
    const result = await conn.execute({ sql: 'DELETE FROM entries WHERE id = ?', args: [req.params.id] });
    if (!result.rowsAffected) return res.status(404).json({ error: 'Entry not found' });
    res.status(204).end();
  } catch (err) { next(err); }
});

// ---------- receipts ----------

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 10 },
  fileFilter: (req, file, cb) => {
    const ok = file.mimetype === 'application/pdf' || file.mimetype.startsWith('image/');
    cb(ok ? null : new Error('Only images and PDFs are accepted'), ok);
  }
});

app.post('/api/entries/:id/receipts', upload.array('files', 10), async (req, res, next) => {
  try {
    const conn = await db();
    const entryRes = await conn.execute({ sql: 'SELECT id FROM entries WHERE id = ?', args: [req.params.id] });
    if (!rowsFrom(entryRes)[0]) return res.status(404).json({ error: 'Entry not found' });

    const files = req.files || [];
    const created = [];
    for (const file of files) {
      const fileType = file.mimetype === 'application/pdf' ? 'pdf' : 'image';
      const [ai, stored] = await Promise.all([
        extractReceiptInfo(file.buffer, file.mimetype, fileType),
        storeReceiptFile(file.buffer, file.originalname, file.mimetype)
      ]);
      const id = nanoid();
      await conn.execute({
        sql: `INSERT INTO receipts (id, entry_id, file_name, storage_key, storage_provider, url, mime_type, file_type, amount, txn_id, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [id, req.params.id, file.originalname, stored.storageKey, stored.provider, stored.url, file.mimetype, fileType, ai.amount, ai.transactionId, now()]
      });
      created.push({ id, fileName: file.originalname, url: stored.url, mimeType: file.mimetype, fileType, amount: ai.amount, txnId: ai.transactionId });
    }
    res.status(201).json(created);
  } catch (err) { next(err); }
});

// Cleanly report upload problems (wrong file type, too large, too many files).
app.use('/api/entries/:id/receipts', (err, req, res, next) => {
  if (err) return res.status(400).json({ error: err.message || 'Upload failed' });
  next();
});

app.patch('/api/receipts/:id', async (req, res, next) => {
  try {
    const conn = await db();
    const existingRes = await conn.execute({ sql: 'SELECT id FROM receipts WHERE id = ?', args: [req.params.id] });
    if (!rowsFrom(existingRes)[0]) return res.status(404).json({ error: 'Receipt not found' });
    const b = req.body || {};
    await conn.execute({
      sql: 'UPDATE receipts SET amount = ?, txn_id = ? WHERE id = ?',
      args: [b.amount === '' || b.amount == null ? null : Number(b.amount), b.txnId || null, req.params.id]
    });
    const res2 = await conn.execute({ sql: 'SELECT * FROM receipts WHERE id = ?', args: [req.params.id] });
    res.json(rowToReceipt(rowsFrom(res2)[0]));
  } catch (err) { next(err); }
});

app.delete('/api/receipts/:id', async (req, res, next) => {
  try {
    const conn = await db();
    const existingRes = await conn.execute({ sql: 'SELECT storage_key, storage_provider FROM receipts WHERE id = ?', args: [req.params.id] });
    const row = rowsFrom(existingRes)[0];
    if (!row) return res.status(404).json({ error: 'Receipt not found' });
    await deleteReceiptFile(row.storage_key, row.storage_provider);
    await conn.execute({ sql: 'DELETE FROM receipts WHERE id = ?', args: [req.params.id] });
    res.status(204).end();
  } catch (err) { next(err); }
});

// Housekeeping: clear out abandoned empty drafts (created, never saved, older than a day)
dbReady.then(async () => {
  const conn = getClient();
  await conn.execute({
    sql: `DELETE FROM entries WHERE title = '' AND amount = 0 AND paid_amount = 0
          AND created_at < ? AND id NOT IN (SELECT DISTINCT entry_id FROM receipts)`,
    args: [new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()]
  });
}).catch((err) => console.error('Startup housekeeping failed:', err.message));

// Fallback for any error that slips past a route's own handling
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Something went wrong on the server.' });
});

// Vercel imports this file and calls the exported app directly as a serverless
// function — it never runs the block below. Locally, `node index.js` needs it.
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Flat Ledger running at http://localhost:${PORT}`);
    if (!process.env.ANTHROPIC_API_KEY) {
      console.log('Note: ANTHROPIC_API_KEY is not set, so receipts will need amount/transaction ID entered manually.');
    }
    if (!process.env.TURSO_DATABASE_URL) {
      console.log('Note: TURSO_DATABASE_URL is not set, using a local SQLite file at data/flat-ledger.db.');
    }
    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      console.log('Note: BLOB_READ_WRITE_TOKEN is not set, storing uploaded receipts in the local uploads/ folder.');
    }
  });
}

module.exports = app;
