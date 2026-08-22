const { verifySignature } = require('./lib/verifySignature');

/**
 * Express-compatible webhook handler for local dev. Verifies the HMAC
 * signature against the RAW body, then hands the payload to the queue
 * (InMemoryQueue locally, real SQS in production — see server.js).
 *
 * Kept framework-agnostic in the middle (verify -> enqueue) so this same
 * logic drops into an actual Lambda handler with only the request/response
 * plumbing changed.
 */
function createWebhookHandler({ queue, secret }) {
  return async function handleStockWebhook(req, res) {
    const rawBody = req.rawBody; // set by the raw body middleware in server.js
    const signature = req.headers['x-signature-256'];

    if (!verifySignature(rawBody, signature, secret)) {
      return res.status(401).send('Invalid signature');
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch (err) {
      return res.status(400).send('Invalid JSON body');
    }

    if (!payload.eventId || !payload.sku || !payload.warehouseId || typeof payload.quantity !== 'number') {
      return res.status(400).send('Payload must include eventId, sku, warehouseId, quantity');
    }

    await queue.sendMessage({
      MessageBody: JSON.stringify(payload),
      MessageAttributes: {
        idempotencyKey: { DataType: 'String', StringValue: payload.eventId },
      },
    });

    return res.status(202).send('Accepted');
  };
}

module.exports = { createWebhookHandler };
