const MockPaymentGateway = require('./mock.gateway');

class PayUAdapter extends MockPaymentGateway {
  constructor({ config = {} } = {}) {
    super({
      gatewayName: 'payu',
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

PayUAdapter.SUPPORTED_SCENARIOS = MockPaymentGateway.SUPPORTED_SCENARIOS;

module.exports = PayUAdapter;
