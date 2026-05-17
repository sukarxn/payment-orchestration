const { ValidationError } = require('../errors');
const logger = require('../utils/logger');

/**
 * Validation middleware factory
 * Creates middleware that validates request data against a Joi schema
 * Returns standardized validation errors in A7.2 format
 * 
 * Usage:
 * router.post('/endpoint', validate(schema, 'body'), controller)
 * router.get('/endpoint/:id', validate(schema, 'params'), controller)
 */
function validate(schema, source = 'body') {
  return (req, res, next) => {
    try {
      const dataToValidate = req[source];
      const { error, value } = schema.validate(dataToValidate, {
        abortEarly: false, // Collect all errors
        stripUnknown: true, // Remove unknown fields
        convert: true, // Type conversion
      });

      if (error) {
        // Format validation errors for A7.2 response
        const errors = error.details.map((detail) => ({
          field: detail.path.join('.'),
          message: detail.message,
          code: detail.code,
        }));

        logger.warn(
          {
            source,
            fieldCount: errors.length,
            fields: errors.map(e => e.field),
            requestId: req.id,
            path: req.path,
          },
          'Validation error'
        );

        // Create validation error with details
        throw new ValidationError(
          'Request validation failed',
          errors
        );
      }

      // Attach validated data back to request
      req[source] = value;
      next();
    } catch (err) {
      if (err instanceof ValidationError) {
        next(err);
      } else {
        next(
          new ValidationError(
            'Request validation failed',
            [{ field: 'unknown', message: err.message }]
          )
        );
      }
    }
  };
}

module.exports = validate;
