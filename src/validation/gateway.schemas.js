const Joi = require('joi');

/**
 * Validation schemas for gateway endpoints
 */

const gatewayNameSchema = Joi.object({
  name: Joi.string()
    .valid('razorpay', 'stripe', 'payu', 'upi', 'mock')
    .required()
    .messages({
      'any.only': 'Invalid gateway name. Must be one of: razorpay, stripe, payu, upi, mock',
      'any.required': 'Gateway name is required',
    }),
});

/**
 * Schema for updating gateway configuration
 * PUT /api/v1/gateways/{name}/config
 */
const updateGatewayConfigSchema = Joi.object({
  config: Joi.object().required().messages({
    'object.base': 'Config must be an object',
    'any.required': 'Config is required',
  }),
  enabled: Joi.boolean().optional(),
  priority: Joi.number().integer().min(1).optional().messages({
    'number.min': 'Priority must be at least 1',
  }),
});

/**
 * Schema for routing configuration
 * GET/PUT /api/v1/routing/config
 */
const routingConfigSchema = Joi.object({
  routes: Joi.array()
    .items(
      Joi.object({
        gateway: Joi.string().required(),
        weight: Joi.number().min(0).max(100).required().messages({
          'number.min': 'Weight must be between 0 and 100',
          'number.max': 'Weight must be between 0 and 100',
        }),
        conditions: Joi.object().optional(),
      })
    )
    .required()
    .messages({
      'array.base': 'Routes must be an array',
      'any.required': 'Routes configuration is required',
    }),
  fallbackGateway: Joi.string().optional(),
});

module.exports = {
  gatewayNameSchema,
  updateGatewayConfigSchema,
  routingConfigSchema,
};
