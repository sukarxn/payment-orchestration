const express = require('express');
const pool = require('../config/database');
const PaymentController = require('../controllers/payment.controller');
const validate = require('../middleware/validate');
const {
  createPaymentSchema,
  capturePaymentSchema,
  voidPaymentSchema,
  refundPaymentSchema,
  paymentIdSchema,
  merchantOrderIdQuerySchema,
} = require('../validation/payment.schemas');

const router = express.Router();

// Initialize controller
const paymentController = new PaymentController(pool, null, null);

// Bind methods to preserve 'this' context
const createPayment = paymentController.createPayment.bind(paymentController);
const getPayment = paymentController.getPayment.bind(paymentController);
const getPaymentByMerchantOrderId = paymentController.getPaymentByMerchantOrderId.bind(paymentController);
const capturePayment = paymentController.capturePayment.bind(paymentController);
const voidPayment = paymentController.voidPayment.bind(paymentController);
const refundPayment = paymentController.refundPayment.bind(paymentController);
const getPaymentRefunds = paymentController.getPaymentRefunds.bind(paymentController);
const getPaymentTimeline = paymentController.getPaymentTimeline.bind(paymentController);

/**
 * 1. POST /api/v1/payments
 * Initiate a new payment
 */
router.post('/', validate(createPaymentSchema, 'body'), createPayment);

/**
 * 2 & 3. GET /api/v1/payments/{id} or by merchant_order_id
 * Retrieve payment details
 */
router.get('/', getPaymentByMerchantOrderId); // Check for query params first
router.get('/:id', getPayment);

/**
 * 4. POST /api/v1/payments/{id}/capture
 * Capture an authorised payment
 */
router.post('/:id/capture', validate(capturePaymentSchema, 'body'), capturePayment);

/**
 * 5. POST /api/v1/payments/{id}/void
 * Void an authorised payment
 */
router.post('/:id/void', validate(voidPaymentSchema, 'body'), voidPayment);

/**
 * 6. POST /api/v1/payments/{id}/refund
 * Initiate a refund
 */
router.post('/:id/refund', validate(refundPaymentSchema, 'body'), refundPayment);

/**
 * 7. GET /api/v1/payments/{id}/refunds
 * List refunds for a payment
 */
router.get('/:id/refunds', getPaymentRefunds);

/**
 * 8. GET /api/v1/payments/{id}/timeline
 * Get state transition history
 */
router.get('/:id/timeline', getPaymentTimeline);

module.exports = router;

