const PROMPT = 'This is a payment receipt, bank transfer slip, or transaction confirmation for a ' +
  'flat purchase expense. Find the amount paid and the transaction reference (UTR, transaction ID, ' +
  'reference number, or similar). Respond with ONLY a raw JSON object, no markdown, no explanation, ' +
  'in exactly this shape: {"amount": <number or null>, "transactionId": <string or null>}. ' +
  'Use null for whichever field you cannot find.';

/**
 * Reads a receipt (image or PDF, already in memory as a Buffer) with Claude and extracts
 * the paid amount + transaction ID. Never throws - on any failure (missing key, network
 * error, bad response) it resolves to nulls so the caller can always fall back to manual entry.
 */
async function extractReceiptInfo(buffer, mimeType, fileType) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return { amount: null, transactionId: null, skipped: 'no_api_key' };
  }

  try {
    const base64 = buffer.toString('base64');

    const contentBlock = fileType === 'pdf'
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: base64 } }
      : { type: 'image', source: { type: 'base64', media_type: mimeType || 'image/jpeg', data: base64 } };

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: 'claude-sonnet-5',
        max_tokens: 300,
        messages: [{ role: 'user', content: [contentBlock, { type: 'text', text: PROMPT }] }]
      })
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      console.error('Anthropic API error:', response.status, errText.slice(0, 300));
      return { amount: null, transactionId: null };
    }

    const data = await response.json();
    const textBlock = (data.content || []).find((b) => b.type === 'text');
    if (!textBlock) return { amount: null, transactionId: null };

    const clean = textBlock.text.replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(clean);
    return {
      amount: typeof parsed.amount === 'number' ? parsed.amount : null,
      transactionId: parsed.transactionId || null
    };
  } catch (err) {
    console.error('AI extraction failed:', err.message);
    return { amount: null, transactionId: null };
  }
}

module.exports = { extractReceiptInfo };
