/**
 * Billing module — invoices, discounts, insurance, payments and printable receipts.
 * Requirements: FR-11.1–11.5, FR-12.1–12.4, FR-19.1, BR-4, NFR-02, NFR-14.
 */
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const Insurance = require('../models/Insurance');
const Patient = require('../models/Patient');
const Appointment = require('../models/Appointment');
const ActivityLog = require('../models/ActivityLog');
const billingService = require('../services/billingService');
const { BillingError } = require('../services/billingService');
const { PaymentError } = require('../services/paymentStrategies');
const asyncHandler = require('../utils/asyncHandler');
const { text } = require('../utils/validators');
const { pagination, todayISO, roundMoney } = require('../utils/helpers');
const { INVOICE_STATUSES, PAYMENT_METHODS } = require('../config/constants');

function renderGenerate(res, req, {
  selectedId = null, form = {}, errors = {}, message = null, status = 200
}) {
  const appointments = Appointment.completedWithoutInvoice();
  const selected = selectedId
    ? appointments.find(row => row.appointment_id === Number(selectedId)) || Appointment.findById(selectedId)
    : null;
  return res.status(status).render('billing/generate', {
    pageTitle: 'Generate invoice',
    activeNav: 'billing',
    appointments,
    selected,
    selectedInsurance: selected ? Insurance.findByPatient(selected.patient_id) : [],
    form: {
      appointment_id: selectedId ? String(selectedId) : '',
      discount_amount: form.discount_amount || '0',
      insurance_id: form.insurance_id || '',
      notes: form.notes || ''
    },
    errors,
    message
  });
}

// Billing dashboard with real database statistics.
exports.dashboard = (req, res) => {
  const revenueRows = Payment.monthlyRevenue(6);
  const revenueMap = new Map(revenueRows.map(row => [row.month, Number(row.total)]));
  const revenueMonths = [];
  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    revenueMonths.push({ month: key, total: revenueMap.get(key) || 0 });
  }
  const unbilled = Appointment.completedWithoutInvoice();
  return res.render('billing/dashboard', {
    pageTitle: 'Billing overview',
    activeNav: 'dashboard',
    stats: {
      revenue: Payment.totalRevenue(),
      todayRevenue: Payment.todayRevenue(),
      monthRevenue: Payment.revenueThisMonth(),
      outstanding: Invoice.totalOutstanding(),
      billed: Invoice.totalBilled(),
      pending: Invoice.countByStatus('Pending'),
      partial: Invoice.countByStatus('Partially Paid'),
      paid: Invoice.countByStatus('Paid'),
      invoices: Invoice.countAll(),
      payments: Payment.countAll(),
      unbilled: unbilled.length,
      monthInvoices: Invoice.countCreatedThisMonth()
    },
    methodCounts: PAYMENT_METHODS.reduce((acc, method) => {
      acc[method] = Payment.countByMethod(method);
      return acc;
    }, {}),
    revenueMonths,
    recentInvoices: Invoice.recent(6),
    recentPayments: Payment.recent(6),
    unbilledAppointments: unbilled.slice(0, 6)
  });
};

// FR-11.1 — invoices list with filters.
exports.invoices = (req, res) => {
  const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
  const filters = {
    q: text(req.query.q),
    status: INVOICE_STATUSES.includes(req.query.status) ? req.query.status : '',
    from: text(req.query.from),
    to: text(req.query.to)
  };
  const pager = pagination(0, page, 10);
  const { rows, total } = Invoice.list({ ...filters, page: pager.page, limit: pager.limit });
  return res.render('billing/invoices', {
    pageTitle: 'Invoices',
    activeNav: 'invoices',
    invoices: rows,
    filters,
    statuses: INVOICE_STATUSES,
    pager: pagination(total, pager.page, pager.limit),
    query: req.query,
    outstanding: Invoice.totalOutstanding()
  });
};

// FR-11.4 / FR-12.1 — invoice detail with payment history.
exports.showInvoice = (req, res) => {
  const invoice = Invoice.findById(req.params.id);
  if (!invoice) {
    req.flash('error', 'Invoice not found.');
    return res.redirect('/billing/invoices');
  }
  return res.render('billing/invoice', {
    pageTitle: invoice.invoice_number,
    activeNav: 'invoices',
    invoice,
    payments: Payment.findByInvoice(invoice.invoice_id),
    canPay: invoice.status !== 'Paid' && Number(invoice.balance) > 0.004,
    canAdjust: true,
    balance: roundMoney(invoice.balance)
  });
};

// FR-11.1 — only Completed appointments without an invoice are listed.
exports.showGenerate = (req, res) => {
  const selectedId = Number.parseInt(req.query.appointmentId || req.query.appointment_id, 10) || null;
  return renderGenerate(res, req, { selectedId });
};

// FR-11.1–11.3 — generate one invoice for a Completed appointment.
exports.createInvoice = asyncHandler(async (req, res) => {
  const appointmentId = Number.parseInt(req.body.appointment_id, 10) || null;
  const form = {
    appointment_id: appointmentId ? String(appointmentId) : '',
    discount_amount: text(req.body.discount_amount) || '0',
    insurance_id: text(req.body.insurance_id),
    notes: text(req.body.notes)
  };
  const errors = {};
  if (!appointmentId) errors.appointment_id = 'Select a completed appointment.';
  const discount = Number(form.discount_amount || 0);
  if (!Number.isFinite(discount) || discount < 0) errors.discount_amount = 'Discount must be zero or greater.';
  const insuranceId = form.insurance_id ? Number(form.insurance_id) : null;
  if (insuranceId && !Number.isFinite(insuranceId)) errors.insurance_id = 'Select a valid insurance policy.';

  if (Object.keys(errors).length) {
    return renderGenerate(res, req, {
      selectedId: appointmentId, form, errors, message: Object.values(errors)[0], status: 422
    });
  }

  try {
    const invoice = billingService.generateInvoice({
      appointmentId,
      discountAmount: discount,
      insuranceId,
      notes: form.notes || null
    });
    ActivityLog.log({
      userId: req.user.user_id, action: 'INVOICE_GENERATED', entityType: 'Invoice',
      entityId: invoice.invoice_id,
      description: `Generated ${invoice.invoice_number} for ${invoice.patient_name} (${Number(invoice.payable_amount).toFixed(2)} EGP payable)`,
      ip: req.ip
    });
    req.flash('success', `Invoice ${invoice.invoice_number} generated successfully.`);
    return res.redirect(`/billing/invoices/${invoice.invoice_id}`);
  } catch (error) {
    if (error instanceof BillingError) {
      return renderGenerate(res, req, {
        selectedId: appointmentId, form, errors: { form: error.message }, message: error.message, status: 422
      });
    }
    throw error;
  }
});

// FR-11.4 — discount and insurance adjustment form.
exports.showAdjust = (req, res) => {
  const invoice = Invoice.findById(req.params.id);
  if (!invoice) {
    req.flash('error', 'Invoice not found.');
    return res.redirect('/billing/invoices');
  }
  return res.render('billing/adjust', {
    pageTitle: `Adjust ${invoice.invoice_number}`,
    activeNav: 'invoices',
    invoice,
    policies: Insurance.findByPatient(invoice.patient_id),
    form: {
      discount_amount: String(invoice.discount_amount),
      insurance_id: invoice.insurance_id ? String(invoice.insurance_id) : '',
      notes: invoice.notes || ''
    },
    errors: {},
    message: null
  });
};

exports.adjustInvoice = asyncHandler(async (req, res) => {
  const invoice = Invoice.findById(req.params.id);
  if (!invoice) {
    req.flash('error', 'Invoice not found.');
    return res.redirect('/billing/invoices');
  }
  const form = {
    discount_amount: text(req.body.discount_amount) || '0',
    insurance_id: text(req.body.insurance_id),
    notes: text(req.body.notes)
  };
  const errors = {};
  const discount = Number(form.discount_amount || 0);
  if (!Number.isFinite(discount) || discount < 0) errors.discount_amount = 'Discount must be zero or greater.';
  if (Object.keys(errors).length) {
    return res.status(422).render('billing/adjust', {
      pageTitle: `Adjust ${invoice.invoice_number}`,
      activeNav: 'invoices',
      invoice,
      policies: Insurance.findByPatient(invoice.patient_id),
      form,
      errors,
      message: Object.values(errors)[0]
    });
  }
  try {
    const updated = billingService.adjustInvoice(invoice.invoice_id, {
      discountAmount: discount,
      insuranceId: form.insurance_id ? Number(form.insurance_id) : null,
      notes: form.notes || null
    });
    ActivityLog.log({
      userId: req.user.user_id, action: 'INVOICE_ADJUSTED', entityType: 'Invoice',
      entityId: updated.invoice_id,
      description: `Adjusted ${updated.invoice_number}; payable ${Number(updated.payable_amount).toFixed(2)} EGP`, ip: req.ip
    });
    req.flash('success', 'Invoice adjustments saved and totals recalculated.');
    return res.redirect(`/billing/invoices/${updated.invoice_id}`);
  } catch (error) {
    if (error instanceof BillingError) {
      return res.status(422).render('billing/adjust', {
        pageTitle: `Adjust ${invoice.invoice_number}`,
        activeNav: 'invoices',
        invoice,
        policies: Insurance.findByPatient(invoice.patient_id),
        form,
        errors: { form: error.message },
        message: error.message
      });
    }
    throw error;
  }
});

// FR-12.1–12.3 — payment form (Cash / Card / Insurance via Strategy).
exports.showPayment = (req, res) => {
  const invoice = Invoice.findById(req.params.id);
  if (!invoice) {
    req.flash('error', 'Invoice not found.');
    return res.redirect('/billing/invoices');
  }
  if (invoice.status === 'Paid' || Number(invoice.balance) <= 0.004) {
    req.flash('error', 'This invoice is already fully paid.');
    return res.redirect(`/billing/invoices/${invoice.invoice_id}`);
  }
  return res.render('billing/payment', {
    pageTitle: `Record payment — ${invoice.invoice_number}`,
    activeNav: 'invoices',
    invoice,
    payments: Payment.findByInvoice(invoice.invoice_id),
    policies: Insurance.findByPatient(invoice.patient_id),
    methods: PAYMENT_METHODS,
    balance: roundMoney(invoice.balance),
    form: {
      method: 'Cash',
      amount: roundMoney(invoice.balance).toFixed(2),
      reference: '',
      notes: ''
    },
    errors: {},
    message: null
  });
};

exports.createPayment = asyncHandler(async (req, res) => {
  const invoice = Invoice.findById(req.params.id);
  if (!invoice) {
    req.flash('error', 'Invoice not found.');
    return res.redirect('/billing/invoices');
  }
  const form = {
    method: text(req.body.method),
    amount: text(req.body.amount),
    reference: text(req.body.reference),
    notes: text(req.body.notes)
  };
  const errors = {};
  if (!PAYMENT_METHODS.includes(form.method)) errors.method = 'Choose Cash, Card or Insurance.';
  const amount = Number(form.amount);
  if (!Number.isFinite(amount) || amount <= 0) errors.amount = 'Enter a payment amount greater than zero.';
  else if (amount - Number(invoice.balance) > 0.004) errors.amount = 'Payment cannot exceed the outstanding balance.';

  if (Object.keys(errors).length) {
    return res.status(422).render('billing/payment', {
      pageTitle: `Record payment — ${invoice.invoice_number}`,
      activeNav: 'invoices',
      invoice,
      payments: Payment.findByInvoice(invoice.invoice_id),
      policies: Insurance.findByPatient(invoice.patient_id),
      methods: PAYMENT_METHODS,
      balance: roundMoney(invoice.balance),
      form,
      errors,
      message: Object.values(errors)[0]
    });
  }

  try {
    const result = billingService.processPayment({
      invoiceId: invoice.invoice_id,
      method: form.method,
      amount,
      reference: form.reference || null,
      notes: form.notes || null,
      userId: req.user.user_id
    });
    ActivityLog.log({
      userId: req.user.user_id, action: 'PAYMENT_RECEIVED', entityType: 'Invoice',
      entityId: invoice.invoice_id,
      description: `${result.payment.method} payment of ${Number(result.payment.amount).toFixed(2)} EGP received for ${invoice.invoice_number}`,
      ip: req.ip
    });
    req.flash('success', result.message);
    return res.redirect(`/billing/invoices/${invoice.invoice_id}/receipt?payment=${result.payment.payment_id}`);
  } catch (error) {
    if (error instanceof PaymentError || error instanceof BillingError) {
      return res.status(422).render('billing/payment', {
        pageTitle: `Record payment — ${invoice.invoice_number}`,
        activeNav: 'invoices',
        invoice,
        payments: Payment.findByInvoice(invoice.invoice_id),
        policies: Insurance.findByPatient(invoice.patient_id),
        methods: PAYMENT_METHODS,
        balance: roundMoney(invoice.balance),
        form,
        errors: { form: error.message },
        message: error.message
      });
    }
    throw error;
  }
});

// FR-12.4 / NFR-02 — printable receipt (window.print on the client).
exports.receipt = (req, res) => {
  const invoice = Invoice.findById(req.params.id);
  if (!invoice) {
    req.flash('error', 'Invoice not found.');
    return res.redirect('/billing/invoices');
  }
  const payments = Payment.findByInvoice(invoice.invoice_id);
  const paymentId = Number.parseInt(req.query.payment, 10) || null;
  return res.render('billing/receipt', {
    pageTitle: `Receipt ${invoice.invoice_number}`,
    activeNav: 'invoices',
    invoice,
    payments,
    highlightPayment: paymentId ? payments.find(payment => payment.payment_id === paymentId) || null : null,
    printedAt: new Date()
  });
};

// Payment history with filters.
exports.payments = (req, res) => {
  const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
  const filters = {
    q: text(req.query.q),
    method: PAYMENT_METHODS.includes(req.query.method) ? req.query.method : '',
    status: ['Completed', 'Failed', 'Refunded'].includes(req.query.status) ? req.query.status : '',
    from: text(req.query.from),
    to: text(req.query.to)
  };
  const pager = pagination(0, page, 10);
  const { rows, total } = Payment.list({ ...filters, page: pager.page, limit: pager.limit });
  return res.render('billing/payments', {
    pageTitle: 'Payments',
    activeNav: 'payments',
    payments: rows,
    filters,
    methods: PAYMENT_METHODS,
    pager: pagination(total, pager.page, pager.limit),
    query: req.query,
    totalRevenue: Payment.totalRevenue(),
    todayRevenue: Payment.todayRevenue()
  });
};
