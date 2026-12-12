'use strict';

/**
 * Appointment reminder scheduler.
 *
 * Runs once shortly after boot and then on a fixed interval. The notification
 * service enforces an idempotency key, so overlapping runs cannot create
 * duplicate reminders. Set DISABLE_SCHEDULERS=1 for deterministic test runs.
 */

const { REMINDER_HORIZON_HOURS, REMINDER_INTERVAL_MINUTES } = require('../config/constants');
const notificationService = require('./notificationService');

let timer = null;
let running = false;

async function runOnce() {
  if (running) return { skipped: true };
  running = true;
  try {
    const results = await notificationService.runReminderSweep({
      horizonHours: REMINDER_HORIZON_HOURS
    });
    if (results.length) {
      console.log(`Appointment reminder sweep sent ${results.length} reminder(s).`);
    }
    return { sent: results.length };
  } catch (error) {
    console.error('Appointment reminder sweep failed:', error.message);
    return { error: error.message };
  } finally {
    running = false;
  }
}

function start() {
  if (process.env.DISABLE_SCHEDULERS === '1') {
    console.log('Reminder scheduler disabled by DISABLE_SCHEDULERS=1.');
    return null;
  }
  if (timer) return timer;
  setTimeout(() => { runOnce(); }, 5000).unref?.();
  timer = setInterval(() => { runOnce(); }, Math.max(1, REMINDER_INTERVAL_MINUTES) * 60 * 1000);
  timer.unref?.();
  console.log(`Appointment reminder scheduler started (every ${REMINDER_INTERVAL_MINUTES} minute(s), ${REMINDER_HORIZON_HOURS}h horizon).`);
  return timer;
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = { start, stop, runOnce };
