/**
 * In-memory stand-in for Amazon SQS, used for local development in
 * environments without AWS/LocalStack access.
 *
 * Mirrors the shape of the AWS SDK calls used elsewhere (sendMessage,
 * and a poll loop resembling a Lambda event source) so swapping this
 * for a real SQS client later is a one-file change, not a rewrite.
 */
class InMemoryQueue {
  constructor() {
    this._messages = [];
    this._listeners = [];
  }

  // Mirrors: sqs.sendMessage({...}).promise()
  async sendMessage({ MessageBody, MessageAttributes }) {
    const message = {
      messageId: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      body: MessageBody,
      attributes: MessageAttributes || {},
    };
    this._messages.push(message);
    this._flush();
    return { MessageId: message.messageId };
  }

  // Lets the worker subscribe to new batches, mimicking the
  // Records array shape a real Lambda SQS event source would deliver.
  onBatch(handler) {
    this._listeners.push(handler);
  }

  _flush() {
    if (this._messages.length === 0) return;
    const batch = this._messages.splice(0, this._messages.length);
    const event = { Records: batch.map((m) => ({ messageId: m.messageId, body: m.body })) };
    for (const listener of this._listeners) {
      listener(event);
    }
  }
}

module.exports = { InMemoryQueue };
