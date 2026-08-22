# Stock Sync

An event-driven inventory synchronization service. It ingests stock updates from suppliers/warehouse systems via verified webhooks, processes them reliably through a message queue and serverless workers, and exposes current inventory state through a GraphQL API with live subscriptions.

## Why this architecture

Inventory data arrives in bursts (a supplier stock take can push thousands of updates in minutes) and needs to end up consistent even when individual updates fail transiently. Rather than updating inventory synchronously inside a webhook handler, Stock Sync decouples ingestion from processing:

```
Supplier/WMS ──webhook──▶ Ingress API (HMAC signature verification)
                                │
                                ▼
                        Message Queue (SQS)
                                │
                                ▼
                Serverless Worker (retry + exponential backoff)
                    ├─ idempotent stock update
                    ├─ dead-letter queue on repeated failure
                    └─ publish "stock.updated" event
                                │
                                ▼
                GraphQL API — queries + live subscriptions
```

## Features

- **Webhook ingress with HMAC-SHA256 verification** — every inbound update is authenticated against a shared secret using a timing-safe comparison before it's trusted.
- **Message queue buffering (SQS)** — decouples bursty webhook traffic from downstream processing; provides durability and backpressure.
- **Serverless workers (Lambda)** — stateless consumers that apply stock updates, scale automatically with queue depth.
- **Retry with exponential backoff + jitter** — transient failures (throttling, timeouts, 5xx) are retried with increasing, randomized delays rather than hammering dependencies.
- **Dead-letter queue** — updates that fail repeatedly are set aside for inspection instead of blocking the queue.
- **Idempotent processing** — duplicate webhook or queue deliveries are safely no-ops, keyed on event ID.
- **GraphQL API** — flexible queries over current stock levels, plus subscriptions for real-time stock change notifications.

## Tech stack

| Layer | Technology |
|---|---|
| Webhook ingress | AWS Lambda + API Gateway |
| Message queue | Amazon SQS (+ DLQ) |
| Processing | AWS Lambda |
| API | GraphQL (Apollo Server / AWS AppSync) |
| Data store | DynamoDB / PostgreSQL (pluggable) |
| Infra as code | Terraform / AWS SAM |

## Project structure

```
stock-sync/
├── src/
│   ├── server.js               # Express + Apollo Server + WS subscriptions - the entry point
│   ├── webhook-handler.js      # verifies signature, pushes to queue
│   ├── stock-worker.js         # queue consumer, retry/backoff, idempotency, publishes updates
│   ├── graphql/
│   │   ├── schema.graphql
│   │   └── resolvers.js
│   └── lib/
│       ├── verifySignature.js
│       ├── backoff.js
│       ├── queue.js            # in-memory stand-in for SQS (local dev)
│       ├── inventoryDb.js      # in-memory stand-in for DynamoDB/Postgres (local dev)
│       └── pubsub.js
├── tests/
│   └── stock-sync.test.js
├── infra/                      # placeholder - add Terraform/SAM here for real deployment
├── .env.example
└── README.md
```

**Local dev vs. production:** `queue.js` and `inventoryDb.js` are in-memory implementations so the whole
service runs with `npm install && npm run dev` and no AWS account. For a real deployment, swap
`InMemoryQueue` for the AWS SDK's SQS client and `InventoryDb` for DynamoDB/Postgres — both keep
the same method shapes (`sendMessage`/`onBatch`, `getBySku`/`list`/`upsertStock`) so it's a
same-file swap, not a rewrite.

## Getting started

### Prerequisites

- Node.js 18+
- AWS CLI configured (or [LocalStack](https://localstack.cloud/) for local development)
- An SQS queue (or LocalStack equivalent) and its URL

### Install

```bash
git clone https://github.com/Chemog/stock-sync-.git
cd stock-sync-
npm install
```

### Configure environment

Copy `.env.example` to `.env` and set:

```bash
WEBHOOK_SECRET=your-shared-secret
STOCK_UPDATE_QUEUE_URL=https://sqs.<region>.amazonaws.com/<account-id>/stock-updates
AWS_REGION=us-east-1
DATABASE_URL=your-database-connection-string
```

### Run locally

```bash
npm run dev
```

This starts everything on one process — no AWS account or LocalStack needed for local dev:

```
GraphQL (queries/mutations): http://localhost:4000/graphql
GraphQL (subscriptions, ws): ws://localhost:4000/graphql
Webhook ingress:             http://localhost:4000/webhooks/stock
```

It comes seeded with three SKUs across the Nairobi, Mombasa, and Kisumu warehouses so you can
query and subscribe immediately without sending a webhook first.

### Run tests

```bash
npm test
```

### Deploy

```bash
sam build && sam deploy --guided
# or
terraform apply
```

## Sending a test webhook

```bash
BODY='{"eventId":"evt_123","sku":"SKU-001","quantity":42,"warehouseId":"wh_nairobi"}'
SIGNATURE=$(echo -n "$BODY" | openssl dgst -sha256 -hmac "$WEBHOOK_SECRET" | cut -d' ' -f2)

curl -X POST http://localhost:3000/webhooks/stock \
  -H "Content-Type: application/json" \
  -H "X-Signature-256: $SIGNATURE" \
  -d "$BODY"
```

## Querying stock via GraphQL

```graphql
query {
  stockItem(sku: "SKU-001") {
    sku
    quantityAvailable
    warehouse { id name }
    lastUpdated
  }
}
```

```graphql
subscription {
  stockUpdated(sku: "SKU-001") {
    sku
    quantityAvailable
  }
}
```

## Roadmap

- [ ] Multi-warehouse conflict resolution
- [ ] Webhook secret rotation support
- [ ] Rate-limit dashboard for ingress endpoint
- [ ] Batch reconciliation job against supplier snapshots

## License

MIT
