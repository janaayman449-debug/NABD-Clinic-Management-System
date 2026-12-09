/**
 * Billing domain service.
 *
 * Enforces BR-4 (only completed appointments, one invoice per appointment),
 * calculates discount/insurance adjustments and delegates the payment method
 * behaviour to the Strategy classes.
 */
const { getDatabase } = require('../config/db');
const Appointment = require('../models/Appointment');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const Patient = require('../models/Patient');
const Insurance = require('../models/Insurance');
const { getPaymentStrategy, PaymentError } = require('./paymentStrategies');
const { roundMoney } = require('../utils/helpers');

class BillingError extends Error {
  constructor(message, code = 'BILLING_ERROR') {
    super(message);
    this.name = 'BillingError';
    this.code = code;
    this.statusCode = 422;
  }
}

function calculateTotals({ total, discountAmount = 0, insurance = null, insuranceAmountOverride = null }) {
  const totalAmount = roundMoney(total);
  const discount = roundMoney(discountAmount || 0);
  if (totalAmount <= 0) {
    throw new BillingError('Billing information is missing: the doctor consultation fee must be greater than zero.',
      'MISSING_BILLING_INFO');
  }
  if (discount < 0 || discount > totalAmount) {
    throw new BillingError('Discount must be between 0 and the invoice total.', 'INVALID_DISCOUNT');
  }
  const afterDiscount = roundMoney(totalAmount - discount);
  let insuranceAmount = 0;
  if (insurance) {
    const percentage = Number(insurance.coverage_percentage || 0);
    insuranceAmount = roundMoney(afterDiscount * (percentage / 100));
  }
  if (insuranceAmountOverride !== null && insuranceAmountOverride !== undefined && insuranceAmountOverride !== '') {
    insuranceAmount = roundMoney(Number(insuranceAmountOverride));
  }
  if (insuranceAmount < 0 || insuranceAmount > afterDiscount) {
    throw new BillingError('Insurance amount must be between zero and the amount after discount.', 'INVALID_INSURANCE');
  }
  const payable = roundMoney(afterDiscount - insuranceAmount);
  let status = 'Pending';
  if (payable <= 0.004) status = 'Paid';
  return {
    total_amount: totalAmount,
    discount_amount: discount,
    insurance_amount: insuranceAmount,
    payable_amount: Math.max(payable, 0),
    status
  };
}

function generateInvoice({ appointmentId, discountAmount = 0, insuranceId = null, notes = null }) {
  const appointment = Appointment.findById(appointmentId);
  if (!appointment) throw new BillingError('Appointment not found.', 'APPOINTMENT_NOT_FOUND');
  if (appointment.status !== 'Completed') {
    throw new BillingError('An invoice can only be generated for a Completed appointment.', 'APPOINTMENT_NOT_COMPLETED');
  }
  if (Invoice.findByAppointment(appointmentId)) {
    throw new BillingError('An invoice already exists for this appointment.', 'DUPLICATE_INVOICE');
  }
  let insurance = null;
  if (insuranceId) {
    insurance = Insurance.findById(insuranceId);
    if (!insurance || insurance.patient_id !== appointment.patient_id || !insurance.is_active) {
      throw new BillingError('The selected insurance policy is not valid for this patient.', 'INVALID_INSURANCE_POLICY');
    }
  }
  const totals = calculateTotals({
    total: appointment.consultation_fee,
    discountAmount,
    insurance
  });
  const db = getDatabase();
  let invoice;
  try {
    const tx = db.transaction(() => {
      invoice = Invoice.create({
        invoice_number: Invoice.nextInvoiceNumber(),
        appointment_id: appointment.appointment_id,
        patient_id: appointment.patient_id,
        doctor_id: appointment.doctor_id,
        insurance_id: insurance ? insurance.insurance_id : null,
        total_amount: totals.total_amount,
        discount_amount: totals.discount_amount,
        insurance_amount: totals.insurance_amount,
        payable_amount: totals.payable_amount,
        status: totals.status,
        notes
      });
      return invoice;
    });
    tx();
  } catch (error) {
    if (error.code && String(error.code).startsWith('SQLITE_CONSTRAINT')) {
      throw new BillingError('An invoice already exists for this appointment.', 'DUPLICATE_INVOICE');
    }
    throw error;
  }
  return invoice;
}

function adjustInvoice(invoiceId, { discountAmount = 0, insuranceId = null, notes = null }) {
  const invoice = Invoice.findById(invoiceId);
  if (!invoice) throw new BillingError('Invoice not found.', 'INVOICE_NOT_FOUND');
  let insurance = null;
  if (insuranceId) {
    insurance = Insurance.findById(insuranceId);
    if (!insurance || insurance.patient_id !== invoice.patient_id || !insurance.is_active) {
      throw new BillingError('The selected insurance policy is not valid for this patient.', 'INVALID_INSURANCE_POLICY');
    }
  }
  const totals = calculateTotals({
    total: invoice.total_amount,
    discountAmount,
    insurance
  });
  const paid = Number(invoice.paid_amount || 0);
  if (paid - totals.payable_amount > 0.004) {
    throw new BillingError(`The invoice already has payments of ${paid.toFixed(2)}. The new payable amount cannot be lower.`,
      'PAYMENTS_EXIST');
  }
  let status = 'Pending';
  if (paid >= totals.payable_amount - 0.004) status = 'Paid';
  else if (paid > 0) status = 'Partially Paid';

  Invoice.updateAdjustments(invoiceId, {
    discount_amount: totals.discount_amount,
    insurance_id: insurance ? insurance.insurance_id : null,
    insurance_amount: totals.insurance_amount,
    payable_amount: totals.payable_amount,
    status,
    notes
  });
  return Invoice.findById(invoiceId);
}

function processPayment({ invoiceId, method, amount, reference = null, notes = null, userId = null }) {
  const invoice = Invoice.findById(invoiceId);
  if (!invoice) throw new PaymentError('Invoice not found.', 'INVOICE_NOT_FOUND');
  const balance = roundMoney(Number(invoice.balance || 0));
  const patient = Patient.findById(invoice.patient_id);
  if (!patient) throw new PaymentError('Patient not found.', 'PATIENT_NOT_FOUND');

  const strategy = getPaymentStrategy(method);
  const value = strategy.validate({ amount, balance, invoice, patient, reference });
  const result = strategy.process({ amount: value, reference, invoice, patient });

  const db = getDatabase();
  let payment;
  let updatedInvoice;
  const tx = db.transaction(() => {
    payment = Payment.create({
      invoice_id: invoice.invoice_id,
      method: result.method,
      amount: result.amount,
      transaction_id: result.transactionId,
      status: result.status,
      processed_by: userId,
      notes
    });
    const totalPaid = Payment.sumByInvoice(invoiceId);
    const newStatus = totalPaid >= Number(invoice.payable_amount) - 0.004 ? 'Paid' : 'Partially Paid';
    updatedInvoice = Invoice.updateStatus(invoiceId, newStatus);
    return { payment, updatedInvoice };
  });
  const output = tx();
  return { ...output, message: result.message };
}

module.exports = {
  BillingError,
  calculateTotals,
  generateInvoice,
  adjustInvoice,
  processPayment
};
