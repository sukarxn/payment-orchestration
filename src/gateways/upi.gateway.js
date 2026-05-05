const MockPaymentGateway = require('./mock.gateway');

class UPIAdapter extends MockPaymentGateway {
  constructor({ config = {} } = {}) {
    super({
      gatewayName: 'upi',
      config,
    });
  }

  authorize(payload = {}, options = {}) {
    return this.simulate('authorize', 'collect_pending', payload, options);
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
    return this.simulate('verify', 'authorized', payload, options);
  }

  buildSuccessResponse(operation, status, payload) {
    const baseResponse = super.buildSuccessResponse(operation, status, payload);

    if (operation === 'authorize') {
      return {
        ...baseResponse,
        response: {
          ...baseResponse.response,
          flow: 'collect',
          upiId: payload.upiId || payload.vpa || 'mock@upi',
        },
      };
    }

    return baseResponse;
  }
}

UPIAdapter.SUPPORTED_SCENARIOS = MockPaymentGateway.SUPPORTED_SCENARIOS;

module.exports = UPIAdapter;
