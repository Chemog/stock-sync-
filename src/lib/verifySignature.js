const crypto = require('crypto');

/**
 * Verifies an inbound webhook's HMAC-SHA256 signature using a timing-safe
 * comparison, so we don't leak information about how "close" a forged
 * signature was via response timing.
 *
 * @param {string} rawBody - the RAW request body (not parsed JSON)
 * @param {string} signatureHeader - value of the X-Signature-256 header
 * @param {string} secret - shared webhook secret
 * @returns {boolean}
 */
function verifySignature(rawBody, signatureHeader, secret) {
  if (!signatureHeader) return false;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(rawBody, 'utf8')
    .digest('hex');

  const providedBuf = Buffer.from(signatureHeader, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');

  // Buffers must be equal length before timingSafeEqual will accept them
  if (providedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

module.exports = { verifySignature };
