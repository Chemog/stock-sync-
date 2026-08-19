// resolvers.js
const resolvers = {
  Query: {
    stockItem: (_, { sku }, { dataSources }) => dataSources.inventory.getBySku(sku),
    stockItems: (_, { warehouseId, lowStockThreshold }, { dataSources }) =>
      dataSources.inventory.list({ warehouseId, lowStockThreshold }),
  },
  Subscription: {
    stockUpdated: {
      subscribe: (_, { sku }, { pubsub }) =>
        pubsub.asyncIterator(sku ? `STOCK_UPDATED.${sku}` : 'STOCK_UPDATED'),
    },
  },
};