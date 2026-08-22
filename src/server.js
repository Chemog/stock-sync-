require('dotenv').config();

const http = require('http');
const express = require('express');
const bodyParser = require('body-parser');
const { ApolloServer } = require('@apollo/server');
const { expressMiddleware } = require('@apollo/server/express4');
const { ApolloServerPluginDrainHttpServer } = require('@apollo/server/plugin/drainHttpServer');
const { WebSocketServer } = require('ws');
const { useServer } = require('graphql-ws/lib/use/ws');
const { makeExecutableSchema } = require('@graphql-tools/schema');
const fs = require('fs');
const path = require('path');

const { resolvers } = require('./graphql/resolvers');
const { InventoryDb } = require('./lib/inventoryDb');
const { pubsub } = require('./lib/pubsub');
const { InMemoryQueue } = require('./lib/queue');
const { createWorker } = require('./stock-worker');
const { createWebhookHandler } = require('./webhook-handler');

const PORT = process.env.PORT || 4000;
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || 'dev-secret-change-me';

async function main() {
  const typeDefs = fs.readFileSync(path.join(__dirname, 'graphql', 'schema.graphql'), 'utf8');
  const schema = makeExecutableSchema({ typeDefs, resolvers });

  const inventoryDb = new InventoryDb();
  const queue = new InMemoryQueue(); // swap for real SQS client in production
  const worker = createWorker({ inventoryDb, pubsub });
  queue.onBatch((event) => worker.handler(event));

  const app = express();
  const httpServer = http.createServer(app);

  // Webhook ingress needs the RAW body for HMAC verification, so this route
  // must be registered before any JSON body-parsing middleware.
  app.post(
    '/webhooks/stock',
    bodyParser.raw({ type: '*/*' }),
    (req, res, next) => {
      req.rawBody = req.body.toString('utf8');
      next();
    },
    createWebhookHandler({ queue, secret: WEBHOOK_SECRET })
  );

  // WebSocket transport for GraphQL subscriptions
  const wsServer = new WebSocketServer({ server: httpServer, path: '/graphql' });
  const serverCleanup = useServer(
    { schema, context: () => ({ dataSources: { inventory: inventoryDb }, pubsub }) },
    wsServer
  );

  const apolloServer = new ApolloServer({
    schema,
    plugins: [
      ApolloServerPluginDrainHttpServer({ httpServer }),
      {
        async serverWillStart() {
          return {
            async drainServer() {
              await serverCleanup.dispose();
            },
          };
        },
      },
    ],
  });

  await apolloServer.start();

  app.use(
    '/graphql',
    bodyParser.json(),
    expressMiddleware(apolloServer, {
      context: async () => ({ dataSources: { inventory: inventoryDb }, pubsub }),
    })
  );

  httpServer.listen(PORT, () => {
    console.log(`Stock Sync running:`);
    console.log(`  GraphQL (queries/mutations): http://localhost:${PORT}/graphql`);
    console.log(`  GraphQL (subscriptions, ws): ws://localhost:${PORT}/graphql`);
    console.log(`  Webhook ingress:             http://localhost:${PORT}/webhooks/stock`);
  });
}

main().catch((err) => {
  console.error('Failed to start Stock Sync server:', err);
  process.exit(1);
});
