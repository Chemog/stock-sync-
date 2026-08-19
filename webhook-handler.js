// webhook-handler.js (API Gateway + Lambda)
const crypto = require('crypto');

function verifySignature(rawBody, signatureHeader, secret) {
  const expected = crypto
    .createHmac('sha256', secret)
    .update(rawBody, 'utf8')
    .digest('hex');

  const provided = Buffer.from(signatureHeader || '', 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');

  if (provided.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(provided, expectedBuf); // timing-safe, avoids leaking info via response time
}

exports.handler = async (event) => {
  const rawBody = event.body; // must use RAW body, not parsed JSON
  const signature = event.headers['x-signature-256'];
  const valid = verifySignature(rawBody, signature, process.env.WEBHOOK_SECRET);

  if (!valid) {
    return { statusCode: 401, body: 'Invalid signature' };
  }

  const payload = JSON.parse(rawBody);
  await sqs.sendMessage({
    QueueUrl: process.env.STOCK_UPDATE_QUEUE_URL,
    MessageBody: JSON.stringify(payload),
    MessageAttributes: {
      idempotencyKey: { DataType: 'String', StringValue: payload.eventId }
    }
  }).promise();

  return { statusCode: 202, body: 'Accepted' };
};
/* terraform-ish config sketch
resource "aws_sqs_queue" "stock_updates" {
  name                       = "stock-updates"
  visibility_timeout_seconds = 60
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.stock_updates_dlq.arn
    maxReceiveCount     = 5
  })
}
*/