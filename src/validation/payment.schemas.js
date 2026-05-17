const Joi = require('joi');

/**
 * Validation schemas for payment endpoints
 * Following A7.2 standard error format
 */

/**
 * Schema for creating a new payment
 * POST /api/v1/payments
 */
const createPaymentSchema = Joi.object({
  merchantId: Joi.string().required().messages({
    'string.empty': 'Merchant ID is required',
    'any.required': 'Merchant ID is required',
  }),
  merchantOrderId: Joi.string().required().messages({
    'string.empty': 'Merchant Order ID is required',
    'any.required': 'Merchant Order ID is required',
  }),
  amountPaise: Joi.number().integer().positive().required().messages({
    'number.base': 'Amount must be a positive integer (in paise)',
    'number.positive': 'Amount must be greater than 0',
    'any.required': 'Amount is required',
  }),
  currency: Joi.string().uppercase().default('INR').messages({
    'string.uppercase': 'Currency must be in uppercase',
  }),
  paymentMethod: Joi.string()
    .valid('CARD', 'UPI', 'NETBANKING', 'WALLET')
    .optional()
    .messages({
      'any.only': 'Invalid payment method. Must be one of: CARD, UPI, NETBANKING, WALLET',
    }),
  metadata: Joi.object().optional().messages({
    'object.base': 'Metadata must be an object',
  }),
});

/**
 * Schema for capturing an authorized payment
 * POST /api/v1/payments/{id}/capture
 */
const capturePaymentSchema = Joi.object({
  amountPaise: Joi.number().integer().optional().messages({
    'number.base': 'Amount must be a positive integer (in paise)',
  }),
  metadata: Joi.object().optional(),
});

/**
 * Schema for voiding an authorized payment
 * POST /api/v1/payments/{id}/void
 */
const voidPaymentSchema = Joi.object({
  reason: Joi.string().optional().messages({
    'string.base': 'Reason must be a string',
  }),
});

/**
 * Schema for refunding a payment
 * POST /api/v1/payments/{id}/refund
 */
const refundPaymentSchema = Joi.object({
  amountPaise: Joi.number().integer().positive().optional().messages({
    'number.base': 'Amount must be a positive integer (in paise)',
    'number.positive': 'Amount must be greater than 0',
  }),
  reason: Joi.string().optional().messages({
    'string.base': 'Reason must be a string',
  }),
  metadata: Joi.object().optional(),
});

/**
 * Schema for payment ID parameter
 */
const paymentIdSchema = Joi.object({
  id: Joi.string().uuid().required().messages({
    'string.guid': 'Invalid payment ID format',
    'any.required': 'Payment ID is required',
  }),
});

/**
 * Schema for merchant order ID query
 */
const merchantOrderIdQuerySchema = Joi.object({
  merchant_order_id: Joi.string().required().messages({
    'string.empty': 'Merchant Order ID is required',
    'any.required': 'Merchant Order ID is required',
  }),
});

module.exports = {
  createPaymentSchema,
  capturePaymentSchema,
  voidPaymentSchema,
  refundPaymentSchema,
  paymentIdSchema,
  merchantOrderIdQuerySchema,
};
