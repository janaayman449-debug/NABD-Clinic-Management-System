'use strict';

/**
 * Provider-ready email adapter.
 *
 * The application never pretends that an email was delivered. There are three
 * clear outcomes:
 *   - a real provider is configured and accepted the request  -> sent
 *   - no provider is configured                               -> not_configured
 *   - the provider rejected / failed                           -> failed
 *
 * Supported HTTP providers (no new npm dependency required):
 *   EMAIL_PROVIDER=resend    EMAIL_API_KEY=... EMAIL_FROM=...
 *   EMAIL_PROVIDER=sendgrid  EMAIL_API_KEY=... EMAIL_FROM=...
 *
 * Development/demo mode is opt-in and clearly labelled. Sensitive message
 * bodies (password-reset links) are never written to production logs.
 */

const { getDatabase } = require('../config/db');

const SENSITIVE_TEMPLATES = new Set(['password-reset']);

function config() {
  return {
    provider: String(process.env.EMAIL_PROVIDER || '').trim().toLowerCase(),
    apiKey: String(process.env.EMAIL_API_KEY || '').trim(),
    from: String(process.env.EMAIL_FROM || '').trim(),
    replyTo: String(process.env.EMAIL_REPLY_TO || '').trim(),
    baseUrl: String(process.env.APP_BASE_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '')
  };
}

function isConfigured() {
  const cfg = config();
  return Boolean(
    cfg.apiKey &&
    cfg.from &&
    (cfg.provider === 'resend' || cfg.provider === 'sendgrid')
  );
}

function providerLabel() {
  const cfg = config();
  return isConfigured() ? cfg.provider : 'not-configured';
}

function demoAllowed() {
  return process.env.NODE_ENV !== 'production' || process.env.ALLOW_DEMO_EMAIL === '1';
}

function recordDelivery({ to, subject, template, status, error = null }) {
  try {
    const cfg = config();
    getDatabase().prepare(
      `INSERT INTO EmailDeliveries (recipient, subject, template, provider, status, error_message)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      String(to || ''),
      String(subject || '').slice(0, 190),
      template || null,
      isConfigured() ? cfg.provider : 'not-configured',
      status,
      error ? String(error).slice(0, 500) : null
    );
  } catch (error) {
    // Auditing an email must never crash a clinical workflow.
    console.error('Email delivery audit failed:', error.message);
  }
}

async function deliver({ to, subject, text, html, template = 'generic', sensitive = false }) {
  if (!to) {
    recordDelivery({ to, subject, template, status: 'failed', error: 'No recipient address.' });
    return { status: 'failed', provider: 'none', error: 'No recipient address.' };
  }

  const cfg = config();
  if (!isConfigured()) {
    const error = 'No email provider is configured. Email was not sent.';
    recordDelivery({ to, subject, template, status: 'not_configured', error });
    if (!sensitive && demoAllowed()) {
      // Deliberately no body/token in the log. Developers can use the UI demo
      // link (for password reset) or the notification outbox instead.
      console.log(`[NABD EMAIL DEMO] provider not configured; queued ${template} for ${to}`);
    }
    return { status: 'not_configured', provider: 'none', error };
  }

  try {
    let response;
    if (cfg.provider === 'resend') {
      response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: cfg.from,
          to: [to],
          reply_to: cfg.replyTo || undefined,
          subject,
          text,
          html
        })
      });
    } else {
      response = await fetch('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: to }] }],
          from: {
            email: cfg.from,
            ...(process.env.EMAIL_FROM_NAME ? { name: process.env.EMAIL_FROM_NAME } : {})
          },
          reply_to: cfg.replyTo ? { email: cfg.replyTo } : undefined,
          subject,
          content: [
            { type: 'text/plain', value: text || '' },
            ...(html ? [{ type: 'text/html', value: html }] : [])
          ]
        })
      });
    }

    if (!response.ok) {
      const body = await response.text();
      const error = `${cfg.provider} responded ${response.status}: ${body.slice(0, 300)}`;
      recordDelivery({ to, subject, template, status: 'failed', error });
      return { status: 'failed', provider: cfg.provider, error };
    }

    recordDelivery({ to, subject, template, status: 'sent' });
    return { status: 'sent', provider: cfg.provider };
  } catch (error) {
    recordDelivery({ to, subject, template, status: 'failed', error: error.message });
    return { status: 'failed', provider: cfg.provider, error: error.message };
  }
}

function resetLink(token) {
  return `${config().baseUrl}/auth/reset-password/${encodeURIComponent(token)}`;
}

async function sendPasswordReset({ user, token }) {
  const link = resetLink(token);
  const template = 'password-reset';
  const subject = 'NABD Clinic — reset your password';
  const text = [
    `Hello ${user.full_name || 'there'},`,
    '',
    'A password reset was requested for your NABD Clinic account.',
    `Open this single-use link within one hour: ${link}`,
    '',
    'If you did not request this, you can safely ignore this email.'
  ].join('\n');
  const result = await deliver({
    to: user.email,
    subject,
    text,
    html: `<p>Hello ${escapeHtml(user.full_name || 'there')},</p>
      <p>A password reset was requested for your NABD Clinic account.</p>
      <p><a href="${escapeHtml(link)}">Reset your password</a> — this single-use link expires in one hour.</p>
      <p>If you did not request this, you can safely ignore this email.</p>`,
    template,
    sensitive: true
  });

  // Demo mode: show the link only in the UI when no provider exists. Never log
  // it and never expose it in production.
  const demoLink = result.status === 'not_configured' && demoAllowed() ? link : null;
  return { ...result, demoLink };
}

async function sendRegistrationConfirmation({ user, patient }) {
  const name = user.full_name || patient?.full_name || 'there';
  const subject = 'Welcome to NABD Clinic';
  const text = [
    `Hello ${name},`,
    '',
    'Your NABD Clinic patient account has been created successfully.',
    'You can now sign in to book appointments, view your medical records and manage your bills.',
    '',
    '— NABD Clinic'
  ].join('\n');
  return deliver({
    to: user.email,
    subject,
    text,
    html: `<p>Hello ${escapeHtml(name)},</p>
      <p>Your NABD Clinic patient account has been created successfully.</p>
      <p>You can now sign in to book appointments, view your medical records and manage your bills.</p>
      <p>— NABD Clinic</p>`,
    template: 'registration-confirmation'
  });
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

module.exports = {
  isConfigured,
  providerLabel,
  demoAllowed,
  config,
  deliver,
  sendPasswordReset,
  sendRegistrationConfirmation,
  resetLink
};
