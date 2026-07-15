const fs = require('fs');
const path = require('path');
const os = require('os');

const isServerless = !!process.env.VERCEL;
const uploadsDir = isServerless ? os.tmpdir() : path.join(__dirname, '..', 'uploads');

function hasBlobConfigured() {
  return !!process.env.BLOB_READ_WRITE_TOKEN;
}

/**
 * Stores a receipt file (buffer already in memory) and returns where it lives.
 * Returns { url, storageKey, provider }.
 */
async function storeReceiptFile(buffer, originalName, mimeType) {
  const safeName = (originalName || 'receipt').replace(/[^a-zA-Z0-9._-]/g, '_');
  const uniqueName = Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '-' + safeName;

  if (hasBlobConfigured()) {
    const { put } = require('@vercel/blob');
    const blob = await put(uniqueName, buffer, {
      access: 'public',
      contentType: mimeType,
      token: process.env.BLOB_READ_WRITE_TOKEN,
      addRandomSuffix: true
    });
    return { url: blob.url, storageKey: blob.url, provider: 'blob' };
  }

  if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
  if (isServerless) {
    console.warn('BLOB_READ_WRITE_TOKEN is not set — storing this receipt in a throwaway location. ' +
      'Connect Vercel Blob storage to this project so receipts persist.');
  }
  fs.writeFileSync(path.join(uploadsDir, uniqueName), buffer);
  return { url: '/uploads/' + uniqueName, storageKey: uniqueName, provider: 'local' };
}

async function deleteReceiptFile(storageKey, provider) {
  try {
    if (provider === 'blob' && hasBlobConfigured()) {
      const { del } = require('@vercel/blob');
      await del(storageKey, { token: process.env.BLOB_READ_WRITE_TOKEN });
    } else {
      await fs.promises.unlink(path.join(uploadsDir, storageKey)).catch(() => {});
    }
  } catch (err) {
    console.error('Could not delete receipt file:', err.message);
  }
}

module.exports = { storeReceiptFile, deleteReceiptFile, hasBlobConfigured, uploadsDir };
