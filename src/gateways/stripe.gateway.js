const MockPaymentGateway = require('./mock.gateway');

class StripeAdapter extends MockPaymentGateway {
  constructor({ config = {} } = {}) {
    super({
      gatewayName: 'stripe',
      config,
    });
  }

  authorize(payload = {}, options = {}) {
    return this.simulate('authorize', 'authorized', payload, options);
  }

  capture(payload = {}, options = {}) {
    return this.simulate('capture', 'captured', payload, options);
  }

  refund(payload = {}, options = {}) {
    return this.simulate('refund', 'refunded', payload, options);
  }

  void(payload = {}, options = {}) {
    return this.simulate('void', 'voided', payload, options);
  }

  verify(payload = {}, options = {}) {
    return this.simulate('verify', 'verified', payload, options);
  }
}

StripeAdapter.SUPPORTED_SCENARIOS = MockPaymentGateway.SUPPORTED_SCENARIOS;

module.exports = StripeAdapter;
