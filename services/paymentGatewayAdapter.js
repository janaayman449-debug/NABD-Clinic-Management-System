'use strict';

/**
 * Online payment provider adapter.
 *
 * The clinic's normal Card flow is a manual/POS payment record. This adapter is
 * intentionally unconfigured unless real gateway credentials are supplied. It
 * never fabricates a successful real card charge.
 */

function config() {
  return {
    provider: String(process.env.PAYMENT_GATEWAY_PROVIDER || '').toLowerCase(),
    secretKey: String(process.env.PAYMENT_GATEWAY_SECRET || '').trim(),
    publicKey: String(process.env.PAYMENT_GATEWAY_PUBLIC_KEY || '').trim()
  };
}

function isConfigured() {
  const cfg = config();
  return Boolean(cfg.provider && cfg.secretKey && cfg.publicKey);
}

function status() {
  return isConfigured()
    ? { configured: true, provider: config().provider, message: 'Online payment provider is configured.' }
    : {
        configured: false,
        provider: null,
        message: 'No online payment gateway is configured. Record card payments taken on the clinic POS as manual card payments.'
      };
}

async function charge() {
  if (!isConfigured()) {
    return {
      status: 'not_configured',
      error: 'No online payment gateway is configured. No charge was attempted.'
    };
  }
  return {
    status: 'not_implemented',
    error: 'The configured gateway adapter requires provider-specific request mapping before it can charge cards.'
  };
}

module.exports = { isConfigured, status, charge };
