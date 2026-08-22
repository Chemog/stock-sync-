/**
 * In-memory inventory store implementing the dataSources.inventory interface
 * that resolvers.js expects. Swappable for DynamoDB/Postgres later — keep the
 * same method signatures (getBySku, list, upsertStock) when you do.
 */

const WAREHOUSES = {
  wh_nairobi: { id: 'wh_nairobi', name: 'Nairobi Warehouse', city: 'Nairobi' },
  wh_mombasa: { id: 'wh_mombasa', name: 'Mombasa Warehouse', city: 'Mombasa' },
  wh_kisumu: { id: 'wh_kisumu', name: 'Kisumu Warehouse', city: 'Kisumu' },
};

// sku -> { name, warehouseId -> quantity }
const SEED_STOCK = {
  'SKU-001': { name: 'Wireless Mouse', quantities: { wh_nairobi: 42, wh_mombasa: 5, wh_kisumu: 0 } },
  'SKU-002': { name: 'USB-C Charger', quantities: { wh_nairobi: 0, wh_mombasa: 12, wh_kisumu: 3 } },
  'SKU-003': { name: 'Bluetooth Speaker', quantities: { wh_nairobi: 8, wh_mombasa: 0, wh_kisumu: 15 } },
};

class InventoryDb {
  constructor() {
    // key: `${sku}::${warehouseId}` -> { sku, name, quantity, warehouseId, lastUpdated }
    this._store = new Map();
    this._idempotencyKeys = new Set();
    this._seed();
  }

  _seed() {
    const now = new Date().toISOString();
    for (const [sku, { name, quantities }] of Object.entries(SEED_STOCK)) {
      for (const [warehouseId, quantity] of Object.entries(quantities)) {
        this._store.set(`${sku}::${warehouseId}`, { sku, name, quantity, warehouseId, lastUpdated: now });
      }
    }
  }

  _toStockItem(record) {
    return {
      sku: record.sku,
      name: record.name,
      quantityAvailable: record.quantity,
      warehouse: WAREHOUSES[record.warehouseId] || { id: record.warehouseId, name: record.warehouseId, city: 'Unknown' },
      lastUpdated: record.lastUpdated,
    };
  }

  // Returns the item with the highest stock across warehouses (simple default;
  // swap for a warehouse-aware aggregate query when the support tool needs it).
  async getBySku(sku) {
    const matches = [...this._store.values()].filter((r) => r.sku === sku);
    if (matches.length === 0) return null;
    const best = matches.reduce((a, b) => (b.quantity > a.quantity ? b : a));
    return this._toStockItem(best);
  }

  async getBySkuAllWarehouses(sku) {
    return [...this._store.values()]
      .filter((r) => r.sku === sku)
      .map((r) => this._toStockItem(r));
  }

  async list({ warehouseId, lowStockThreshold } = {}) {
    let records = [...this._store.values()];
    if (warehouseId) records = records.filter((r) => r.warehouseId === warehouseId);
    if (typeof lowStockThreshold === 'number') {
      records = records.filter((r) => r.quantity <= lowStockThreshold);
    }
    return records.map((r) => this._toStockItem(r));
  }

  async checkIdempotency(eventId) {
    return this._idempotencyKeys.has(eventId);
  }

  async recordIdempotencyKey(eventId) {
    this._idempotencyKeys.add(eventId);
  }

  async upsertStock(sku, warehouseId, quantity) {
    const key = `${sku}::${warehouseId}`;
    const existing = this._store.get(key);
    this._store.set(key, {
      sku,
      warehouseId,
      quantity,
      name: existing ? existing.name : sku,
      lastUpdated: new Date().toISOString(),
    });
    return this._toStockItem(this._store.get(key));
  }
}

module.exports = { InventoryDb, WAREHOUSES };
