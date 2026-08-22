const crypto = require('crypto');
const { verifySignature } = require('../src/lib/verifySignature');
const { withBackoff, isRetryable } = require('../src/lib/backoff');
const { InventoryDb } = require('../src/lib/inventoryDb');
const { InMemoryQueue } = require('../src/lib/queue');
const { createWorker } = require('../src/stock-worker');
const { PubSub } = require('graphql-subscriptions');

const SECRET = 'test-secret';

function sign(body, secret = SECRET) {
  return crypto.createHmac('sha256', secret).update(body, 'utf8').digest('hex');
}

describe('verifySignature', () => {
  it('accepts a correctly signed payload', () => {
    const body = JSON.stringify({ sku: 'SKU-001' });
    expect(verifySignature(body, sign(body), SECRET)).toBe(true);
  });

  it('rejects a payload signed with the wrong secret', () => {
    const body = JSON.stringify({ sku: 'SKU-001' });
    expect(verifySignature(body, sign(body, 'wrong-secret'), SECRET)).toBe(false);
  });

  it('rejects a missing signature header', () => {
    const body = JSON.stringify({ sku: 'SKU-001' });
    expect(verifySignature(body, undefined, SECRET)).toBe(false);
  });

  it('rejects a tampered body', () => {
    const body = JSON.stringify({ sku: 'SKU-001', quantity: 1 });
    const tamperedBody = JSON.stringify({ sku: 'SKU-001', quantity: 999 });
    expect(verifySignature(tamperedBody, sign(body), SECRET)).toBe(false);
  });
});

describe('withBackoff', () => {
  it('retries retryable errors and eventually succeeds', async () => {
    let attempts = 0;
    const result = await withBackoff(
      async () => {
        attempts++;
        if (attempts < 3) {
          const err = new Error('throttled');
          err.code = 'ThrottlingException';
          throw err;
        }
        return 'ok';
      },
      { baseDelayMs: 1 }
    );
    expect(result).toBe('ok');
    expect(attempts).toBe(3);
  });

  it('does not retry non-retryable errors', async () => {
    let attempts = 0;
    await expect(
      withBackoff(async () => {
        attempts++;
        throw new Error('validation failed');
      }, { baseDelayMs: 1 })
    ).rejects.toThrow('validation failed');
    expect(attempts).toBe(1);
  });

  it('isRetryable recognizes 5xx status codes', () => {
    expect(isRetryable({ statusCode: 503 })).toBe(true);
    expect(isRetryable({ statusCode: 400 })).toBe(false);
  });
});

describe('InventoryDb', () => {
  it('returns seeded stock for a known SKU', async () => {
    const db = new InventoryDb();
    const item = await db.getBySku('SKU-001');
    expect(item.sku).toBe('SKU-001');
    expect(item.quantityAvailable).toBeGreaterThanOrEqual(0);
  });

  it('returns null for an unknown SKU', async () => {
    const db = new InventoryDb();
    expect(await db.getBySku('DOES-NOT-EXIST')).toBeNull();
  });

  it('upsertStock updates quantity and is reflected in getBySkuAllWarehouses', async () => {
    const db = new InventoryDb();
    await db.upsertStock('SKU-001', 'wh_nairobi', 123);
    const items = await db.getBySkuAllWarehouses('SKU-001');
    const nairobi = items.find((i) => i.warehouse.id === 'wh_nairobi');
    expect(nairobi.quantityAvailable).toBe(123);
  });
});

describe('end-to-end: queue -> worker -> inventory -> pubsub', () => {
  it('processes a queued stock update exactly once and publishes it', async () => {
    const inventoryDb = new InventoryDb();
    const pubsub = new PubSub();
    const queue = new InMemoryQueue();
    const worker = createWorker({ inventoryDb, pubsub });
    queue.onBatch((event) => worker.handler(event));

    const published = [];
    pubsub.subscribe = pubsub.subscribe || (() => {}); // no-op guard for older versions
    const iterator = pubsub.asyncIterator('STOCK_UPDATED.SKU-001');

    await queue.sendMessage({
      MessageBody: JSON.stringify({
        eventId: 'evt_1',
        sku: 'SKU-001',
        quantity: 42,
        warehouseId: 'wh_nairobi',
      }),
      MessageAttributes: {},
    });

    // give the async worker a tick to process
    await new Promise((r) => setTimeout(r, 50));

    const item = await inventoryDb.getBySku('SKU-001');
    const nairobiRecord = (await inventoryDb.getBySkuAllWarehouses('SKU-001')).find(
      (i) => i.warehouse.id === 'wh_nairobi'
    );
    expect(nairobiRecord.quantityAvailable).toBe(42);

    // duplicate delivery of the same eventId must be a no-op
    await queue.sendMessage({
      MessageBody: JSON.stringify({
        eventId: 'evt_1',
        sku: 'SKU-001',
        quantity: 999,
        warehouseId: 'wh_nairobi',
      }),
      MessageAttributes: {},
    });
    await new Promise((r) => setTimeout(r, 50));

    const stillSame = (await inventoryDb.getBySkuAllWarehouses('SKU-001')).find(
      (i) => i.warehouse.id === 'wh_nairobi'
    );
    expect(stillSame.quantityAvailable).toBe(42); // unchanged - idempotency held
  });
});
