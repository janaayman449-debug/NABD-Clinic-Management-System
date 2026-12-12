/**
 * NABD payment strategies.
 *
 * DESIGN PATTERN — STRATEGY
 * Each payment method is a separate class with its own validation and processing
 * behaviour.  BillingService asks the factory for the strategy and never needs a
 * switch statement over Cash/Card/Insurance.
 */
const crypto = require('crypto');
const { roundMoney } = require('../utils/helpers');
const Insurance = require('../models/Insurance');
const { PAYMENT_METHODS } = require('../config/constants');

class PaymentError extends Error {
  constructor(message, code = 'PAYMENT_INVALID') {
    super(message);
    this.name = 'PaymentError';
    this.code = code;
    this.statusCode = 422;
  }
}

class PaymentStrategy {
  constructor(name) {
    this.name = name;
  }

  validateCommon({ amount, balance, invoice }) {
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      throw new PaymentError('Payment amount must be greater than zero.', 'INVALID_AMOUNT');
    }
    if (!invoice) throw new PaymentError('Invoice not found.', 'INVOICE_NOT_FOUND');
    if (invoice.status === 'Paid' || Number(balance) <= 0.004) {
      throw new PaymentError('This invoice is already fully paid.', 'INVOICE_PAID');
    }
    if (value - Number(balance) > 0.004) {
      throw new PaymentError('Payment amount cannot exceed the outstanding balance.', 'AMOUNT_EXCEEDS_BALANCE');
    }
    return roundMoney(value);
  }

  generateTransactionId(prefix) {
    return `${prefix}-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  }
}

class CashPaymentStrategy extends PaymentStrategy {
  constructor() {
    super('Cash');
  }

  validate({ amount, balance, invoice }) {
    return this.validateCommon({ amount, balance, invoice });
  }

  process({ amount }) {
    return {
      method: 'Cash',
      amount: roundMoney(amount),
      transactionId: this.generateTransactionId('CASH'),
      status: 'Completed',
      message: 'Cash payment recorded successfully.'
    };
  }
}

class CardPaymentStrategy extends PaymentStrategy {
  constructor() {
    super('Card');
  }

  validate({ amount, balance, invoice, reference }) {
    const value = this.validateCommon({ amount, balance, invoice });
    if (reference && String(reference).trim().length > 40) {
      throw new PaymentError('Card reference must be 40 characters or fewer.', 'INVALID_REFERENCE');
    }
    return value;
  }

  process({ amount, reference }) {
    return {
      method: 'Card',
      amount: roundMoney(amount),
      transactionId: reference && String(reference).trim()
        ? String(reference).trim()
        : this.generateTransactionId('CARD'),
      status: 'Completed',
      message: 'Manual card/POS payment recorded. No online gateway charge was attempted.'
    };
  }
}

class InsurancePaymentStrategy extends PaymentStrategy {
  constructor() {
    super('Insurance');
  }

  validate({ amount, balance, invoice, patient }) {
    const value = this.validateCommon({ amount, balance, invoice });
    const insurance = Insurance.findActiveByPatient(patient.patient_id);
    if (!insurance) {
      throw new PaymentError('This patient has no active insurance policy. Insurance payment cannot be used.',
        'INSURANCE_REQUIRED');
    }
    return value;
  }

  process({ amount }) {
    return {
      method: 'Insurance',
      amount: roundMoney(amount),
      transactionId: this.generateTransactionId('INSURE'),
      status: 'Completed',
      message: 'Insurance payment recorded successfully (mock claim).'
    };
  }
}

const strategies = {
  Cash: new CashPaymentStrategy(),
  Card: new CardPaymentStrategy(),
  Insurance: new InsurancePaymentStrategy()
};

function getPaymentStrategy(method) {
  if (!PAYMENT_METHODS.includes(method) || !strategies[method]) {
    throw new PaymentError('Invalid payment method. Choose Cash, Card or Insurance.', 'INVALID_METHOD');
  }
  return strategies[method];
}

module.exports = {
  PaymentError,
  PaymentStrategy,
  CashPaymentStrategy,
  CardPaymentStrategy,
  InsurancePaymentStrategy,
  getPaymentStrategy,
  strategies
};
