const { v4: uuidv4 } = require('uuid');

/**
 * Request ID middleware
 * Generates a unique UUID v4 for each request or uses the provided X-Request-ID header
 * This allows tracing requests through the entire system
 */
function requestIdMiddleware(req, res, next) {
  // Check if X-Request-ID header is provided
  const providedId = req.headers['x-request-id'];

  // If provided, validate it's a valid UUID v4
  if (providedId) {
    // Simple UUID v4 validation (can be enhanced)
    const uuidv4Regex = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (uuidv4Regex.test(providedId)) {
      req.id = providedId;
    } else {
      // Invalid format, generate new one
      req.id = uuidv4();
    }
  } else {
    // Generate new UUID v4
    req.id = uuidv4();
  }

  // Attach to response headers for client reference
  res.setHeader('X-Request-ID', req.id);

  next();
}

module.exports = requestIdMiddleware;

