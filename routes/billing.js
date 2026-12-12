const express = require('express');
const billingController = require('../controllers/billingController');
const { requireLogin, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(requireLogin, requireRole('admin', 'billing'));

router.get('/', billingController.dashboard);
router.get('/invoices', billingController.invoices);
router.get('/invoices/generate', billingController.showGenerate);
router.post('/invoices', billingController.createInvoice);
router.get('/invoices/:id/adjust', billingController.showAdjust);
router.post('/invoices/:id/adjust', billingController.adjustInvoice);
router.get('/invoices/:id/payments', billingController.showPayment);
router.post('/invoices/:id/payments', billingController.createPayment);
router.get('/invoices/:id/receipt', billingController.receipt);
router.get('/invoices/:id/receipt.csv', billingController.receiptCsv);
router.get('/invoices/:id', billingController.showInvoice);
router.get('/claims', billingController.claims);
router.post('/claims/:id/status', billingController.updateClaim);
router.get('/payments', billingController.payments);

module.exports = router;
