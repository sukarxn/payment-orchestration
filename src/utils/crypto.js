const crypto = require('crypto');

/**
 * Safely compare HMAC signatures
 * Prevents timing-based attacks
 */
function timingSafeEqual(a, b) {
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);
  
  if (bufferA.length !== bufferB.length) {
    return false;
  }
  
  return crypto.timingSafeEqual(bufferA, bufferB);
}

module.exports = {
  timingSafeEqual,
};
