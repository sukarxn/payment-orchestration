/**
 * Webhook Event Processor - A5.5 Implementation
 *
 * Applies state machine transitions based on webhook events from payment gateways.
 * Validates webhook data and updates transaction state atomically.
 *
 * Usage:
 *   const processor = require('./webhook-event-processor');
 *   const transactionId = await processor.processWebhookEvent(client, {
 *     gateway: 'razorpay',
 *     eventType: 'payment.authorized',
 *     payload: { payment_id, status, amount, ... }
 *   });
 */

const logger = require('../utils/logger');
const AppError = require('../errors/AppError');
const { EVENTS } = require('../state-machine/events');
const { STATES } = require('../state-machine/states');
const Machine = require('../state-machine/machine');
const Transaction = require('../models/transaction.model');

/**
 * Map gateway webhook event types to state machine events
 * Different gateways use different event naming conventions
 */
const GATEWAY_EVENT_MAPPING = {
  razorpay: {
    'payment.authorized': EVENTS.AUTH_SUCCESS,
    'payment.failed': EVENTS.AUTH_FAILURE,
    'payment.captured': EVENTS.CAPTURE_SUCCESS,
    'refund.created': EVENTS.REFUND_REQUESTED,
    'refund.failed': EVENTS.REFUND_FAILED,
  },
  stripe: {
    'payment_intent.succeeded': EVENTS.AUTH_SUCCESS,
    'payment_intent.payment_failed': EVENTS.AUTH_FAILURE,
    'charge.captured': EVENTS.CAPTURE_SUCCESS,
    'charge.refunded': EVENTS.REFUND_SUCCESS,
    'charge.dispute.created': EVENTS.AUTH_FAILURE,
  },
  payu: {
    'payment.success': EVENTS.AUTH_SUCCESS,
    'payment.failure': EVENTS.AUTH_FAILURE,
    'settlement.processed': EVENTS.SETTLEMENT_CONFIRMED,
    'refund.initiated': EVENTS.REFUND_REQUESTED,
    'refund.failure': EVENTS.REFUND_FAILED,
  },
  upi: {
    'transaction.success': EVENTS.AUTH_SUCCESS,
    'transaction.failed': EVENTS.AUTH_FAILURE,
    'transaction.expired': EVENTS.AUTH_TIMEOUT,
    'refund.success': EVENTS.REFUND_SUCCESS,
    'refund.failure': EVENTS.REFUND_FAILED,
  },
};

/**
 * Extract gateway reference (unique payment ID) from webhook payload
 * Each gateway uses different field names
 */
function extractGatewayReference(gateway, payload) {
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  switch (gateway.toLowerCase()) {
    case 'razorpay':
      // Razorpay: payload.payment.id
      return payload.payment?.id || null;

    case 'stripe':
      // Stripe: payload.data.object.id or payload.data.object.charge
      return (
        payload.data?.object?.id ||
        payload.data?.object?.charge ||
        null
      );

    case 'payu':
      // PayU: payload.transactionId or txnId
      return (
        payload.transactionId ||
        payload.txnId ||
        null
      );

    case 'upi':
      // UPI: payload.rrn (Reference Receipt Number)
      return payload.rrn || payload.utr || null;

    default:
      return null;
  }
}

/**
 * Extract amount from webhook payload (in smallest currency unit, e.g., paise for INR)
 */
function extractAmountPaise(gateway, payload) {
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  switch (gateway.toLowerCase()) {
    case 'razorpay':
      // Razorpay: amount in paise
      return payload.payment?.amount || null;

    case 'stripe':
      // Stripe: amount_received in cents (convert to paise: cents * 0.83)
      // For INR: 1 paise = 0.01 cents, so multiply by 100 / 1.2
      const stripeCents = payload.data?.object?.amount_received;
      return stripeCents ? Math.round(stripeCents * 83) : null;

    case 'payu':
      // PayU: amount in base units, need to convert to paise
      return payload.amount ? Math.round(payload.amount * 100) : null;

    case 'upi':
      // UPI: amount in rupees, convert to paise
      return payload.amount ? Math.round(payload.amount * 100) : null;

    default:
      return null;
  }
}

/**
 * Extract payment method from webhook payload
 */
function extractPaymentMethod(gateway, payload) {
  if (!payload || typeof payload !== 'object') {
    return 'UNKNOWN';
  }

  switch (gateway.toLowerCase()) {
    case 'razorpay':
      return payload.payment?.method?.toUpperCase() || 'CARD';

    case 'stripe':
      const paymentMethod = payload.data?.object?.payment_method_types?.[0];
      return paymentMethod?.toUpperCase() || 'CARD';

    case 'payu':
      return payload.paymentMethod?.toUpperCase() || 'CARD';

    case 'upi':
      return 'UPI';

    default:
      return 'UNKNOWN';
  }
}

/**
 * Validate webhook payload has required fields
 */
function validateWebhookPayload(gateway, payload) {
  const gatewayRef = extractGatewayReference(gateway, payload);
  if (!gatewayRef) {
    throw new AppError(
      `Could not extract gateway reference from ${gateway} webhook`,
      400,
      'WEBHOOK_INVALID_REFERENCE'
    );
  }

  return { gatewayRef };
}

/**
 * Find transaction by gateway reference and validate it
 */
async function findTransactionByGatewayReference(client, gateway, gatewayRef) {
  const result = await client.query(
    `SELECT
      id,
      merchant_id,
      merchant_order_id,
      amount_paise,
      currency,
      state,
      payment_method,
      gateway_reference,
      created_at,
      updated_at
     FROM transactions
     WHERE gateway_reference = $1
     FOR UPDATE`,
    [gatewayRef]
  );

  if (result.rowCount === 0) {
    logger.warn(
      { gateway, gatewayRef },
      'Transaction not found for webhook gateway reference'
    );
    throw new AppError(
      `Transaction not found for gateway reference: ${gatewayRef}`,
      400,
      'WEBHOOK_TRANSACTION_NOT_FOUND'
    );
  }

  const row = result.rows[0];
  return Transaction.fromRow(row);
}

/**
 * Validate webhook amount matches transaction amount
 */
function validateAmount(transaction, webhookAmountPaise, gateway) {
  if (!webhookAmountPaise) {
    logger.warn({ gateway }, 'Could not extract amount from webhook');
    return; // Skip validation if not available
  }

  const txnAmount = BigInt(transaction.amountPaise);
  const webhookAmount = BigInt(webhookAmountPaise);

  if (txnAmount !== webhookAmount) {
    logger.error(
      {
        transactionId: transaction.id,
        transactionAmount: txnAmount.toString(),
        webhookAmount: webhookAmount.toString(),
        gateway,
      },
      'Webhook amount mismatch - potential fraud attempt'
    );

    throw new AppError(
      `Amount mismatch: transaction=${txnAmount}, webhook=${webhookAmount}`,
      400,
      'WEBHOOK_AMOUNT_MISMATCH'
    );
  }
}

/**
 * Map webhook event to state machine event
 */
function getStateTransitionEvent(gateway, webhookEventType) {
  const mapping = GATEWAY_EVENT_MAPPING[gateway.toLowerCase()];
  if (!mapping) {
    throw new AppError(
      `Unknown gateway: ${gateway}`,
      400,
      'WEBHOOK_UNKNOWN_GATEWAY'
    );
  }

  const machineEvent = mapping[webhookEventType];
  if (!machineEvent) {
    logger.warn(
      { gateway, webhookEventType },
      'Unknown webhook event type - no state transition'
    );
    return null;
  }

  return machineEvent;
}

/**
 * Process webhook event and apply state transition
 *
 * @param {object} client - PostgreSQL transaction client
 * @param {object} options
 *   - gateway: 'razorpay' | 'stripe' | 'payu' | 'upi'
 *   - eventType: Gateway-specific event type (e.g., 'payment.authorized')
 *   - payload: Raw webhook payload
 *   - eventId: (optional) Webhook event ID for audit trail
 *
 * @returns {Promise<object>}
 *   - transactionId: Updated transaction ID
 *   - fromState: Previous state
 *   - toState: New state
 *   - event: State machine event applied
 *   - applied: Whether transition was applied
 *   - reason: (if not applied) Why transition wasn't applied
 */
async function processWebhookEvent(client, options) {
  const { gateway, eventType, payload, eventId } = options;

  if (!gateway || !eventType || !payload) {
    throw new AppError(
      'Missing required parameters: gateway, eventType, payload',
      400,
      'WEBHOOK_INVALID_REQUEST'
    );
  }

  logger.debug(
    { gateway, eventType, eventId },
    'Processing webhook event'
  );

  // Step 1: Validate webhook payload
  validateWebhookPayload(gateway, payload);
  const gatewayRef = extractGatewayReference(gateway, payload);

  // Step 2: Find transaction by gateway reference
  const transaction = await findTransactionByGatewayReference(
    client,
    gateway,
    gatewayRef
  );

  logger.debug(
    { transactionId: transaction.id, gateway, state: transaction.state },
    'Found transaction for webhook'
  );

  // Step 3: Validate amount matches
  const webhookAmount = extractAmountPaise(gateway, payload);
  validateAmount(transaction, webhookAmount, gateway);

  // Step 4: Get state machine event
  const machineEvent = getStateTransitionEvent(gateway, eventType);

  if (!machineEvent) {
    logger.info(
      {
        transactionId: transaction.id,
        gateway,
        eventType,
      },
      'Webhook event has no state transition - ignoring'
    );

    return {
      transactionId: transaction.id,
      fromState: transaction.state,
      toState: transaction.state,
      event: eventType,
      applied: false,
      reason: 'No state transition for this event type',
    };
  }

  // Step 5: Apply state transition via state machine
  const paymentMethod = extractPaymentMethod(gateway, payload);

  const transitionResult = await Machine.transitionTransaction({
    client, // Use same transaction client for atomicity
    transactionId: transaction.id,
    event: machineEvent,
    actor: 'WEBHOOK',
    gatewayReference: gatewayRef,
    gatewayResponse: payload,
    metadata: {
      gateway,
      webhookEventType: eventType,
      webhookEventId: eventId,
      amountPaise: webhookAmount,
      paymentMethod,
      timestamp: new Date().toISOString(),
    },
  });

  logger.info(
    {
      transactionId: transaction.id,
      fromState: transitionResult.fromState,
      toState: transitionResult.toState,
      gateway,
      eventType,
      applied: transitionResult.applied,
    },
    'Webhook event processed'
  );

  return {
    ...transitionResult,
    gateway,
    webhookEventType: eventType,
  };
}

module.exports = {
  processWebhookEvent,
  extractGatewayReference,
  extractAmountPaise,
  extractPaymentMethod,
  validateAmount,
  validateWebhookPayload,
  findTransactionByGatewayReference,
  getStateTransitionEvent,
  GATEWAY_EVENT_MAPPING,
};
