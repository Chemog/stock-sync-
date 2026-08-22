const RETRYABLE_CODES = ['ThrottlingException', 'ServiceUnavailable', 'ETIMEDOUT'];

function isRetryable(err) {
  return (
    RETRYABLE_CODES.includes(err.code) ||
    (err.statusCode >= 500 && err.statusCode < 600)
  );
}

/**
 * Retries fn() with exponential backoff + full jitter, so retries from many
 * concurrent workers don't all land on the same delay and hammer the
 * downstream dependency at once.
 */
async function withBackoff(fn, { maxRetries = 5, baseDelayMs = 200 } = {}) {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      attempt++;
      if (attempt > maxRetries || !isRetryable(err)) throw err;

      const backoff = baseDelayMs * 2 ** attempt;
      const jitter = Math.random() * backoff * 0.5;
      const delay = backoff + jitter;

      console.warn(`Retry ${attempt}/${maxRetries} after ${Math.round(delay)}ms — ${err.message}`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}

module.exports = { withBackoff, isRetryable };
