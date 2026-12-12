/**
 * Billing domain service.
 *
 * Enforces BR-4 (only completed appointments, one invoice per appointment),
 * calculates line items, tax, discount and insurance adjustments and delegates
 * the payment method behaviour to the Strategy classes.
 */
const { getDatabase } = require('../config/db');
const Appointment = require('../models/Appointment');
const Invoice = require('../models/Invoice');
const InvoiceItem = require('../models/InvoiceItem');
const InsuranceClaim = require('../models/InsuranceClaim');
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

/**
 * Normalise raw line items coming from a form or service call.
 * Each row: { description, quantity, unit_price, tax_rate }.
 */
function normaliseItems(items = []) {
  const rows = (Array.isArray(items) ? items : [])
    .map(item => ({
      description: String(item.description || '').trim(),
      quantity: Math.max(0, Number(item.quantity) || 0),
      unit_price: Number(item.unit_price) || 0,
      tax_rate: Math.max(0, Number(item.tax_rate) || 0)
    }))
    .filter(item => item.description && item.quantity > 0 && item.unit_price >= 0);
  return rows;
}

/**
 * Compute subtotal, tax and grand total from line items.
 * Falls back to a single consultation line when no items are supplied.
 */
function calculateItemTotals(items, fallback = {}) {
  let rows = normaliseItems(items);
  if (!rows.length && fallback.total !== undefined) {
    rows = [{
      description: fallback.description || 'Consultation',
      quantity: 1,
      unit_price: Number(fallback.total) || 0,
      tax_rate: Math.max(0, Number(fallback.taxRate) || 0)
    }];
  }
  let subtotal = 0;
  let taxAmount = 0;
  const priced = rows.map(item => {
    const lineTotal = roundMoney(item.quantity * item.unit_price);
    const lineTax = roundMoney(lineTotal * (item.tax_rate / 100));
    subtotal += lineTotal;
    taxAmount += lineTax;
    return { ...item, line_total: lineTotal, tax_amount: lineTax };
  });
  subtotal = roundMoney(subtotal);
  taxAmount = roundMoney(taxAmount);
  const total = roundMoney(subtotal + taxAmount);
  const effectiveRate = subtotal > 0 ? roundMoney((taxAmount / subtotal) * 100) : 0;
  return { items: priced, subtotal, tax_amount: taxAmount, tax_rate: effectiveRate, total };
}

/**
 * Legacy-compatible totals helper. If line items are supplied they are used;
 * otherwise the flat `total` is treated as a single untaxed line.
 */
function calculateTotals({
  total = 0, items = null, taxRate = 0, discountAmount = 0, insurance = null,
  branch = null, insuranceAmountOverride = null
}) {
  const itemTotals = Array.isArray(items) && items.length
    ? calculateItemTotals(items)
    : calculateItemTotals([], { total, taxRate });
  const totalAmount = roundMoney(itemTotals.total);
  const discount = roundMoney(discountAmount || 0);
  if (totalAmount <= 0) {
    throw new BillingError('Billing information is missing: the invoice total must be greater than zero.',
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
    subtotal: itemTotals.subtotal,
    tax_rate: itemTotals.tax_rate,
    tax_amount: itemTotals.tax_amount,
    discount_amount: discount,
    insurance_amount: insuranceAmount,
    payable_amount: Math.max(payable, 0),
    status,
    items: itemTotals.items,
    branch_id: branch ? branch.branch_id : 1
  };
}

function generateInvoice({
  appointmentId, discountAmount = 0, insuranceId = null, notes = null,
  items = null, taxRate = 0, branchId = null
}) {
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
    items,
    taxRate,
    discountAmount,
    insurance
  });
  if (!totals.items.length) {
    totals.items.push({
      description: `Consultation — ${appointment.doctor_name || 'Clinic visit'}`,
      quantity: 1,
      unit_price: Number(appointment.consultation_fee) || 0,
      tax_rate: Math.max(0, Number(taxRate) || 0),
      line_total: Number(appointment.consultation_fee) || 0,
      tax_amount: 0
    });
  }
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
        subtotal: totals.subtotal,
        tax_rate: totals.tax_rate,
        tax_amount: totals.tax_amount,
        discount_amount: totals.discount_amount,
        insurance_amount: totals.insurance_amount,
        payable_amount: totals.payable_amount,
        status: totals.status,
        notes,
        branch_id: branchId || appointment.branch_id || 1
      });
      totals.items.forEach(item => InvoiceItem.create({
        invoice_id: invoice.invoice_id,
        description: item.description,
        quantity: item.quantity,
        unit_price: item.unit_price,
        tax_rate: item.tax_rate
      }));
      if (insurance && totals.insurance_amount > 0) {
        InsuranceClaim.createOrUpdateForInvoice({
          invoiceId: invoice.invoice_id,
          patientId: appointment.patient_id,
          insuranceId: insurance.insurance_id,
          amount: totals.insurance_amount,
          notes: 'Automatically created when the invoice was issued.'
        });
      }
      return invoice;
    });
    tx();
  } catch (error) {
    if (error.code && String(error.code).startsWith('SQLITE_CONSTRAINT')) {
      throw new BillingError('An invoice already exists for this appointment.', 'DUPLICATE_INVOICE');
    }
    throw error;
  }
  return Invoice.findById(invoice.invoice_id);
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
  const storedItems = InvoiceItem.findByInvoice(invoiceId);
  const itemTotals = storedItems.length
    ? calculateItemTotals(storedItems.map(item => ({
      description: item.description,
      quantity: item.quantity,
      unit_price: item.unit_price,
      tax_rate: item.tax_rate
    })))
    : calculateItemTotals([], {
      total: Number(invoice.subtotal || invoice.total_amount) || 0,
      taxRate: Number(invoice.tax_rate) || 0
    });
  const totals = calculateTotals({
    items: itemTotals.items,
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

  const db = getDatabase();
  let updated;
  const tx = db.transaction(() => {
    Invoice.updateAdjustments(invoiceId, {
      discount_amount: totals.discount_amount,
      insurance_id: insurance ? insurance.insurance_id : null,
      insurance_amount: totals.insurance_amount,
      payable_amount: totals.payable_amount,
      total_amount: totals.total_amount,
      subtotal: totals.subtotal,
      tax_rate: totals.tax_rate,
      tax_amount: totals.tax_amount,
      status,
      notes
    });
    if (insurance && totals.insurance_amount > 0) {
      InsuranceClaim.createOrUpdateForInvoice({
        invoiceId,
        patientId: invoice.patient_id,
        insuranceId: insurance.insurance_id,
        amount: totals.insurance_amount,
        notes: 'Updated after invoice adjustment.'
      });
    } else {
      const existing = InsuranceClaim.findByInvoice(invoiceId);
      if (existing.length && existing[0].status === 'Submitted') {
        InsuranceClaim.updateStatus(existing[0].claim_id, 'Rejected', 'Insurance removed or reduced during invoice adjustment.');
      }
    }
    updated = Invoice.findById(invoiceId);
  });
  tx();
  return updated;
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
  normaliseItems,
  calculateItemTotals,
  calculateTotals,
  generateInvoice,
  adjustInvoice,
  processPayment
};
