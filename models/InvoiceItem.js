'use strict';

const { getDatabase } = require('../config/db');
const { roundMoney } = require('../utils/helpers');

class InvoiceItem {
  static db() {
    return getDatabase();
  }

  static findByInvoice(invoiceId) {
    return InvoiceItem.db().prepare(
      'SELECT * FROM InvoiceItems WHERE invoice_id = ? ORDER BY item_id ASC'
    ).all(invoiceId);
  }

  static create({ invoice_id, description, quantity = 1, unit_price, tax_rate = 0 }) {
    const qty = Math.max(1, Number(quantity) || 1);
    const price = roundMoney(unit_price);
    const rate = Math.max(0, Number(tax_rate) || 0);
    const lineTotal = roundMoney(qty * price);
    const taxAmount = roundMoney(lineTotal * (rate / 100));
    const info = InvoiceItem.db().prepare(
      `INSERT INTO InvoiceItems
       (invoice_id, description, quantity, unit_price, line_total, tax_rate, tax_amount)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(invoice_id, description, qty, price, lineTotal, rate, taxAmount);
    return InvoiceItem.findById(info.lastInsertRowid);
  }

  static findById(itemId) {
    return InvoiceItem.db().prepare('SELECT * FROM InvoiceItems WHERE item_id = ?').get(itemId) || null;
  }

  static delete(itemId) {
    InvoiceItem.db().prepare('DELETE FROM InvoiceItems WHERE item_id = ?').run(itemId);
  }

  static totals(invoiceId) {
    const row = InvoiceItem.db().prepare(
      `SELECT IFNULL(SUM(line_total),0) AS subtotal,
              IFNULL(SUM(tax_amount),0) AS tax_amount,
              IFNULL(SUM(line_total + tax_amount),0) AS total
       FROM InvoiceItems WHERE invoice_id = ?`
    ).get(invoiceId);
    return {
      subtotal: roundMoney(row.subtotal),
      tax_amount: roundMoney(row.tax_amount),
      total: roundMoney(row.total)
    };
  }
}

module.exports = InvoiceItem;
