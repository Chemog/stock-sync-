// stock-worker.js
async function withBackoff(fn, { maxRetries = 5, baseDelayMs = 200 } = {}) {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      attempt++;
      if (attempt > maxRetries || !isRetryable(err)) throw err;

      const backoff = baseDelayMs * 2 ** attempt;
      const jitter = Math.random() * backoff * 0.5; // full jitter reduces synchronized retry storms
      const delay = backoff + jitter;

      console.warn(`Retry ${attempt}/${maxRetries} after ${Math.round(delay)}ms — ${err.message}`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}

function isRetryable(err) {
  const retryableCodes = ['ThrottlingException', 'ServiceUnavailable', 'ETIMEDOUT'];
  return retryableCodes.includes(err.code) || (err.statusCode >= 500 && err.statusCode < 600);
}

exports.handler = async (event) => {
  const failures = [];

  for (const record of event.Records) {
    const update = JSON.parse(record.body);
    try {
      await withBackoff(() => applyStockUpdate(update));
    } catch (err) {
      // let SQS retry this specific message; batchItemFailures avoids
      // reprocessing the whole batch if only one message failed
      failures.push({ itemIdentifier: record.messageId });
    }
  }

  return { batchItemFailures: failures };
};

async function applyStockUpdate({ sku, quantity, warehouseId, eventId }) {
  const alreadyProcessed = await inventoryDb.checkIdempotency(eventId);
  if (alreadyProcessed) return; // idempotent — safe against duplicate deliveries

  await inventoryDb.upsertStock(sku, warehouseId, quantity);
  await inventoryDb.recordIdempotencyKey(eventId);
  await eventBus.publish('stock.updated', { sku, quantity, warehouseId });
}