const { AppError } = require('../errors');
const logger = require('../utils/logger');
const { EVENTS } = require('../state-machine/events');
const Machine = require('../state-machine/machine');
const GatewayRouter = require('../services/routing.service');
const TransactionRepository = require('../repositories/transaction.repo');
const RazorpayAdapter = require('../gateways/razorpay.gateway');
const StripeAdapter = require('../gateways/stripe.gateway');
const PayUAdapter = require('../gateways/payu.gateway');
const UPIAdapter = require('../gateways/upi.gateway');

const GATEWAY_ADAPTERS = Object.freeze({
  razorpay: RazorpayAdapter,
  stripe: StripeAdapter,
  payu: PayUAdapter,
  upi: UPIAdapter,
});

function parseMetadataField(value) {
  if (!value) {
    return {};
  }

  if (typeof value === 'object') {
    return value;
  }

  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch (_) {
      return {};
    }
  }

  return {};
}

function mapTransactionRow(row, extras = {}) {
  return {
    id: row.id,
    merchantId: row.merchant_id,
    merchantOrderId: row.merchant_order_id,
    amountPaise: row.amount_paise,
    currency: row.currency,
    state: row.state,
    paymentMethod: row.payment_method,
    gatewayReference: row.gateway_reference,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...extras,
  };
}

/**
 * Payment Controller
 * Handles all payment-related endpoints
 */
class PaymentController {
  constructor(pool, gatewayManager, stateMachine) {
    this.pool = pool;
    this.gatewayManager = gatewayManager;
    this.stateMachine = stateMachine || Machine;
    this.transactionRepo = new TransactionRepository(pool);
  }

  resolveRoute(paymentMethod) {
    const normalizedMethod = String(paymentMethod || 'CARD').toLowerCase();
    const gateways = GatewayRouter.DEFAULT_GATEWAYS || {};

    for (const [gateway, config] of Object.entries(gateways)) {
      const isGatewayUp = (config.health || 'down') !== 'down';
      const supportsMethod = Array.isArray(config.supportedPaymentMethods)
        && config.supportedPaymentMethods.includes(normalizedMethod);

      if (isGatewayUp && supportsMethod) {
        return { gateway, reason: 'payment_method_supported' };
      }
    }

    return { gateway: null, reason: `no_gateway_for_${normalizedMethod}` };
  }

  getGatewayAdapter(gateway) {
    if (this.gatewayManager?.getGateway) {
      return this.gatewayManager.getGateway(gateway);
    }

    if (this.gatewayManager?.[gateway]) {
      return this.gatewayManager[gateway];
    }

    const Adapter = GATEWAY_ADAPTERS[gateway];
    return Adapter ? new Adapter() : null;
  }

  buildAuthorizePayload(transaction, paymentMethod) {
    return {
      paymentId: transaction.id,
      transactionId: transaction.id,
      merchantId: transaction.merchant_id,
      merchantOrderId: transaction.merchant_order_id,
      amountPaise: transaction.amount_paise,
      currency: transaction.currency,
      paymentMethod,
    };
  }

  isGatewayTimeout(error) {
    const gatewayDetails = error?.details?.gateway_error_description || {};
    return error?.statusCode === 504 || gatewayDetails.statusCode === 504;
  }

  async authorizeSelectedRoute({ client, transaction, gateway, paymentMethod, requestId }) {
    const adapter = this.getGatewayAdapter(gateway);

    if (!adapter?.authorize) {
      await this.stateMachine.transitionTransaction({
        client,
        transactionId: transaction.id,
        event: EVENTS.AUTH_FAILURE,
        actor: 'INTERNAL',
        gatewayReference: gateway,
        metadata: {
          requestId,
          selectedGateway: gateway,
          reason: 'missing_authorize_adapter',
        },
      });
      return;
    }

    const payload = this.buildAuthorizePayload(transaction, paymentMethod);

    try {
      const gatewayResult = await adapter.authorize(payload);
      const gatewayReference = gatewayResult.gatewayReference || gatewayResult.response?.id || gateway;

      await client.query(
        `UPDATE transactions SET gateway_reference = $1, updated_at = NOW() WHERE id = $2`,
        [gatewayReference, transaction.id]
      );

      if (gatewayResult.ok === false) {
        await this.stateMachine.transitionTransaction({
          client,
          transactionId: transaction.id,
          event: EVENTS.AUTH_FAILURE,
          actor: 'GATEWAY',
          gatewayReference,
          gatewayResponse: gatewayResult.response,
          metadata: {
            requestId,
            selectedGateway: gateway,
            status: gatewayResult.status,
          },
        });
        return;
      }

      if (gatewayResult.status === 'collect_pending') {
        return;
      }

      await this.stateMachine.transitionTransaction({
        client,
        transactionId: transaction.id,
        event: EVENTS.AUTH_SUCCESS,
        actor: 'GATEWAY',
        gatewayReference,
        gatewayResponse: gatewayResult.response,
        metadata: {
          requestId,
          selectedGateway: gateway,
          status: gatewayResult.status,
        },
      });
    } catch (error) {
      await this.stateMachine.transitionTransaction({
        client,
        transactionId: transaction.id,
        event: this.isGatewayTimeout(error) ? EVENTS.AUTH_TIMEOUT : EVENTS.AUTH_FAILURE,
        actor: 'GATEWAY',
        gatewayReference: gateway,
        gatewayResponse: {
          message: error.message,
          code: error.code,
          details: error.details,
        },
        metadata: {
          requestId,
          selectedGateway: gateway,
          errorCode: error.code,
        },
      });
    }
  }

  /**
   * POST /api/v1/payments
   * Initiate a new payment
   */
  async createPayment(req, res, next) {
    const client = await this.pool.connect();
    const requestId = req.id;

    try {
      await client.query('BEGIN');

      const {
        merchantId,
        merchantOrderId,
        amountPaise,
        currency,
        paymentMethod,
        metadata,
      } = req.body;
      const effectivePaymentMethod = paymentMethod || 'CARD';

      logger.info(
        {
          merchantId,
          merchantOrderId,
          amountPaise,
          requestId,
        },
        'Creating payment'
      );

      // Create transaction
      const result = await client.query(
        `INSERT INTO transactions (merchant_id, merchant_order_id, amount_paise, currency, state, payment_method, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())
         RETURNING id, merchant_id, merchant_order_id, amount_paise, currency, state, payment_method, created_at, updated_at`,
        [merchantId, merchantOrderId, amountPaise, currency, 'CREATED', effectivePaymentMethod]
      );

      const transaction = result.rows[0];

      // Log state transition
      await client.query(
        `INSERT INTO transaction_state_log (transaction_id, event, from_state, to_state, metadata, created_at)
         VALUES ($1, $2, $3, $4, $5, NOW())`,
        [transaction.id, EVENTS.CREATE_PAYMENT, null, 'CREATED', JSON.stringify(metadata || {})]
      );

      // Transition into routing flow immediately after creation.
      const routeDecision = this.resolveRoute(effectivePaymentMethod);
      await this.stateMachine.transitionTransaction({
        client,
        transactionId: transaction.id,
        event: EVENTS.SELECT_ROUTE,
        actor: 'INTERNAL',
        metadata: {
          ...(metadata || {}),
          requestId,
          paymentMethod: effectivePaymentMethod,
          routeDecision: routeDecision.reason,
        },
      });

      if (routeDecision.gateway) {
        await client.query(
          `UPDATE transactions SET gateway_reference = $1, updated_at = NOW() WHERE id = $2`,
          [routeDecision.gateway, transaction.id]
        );

        await this.stateMachine.transitionTransaction({
          client,
          transactionId: transaction.id,
          event: EVENTS.AUTH_REQUESTED,
          actor: 'INTERNAL',
          gatewayReference: routeDecision.gateway,
          metadata: {
            requestId,
            selectedGateway: routeDecision.gateway,
            routeDecision: routeDecision.reason,
          },
        });

        await this.authorizeSelectedRoute({
          client,
          transaction,
          gateway: routeDecision.gateway,
          paymentMethod: effectivePaymentMethod,
          requestId,
        });
      } else {
        await this.stateMachine.transitionTransaction({
          client,
          transactionId: transaction.id,
          event: EVENTS.ROUTE_FAILED,
          actor: 'INTERNAL',
          metadata: {
            requestId,
            paymentMethod: effectivePaymentMethod,
            routeDecision: routeDecision.reason,
          },
        });
      }

      const updatedTransactionResult = await client.query(
        `SELECT id, merchant_id, merchant_order_id, amount_paise, currency, state, payment_method, gateway_reference, created_at, updated_at
         FROM transactions
         WHERE id = $1`,
        [transaction.id]
      );
      const updatedTransaction = updatedTransactionResult.rows[0];

      // Commit transaction
      await client.query('COMMIT');

      logger.info(
        { transactionId: transaction.id, state: updatedTransaction.state, requestId },
        'Payment created successfully'
      );

      res.status(201).json({
        success: true,
        data: {
          id: updatedTransaction.id,
          merchantId: updatedTransaction.merchant_id,
          merchantOrderId: updatedTransaction.merchant_order_id,
          amountPaise: updatedTransaction.amount_paise,
          currency: updatedTransaction.currency,
          state: updatedTransaction.state,
          paymentMethod: updatedTransaction.payment_method,
          gatewayReference: updatedTransaction.gateway_reference,
          createdAt: updatedTransaction.created_at,
          updatedAt: updatedTransaction.updated_at,
        },
        requestId,
      });
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch (_) {
        // Preserve the original error.
      }
      logger.error(
        { error: error.message, requestId },
        'Failed to create payment'
      );
      next(
        new AppError(
          'PAYMENT_CREATION_FAILED',
          'Failed to create payment',
          500,
          { error: error.message }
        )
      );
    } finally {
      client.release();
    }
  }

  /**
   * GET /api/v1/payments/{id}
   * Retrieve payment details by ID
   */
  async getPayment(req, res, next) {
    try {
      const { id } = req.params;
      const requestId = req.id;

      const result = await this.pool.query(
        `SELECT id, merchant_id, merchant_order_id, amount_paise, currency, state, payment_method, gateway_reference, created_at, updated_at
         FROM transactions
         WHERE id = $1`,
        [id]
      );

      if (result.rows.length === 0) {
        throw new AppError(
          'PAYMENT_NOT_FOUND',
          `Payment with ID ${id} not found`,
          404
        );
      }

      const transaction = result.rows[0];

      res.json({
        success: true,
        data: {
          id: transaction.id,
          merchantId: transaction.merchant_id,
          merchantOrderId: transaction.merchant_order_id,
          amountPaise: transaction.amount_paise,
          currency: transaction.currency,
          state: transaction.state,
          paymentMethod: transaction.payment_method,
          gatewayReference: transaction.gateway_reference,
          createdAt: transaction.created_at,
          updatedAt: transaction.updated_at,
        },
        requestId,
      });
    } catch (error) {
      if (error instanceof AppError) {
        next(error);
      } else {
        next(
          new AppError(
            'PAYMENT_RETRIEVAL_FAILED',
            'Failed to retrieve payment',
            500
          )
        );
      }
    }
  }

  /**
   * GET /api/v1/payments
   * List all payments or retrieve by merchant_order_id/merchantId/state
   * Supports optional filters: merchant_order_id, merchantId, state, limit, offset
   */
  async getPaymentByMerchantOrderId(req, res, next) {
    try {
      const { merchant_order_id, merchantId, state, limit = 100, offset = 0 } = req.query;
      const requestId = req.id;

      let query = `SELECT id, merchant_id, merchant_order_id, amount_paise, currency, state, payment_method, gateway_reference, created_at, updated_at
                   FROM transactions
                   WHERE 1=1`;
      const params = [];
      let paramIndex = 1;

      // If merchant_order_id is provided, search by that (single result)
      if (merchant_order_id) {
        query += ` AND merchant_order_id = $${paramIndex}`;
        params.push(merchant_order_id);
        paramIndex++;
        query += ` LIMIT 1`;

        const result = await this.pool.query(query, params);

        if (result.rows.length === 0) {
          throw new AppError(
            'PAYMENT_NOT_FOUND',
            `Payment with merchant order ID ${merchant_order_id} not found`,
            404
          );
        }

        const transaction = result.rows[0];

        return res.json({
          success: true,
          data: {
            id: transaction.id,
            merchantId: transaction.merchant_id,
            merchantOrderId: transaction.merchant_order_id,
            amountPaise: transaction.amount_paise,
            currency: transaction.currency,
            state: transaction.state,
            paymentMethod: transaction.payment_method,
            gatewayReference: transaction.gateway_reference,
            createdAt: transaction.created_at,
            updatedAt: transaction.updated_at,
          },
          requestId,
        });
      }

      // Build filter conditions for list queries
      if (merchantId) {
        query += ` AND merchant_id = $${paramIndex}`;
        params.push(merchantId);
        paramIndex++;
      }

      if (state) {
        query += ` AND state = $${paramIndex}`;
        params.push(state);
        paramIndex++;
      }

      // Add pagination
      query += ` ORDER BY created_at DESC LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`;
      params.push(parseInt(limit), parseInt(offset));

      const result = await this.pool.query(query, params);

      const transactions = result.rows.map(row => ({
        id: row.id,
        merchantId: row.merchant_id,
        merchantOrderId: row.merchant_order_id,
        amountPaise: row.amount_paise,
        currency: row.currency,
        state: row.state,
        paymentMethod: row.payment_method,
        gatewayReference: row.gateway_reference,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));

      res.json({
        success: true,
        data: transactions,
        requestId,
      });
    } catch (error) {
      if (error instanceof AppError) {
        next(error);
      } else {
        next(
          new AppError(
            'PAYMENT_RETRIEVAL_FAILED',
            'Failed to retrieve payment',
            500
          )
        );
      }
    }
  }

  /**
   * POST /api/v1/payments/{id}/capture
   * Capture an authorised payment
   */
  async capturePayment(req, res, next) {
    const client = await this.pool.connect();

    try {
      const { id } = req.params;
      const { amountPaise } = req.body;
      const requestId = req.id;

      logger.info(
        { paymentId: id, amountPaise, requestId },
        'Capturing payment'
      );

      await client.query('BEGIN');

      const result = await client.query(
        `SELECT id, state, amount_paise FROM transactions WHERE id = $1 FOR UPDATE`,
        [id]
      );

      if (result.rows.length === 0) {
        throw new AppError('PAYMENT_NOT_FOUND', 'Payment not found', 404);
      }

      const transaction = result.rows[0];
      const captureAmount = Number(amountPaise || transaction.amount_paise);
      const originalAmount = Number(transaction.amount_paise);

      if (captureAmount > originalAmount) {
        throw new AppError(
          'INVALID_AMOUNT',
          'Capture amount exceeds original payment amount',
          400
        );
      }

      await this.stateMachine.transitionTransaction({
        client,
        transactionId: id,
        event: EVENTS.CAPTURE_REQUESTED,
        actor: 'API',
        metadata: {
          requestId,
          amountRequested: captureAmount,
        },
      });

      await this.stateMachine.transitionTransaction({
        client,
        transactionId: id,
        event: captureAmount < originalAmount ? EVENTS.CAPTURE_PARTIAL : EVENTS.CAPTURE_SUCCESS,
        actor: 'API',
        metadata: {
          requestId,
          amountCaptured: captureAmount,
        },
      });

      const updatedResult = await client.query(
        `SELECT id, merchant_id, merchant_order_id, amount_paise, currency, state, payment_method, gateway_reference, created_at, updated_at
         FROM transactions
         WHERE id = $1`,
        [id]
      );

      await client.query('COMMIT');

      res.json({
        success: true,
        data: mapTransactionRow(updatedResult.rows[0], {
          amountCaptured: captureAmount,
        }),
        requestId,
      });
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch (_) {
        // Preserve the original error.
      }

      if (error instanceof AppError) {
        next(error);
      } else {
        next(
          new AppError(
            'CAPTURE_FAILED',
            'Failed to capture payment',
            500
          )
        );
      }
    } finally {
      client.release();
    }
  }

  /**
   * POST /api/v1/payments/{id}/void
   * Void an authorised payment
   */
  async voidPayment(req, res, next) {
    const client = await this.pool.connect();

    try {
      const { id } = req.params;
      const { reason } = req.body;
      const requestId = req.id;

      logger.info(
        { paymentId: id, reason, requestId },
        'Voiding payment'
      );

      await client.query('BEGIN');

      const result = await client.query(
        `SELECT id, state FROM transactions WHERE id = $1 FOR UPDATE`,
        [id]
      );

      if (result.rows.length === 0) {
        throw new AppError('PAYMENT_NOT_FOUND', 'Payment not found', 404);
      }
      await this.stateMachine.transitionTransaction({
        client,
        transactionId: id,
        event: EVENTS.VOID_REQUESTED,
        actor: 'API',
        metadata: {
          requestId,
          reason,
        },
      });

      await this.stateMachine.transitionTransaction({
        client,
        transactionId: id,
        event: EVENTS.VOID_SUCCESS,
        actor: 'API',
        metadata: {
          requestId,
          reason,
        },
      });

      const updatedResult = await client.query(
        `SELECT id, merchant_id, merchant_order_id, amount_paise, currency, state, payment_method, gateway_reference, created_at, updated_at
         FROM transactions
         WHERE id = $1`,
        [id]
      );

      await client.query('COMMIT');

      res.json({
        success: true,
        data: mapTransactionRow(updatedResult.rows[0]),
        requestId,
      });
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch (_) {
        // Preserve the original error.
      }

      if (error instanceof AppError) {
        next(error);
      } else {
        next(
          new AppError('VOID_FAILED', 'Failed to void payment', 500)
        );
      }
    } finally {
      client.release();
    }
  }

  /**
   * POST /api/v1/payments/{id}/refund
   * Initiate a refund
   */
  async refundPayment(req, res, next) {
    const client = await this.pool.connect();

    try {
      const { id } = req.params;
      const { amountPaise, reason } = req.body;
      const requestId = req.id;

      logger.info(
        { paymentId: id, amountPaise, reason, requestId },
        'Refunding payment'
      );

      await client.query('BEGIN');

      const result = await client.query(
        `SELECT id, state, amount_paise FROM transactions WHERE id = $1 FOR UPDATE`,
        [id]
      );

      if (result.rows.length === 0) {
        throw new AppError('PAYMENT_NOT_FOUND', 'Payment not found', 404);
      }

      const transaction = result.rows[0];

      // Validate refund amount
      const refundAmount = Number(amountPaise || transaction.amount_paise);
      const originalAmount = Number(transaction.amount_paise);
      if (refundAmount > originalAmount) {
        throw new AppError(
          'INVALID_AMOUNT',
          'Refund amount exceeds original payment amount',
          400
        );
      }

      await this.stateMachine.transitionTransaction({
        client,
        transactionId: id,
        event: EVENTS.REFUND_REQUESTED,
        actor: 'API',
        metadata: {
          requestId,
          amountRequested: refundAmount,
          reason,
        },
      });

      await this.stateMachine.transitionTransaction({
        client,
        transactionId: id,
        event: refundAmount < originalAmount ? EVENTS.REFUND_PARTIAL : EVENTS.REFUND_SUCCESS,
        actor: 'API',
        metadata: {
          requestId,
          amountRefunded: refundAmount,
          reason,
        },
      });

      const updatedResult = await client.query(
        `SELECT id, merchant_id, merchant_order_id, amount_paise, currency, state, payment_method, gateway_reference, created_at, updated_at
         FROM transactions
         WHERE id = $1`,
        [id]
      );

      await client.query('COMMIT');

      res.status(201).json({
        success: true,
        data: mapTransactionRow(updatedResult.rows[0], {
          amountRefunded: refundAmount,
        }),
        requestId,
      });
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch (_) {
        // Preserve the original error.
      }

      if (error instanceof AppError) {
        next(error);
      } else {
        next(
          new AppError(
            'REFUND_FAILED',
            'Failed to refund payment',
            500
          )
        );
      }
    } finally {
      client.release();
    }
  }

  /**
   * GET /api/v1/payments/{id}/refunds
   * List refunds for a payment
   */
  async getPaymentRefunds(req, res, next) {
    try {
      const { id } = req.params;
      const requestId = req.id;

      // Get refund state log entries
      const result = await this.pool.query(
        `SELECT id, transaction_id, event, from_state, to_state, metadata, created_at
         FROM transaction_state_log
         WHERE transaction_id = $1 AND event IN ($2, $3)
         ORDER BY created_at DESC`,
        [id, EVENTS.REFUND_SUCCESS, EVENTS.REFUND_PARTIAL]
      );

      const refunds = result.rows.map((row) => {
        const metadata = parseMetadataField(row.metadata);
        return {
          id: row.id,
          transactionId: row.transaction_id,
          amountRefunded: metadata.amountRefunded,
          reason: metadata.reason,
          state: row.to_state,
          createdAt: row.created_at,
        };
      });

      res.json({
        success: true,
        data: {
          paymentId: id,
          refunds,
          totalRefunds: refunds.length,
        },
        requestId,
      });
    } catch (error) {
      next(
        new AppError(
          'REFUND_LIST_FAILED',
          'Failed to retrieve refunds',
          500
        )
      );
    }
  }

  /**
   * GET /api/v1/payments/{id}/timeline
   * Get state transition history
   */
  async getPaymentTimeline(req, res, next) {
    try {
      const { id } = req.params;
      const requestId = req.id;

      const result = await this.pool.query(
        `SELECT id, transaction_id, event, from_state, to_state, metadata, created_at
         FROM transaction_state_log
         WHERE transaction_id = $1
         ORDER BY created_at ASC`,
        [id]
      );

      const timeline = result.rows.map((row) => ({
        event: row.event,
        fromState: row.from_state,
        toState: row.to_state,
        metadata: parseMetadataField(row.metadata),
        timestamp: row.created_at,
      }));

      res.json({
        success: true,
        data: {
          paymentId: id,
          timeline,
          totalEvents: timeline.length,
        },
        requestId,
      });
    } catch (error) {
      next(
        new AppError(
          'TIMELINE_RETRIEVAL_FAILED',
          'Failed to retrieve payment timeline',
          500
        )
      );
    }
  }
}

module.exports = PaymentController;
