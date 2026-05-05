class PaymentGateway {
  constructor({ gatewayName, config = {} } = {}) {
    if (!gatewayName) {
      throw new TypeError('PaymentGateway requires gatewayName');
    }

    this.gatewayName = gatewayName;
    this.config = config;
  }

  getName() {
    return this.gatewayName;
  }

  getConfig() {
    return this.config;
  }

  async authorize() {
    this.#throwNotImplemented('authorize');
  }

  async capture() {
    this.#throwNotImplemented('capture');
  }

  async refund() {
    this.#throwNotImplemented('refund');
  }

  async void() {
    this.#throwNotImplemented('void');
  }

  async verify() {
    this.#throwNotImplemented('verify');
  }

  #throwNotImplemented(methodName) {
    throw new Error(
      `${this.gatewayName} gateway adapter must implement ${methodName}()`
    );
  }
}

module.exports = PaymentGateway;
