const { withBackoff } = require('./lib/backoff');
const { STOCK_UPDATED } = require('./graphql/resolvers');

/**
 * SQS consumer (or, locally, InMemoryQueue batch handler). Applies stock
 * updates idempotently and publishes a "stock.updated" event so any open
 * GraphQL subscriptions for that SKU get pushed the new value.
 */
function createWorker({ inventoryDb, pubsub }) {
  async function applyStockUpdate({ sku, quantity, warehouseId, eventId }) {
    const alreadyProcessed = await inventoryDb.checkIdempotency(eventId);
    if (alreadyProcessed) return; // idempotent — safe against duplicate deliveries

    const stockItem = await inventoryDb.upsertStock(sku, warehouseId, quantity);
    await inventoryDb.recordIdempotencyKey(eventId);

    pubsub.publish(STOCK_UPDATED, { stockUpdated: stockItem });
    pubsub.publish(`${STOCK_UPDATED}.${sku}`, { stockUpdated: stockItem });
  }

  // Matches the shape of a real Lambda SQS event source: { Records: [...] }
  async function handler(event) {
    const failures = [];

    for (const record of event.Records) {
      const update = JSON.parse(record.body);
      try {
        await withBackoff(() => applyStockUpdate(update));
      } catch (err) {
        console.error(`Failed to process ${record.messageId}: ${err.message}`);
        // let SQS retry this specific message; batchItemFailures avoids
        // reprocessing the whole batch if only one message failed
        failures.push({ itemIdentifier: record.messageId });
      }
    }

    return { batchItemFailures: failures };
  }

  return { handler, applyStockUpdate };
}

module.exports = { createWorker };
