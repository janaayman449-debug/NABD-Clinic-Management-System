/**
 * Appointment event bus.
 *
 * DESIGN PATTERN — OBSERVER
 * Appointment operations publish domain events here.  The notification service
 * subscribes to these events and reacts independently, so appointment code does
 * not need to know how SMS/Email notifications are produced.
 */
const { EventEmitter } = require('events');

class ClinicEventBus extends EventEmitter {}

const appointmentEvents = new ClinicEventBus();
appointmentEvents.setMaxListeners(20);

module.exports = { appointmentEvents };
