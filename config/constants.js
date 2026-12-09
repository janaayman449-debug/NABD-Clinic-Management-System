/** Shared constants — role and status values are lowercase / exact as agreed. */
module.exports = {
  ROLES: ['patient', 'doctor', 'receptionist', 'billing', 'admin'],
  ROLE_LABELS: {
    patient: 'Patient',
    doctor: 'Doctor',
    receptionist: 'Receptionist',
    billing: 'Billing Staff',
    admin: 'Administrator'
  },
  ROLE_HOME: {
    patient: '/patient',
    doctor: '/doctor',
    receptionist: '/receptionist',
    billing: '/billing',
    admin: '/admin'
  },
  APPOINTMENT_STATUSES: ['Scheduled', 'Rescheduled', 'Cancelled', 'Completed'],
  INVOICE_STATUSES: ['Pending', 'Partially Paid', 'Paid'],
  PAYMENT_METHODS: ['Cash', 'Card', 'Insurance'],
  GENDERS: ['Male', 'Female', 'Other'],
  DAYS: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  SESSION_TIMEOUT_MS: 10 * 60 * 1000,
  SLOT_MINUTES: 30,
  CURRENCY: 'EGP',
  DEFAULT_PAGE_SIZE: 10,
  MAX_PAGE_SIZE: 50,
  NOTIFICATION_MAX_RETRIES: 3,
  UPLOAD_MAX_BYTES: 5 * 1024 * 1024,
  UPLOAD_ALLOWED_MIME: ['application/pdf', 'image/jpeg', 'image/png']
};
