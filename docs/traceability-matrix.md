# Requirements Traceability Matrix

This matrix links requirements to their implementation and to the verification actually performed. “Not automated” entries are deliberate gaps, not hidden passes. The automated test IDs refer to [test-cases.md](test-cases.md).

## 1. Functional requirements

| Requirement | Summary | Primary implementation | Verification |
|---|---|---|---|
| FR-01.1 | Email/password login, bcrypt, logout | `controllers/authController.js`, `middleware/auth.js`, `middleware/rateLimit.js` | TC-01, TC-03, TC-34 |
| FR-01.2 | Role-based post-login home | `config/constants.js`, `controllers/dashboardController.js`, `routes/receptionist.js` | TC-01 |
| FR-01.3 | Password reset with expiring, single-use, hashed token and provider-ready email | `controllers/authController.js`, `models/User.js`, `services/emailService.js`, `views/auth/forgot-password.ejs`, `views/auth/reset-password.ejs` | TC-36; real provider delivery not configured |
| FR-01.4 | Inactive account rejection and session controls | `middleware/auth.js`, `models/User.js` | TC-33 (inactive account); idle-timeout expiry not automated |
| FR-01.5 | Persistent login throttle, 5 failures / 15 minutes / IP + email | `middleware/rateLimit.js`, `models/LoginAttempt.js`, `routes/auth.js` | TC-04 |
| FR-02.1 | Staff and public patient registration with optional insurance | `controllers/patientController.js`, `controllers/authController.js`, `models/Patient.js`, `models/Insurance.js`, `views/patients/form.ejs`, `views/auth/register.ejs` | TC-07, TC-35 |
| FR-02.2 | Server-side patient validation | `controllers/patientController.js`, `utils/validators.js` | TC-07; invalid-field variants not separately automated |
| FR-02.3 | Duplicate patient detection | `models/Patient.findDuplicate`, `controllers/patientController.js` | TC-08 |
| FR-02.4 | Patient update and active/inactive state | `controllers/patientController.js`, `models/Patient.js`, `views/patients/show.ejs` | Not automated as a separate update/toggle test |
| FR-07.1 | Patient search with filters/pagination | `models/Patient.search`, `controllers/patientController.index`, `views/patients/index.ejs` | TC-09 (safe search); pagination not automated |
| FR-07.2 | Role-aware patient profile | `controllers/patientController.show`, `views/patients/show.ejs` | TC-05 (cross-role denial); profile sections not separately asserted |
| FR-16.1 | Patient sees only own dashboard/profile | `routes/patient.js`, `controllers/portalController.js`, `middleware/auth.js` | TC-01, TC-31, TC-32 |
| FR-03.1 | Staff and patient appointment booking | `controllers/appointmentController.js`, `controllers/portalController.js`, `services/appointmentService.js` | TC-10, TC-31 |
| FR-03.2 | Working-hours and slot validation | `services/appointmentService.js`, `models/DoctorSchedule.js` | TC-10; invalid-slot variants not separately automated |
| FR-03.3 | Active double-booking prevention | `services/appointmentService.js`, partial unique indexes in `database/schema.sql` | TC-11 |
| FR-03.4 | Booking notification via Observer | `services/eventBus.js`, `services/notificationService.js` | TC-10 |
| FR-03.5 | Appointment filters and pagination | `models/Appointment.list`, `controllers/appointmentController.index` | Not separately automated |
| FR-04.1 | Reschedule valid appointments | `services/appointmentService.js`, `controllers/appointmentController.js`, `controllers/doctorController.js` | TC-14; doctor-side reschedule not separately automated |
| FR-05.1 | Cancel, retain row, free slot, notify | `services/appointmentService.js`, `controllers/appointmentController.js` | TC-15 |
| FR-05.2 | Cancelled appointments cannot be rescheduled/completed | `services/appointmentService.js` | TC-16; cancelled completion not separately automated |
| FR-06.1 | Doctor completes own appointment | `controllers/doctorController.js`, `services/appointmentService.js` | TC-18 |
| FR-17.1 | Appointment list/detail and filters | `controllers/appointmentController.js`, `views/appointments/`, `views/doctor/appointments.ejs` | Not separately automated |
| FR-18.1 | Doctor working-hours management | `controllers/doctorController.js`, `models/DoctorSchedule.js`, `views/doctor/schedule.ejs` | Not automated |
| FR-20.1 | Manual appointment reminder | `controllers/appointmentController.js`, `controllers/doctorController.js`, `services/notificationService.js` | TC-12 |
| FR-08.1 | Create medical record with diagnosis/notes | `controllers/recordController.js`, `models/MedicalRecord.js` | TC-19 |
| FR-08.2 | Prescriptions | `controllers/recordController.js`, `models/Prescription.js` | TC-20 |
| FR-08.3 | PDF/JPG/PNG upload and authenticated download | `middleware/upload.js`, `controllers/recordController.js`, `routes/records.js`, `routes/patient.js` | TC-20 (valid PDF), TC-21 (rejected type); download route not separately automated |
| FR-09.1 | Archive/restore instead of delete | `controllers/recordController.js`, `models/MedicalRecord.js` | TC-24 |
| FR-09.2 | Record detail, prescriptions and approval history | `controllers/recordController.js`, `views/records/show.ejs` | Not fully automated; creation/detail state covered indirectly by TC-19/TC-22 |
| FR-09.3 | Old-record edits require admin approval | `controllers/recordController.js`, `models/RecordChangeRequest.js`, `views/records/pending.ejs` | TC-22, TC-23 |
| FR-09.4 | Recent/admin edits save directly; one pending request | `controllers/recordController.js`, `models/RecordChangeRequest.pendingForRecord` | TC-19; duplicate-pending guard not separately automated |
| FR-16.2 | Patient record ownership and prescriptions | `controllers/portalController.js`, `routes/patient.js` | TC-32 |
| FR-11.1 | Invoice list, search and detail | `controllers/billingController.js`, `models/Invoice.js`, `views/billing/` | Invoice status/detail covered by TC-25/TC-28; list filters not automated |
| FR-11.2 | Completed-only, one-invoice-per-appointment | `services/billingService.js`, unique `Invoices.appointment_id` constraint | TC-13, TC-25, TC-26 |
| FR-11.3 | Line-item totals, quantity, unit price, tax and invoice number | `services/billingService.js`, `models/InvoiceItem.js`, `models/Invoice.nextInvoiceNumber` | TC-25, TC-37, TC-38 |
| FR-11.4 | Discount, invoice tax, insurance coverage and claim ledger | `services/billingService.js`, `models/InsuranceClaim.js`, `controllers/billingController.js`, `views/billing/adjust.ejs`, `views/billing/claims.ejs` | TC-25, TC-37 |
| FR-11.5 | Invoice status Pending/Partially Paid/Paid | `services/billingService.js`, `models/Invoice.updateStatus` | TC-25, TC-27, TC-28 |
| FR-12.1 | Cash, Card and Insurance payment methods | `services/paymentStrategies.js`, `controllers/billingController.js` | TC-27 (Card), TC-28 (Cash); Insurance method not separately automated |
| FR-12.2 | Partial, zero/negative and over-balance payment rules | `controllers/billingController.js`, `services/paymentStrategies.js` | TC-26 (overpayment), TC-27 (partial); zero/negative not separately automated |
| FR-12.3 | Strategy classes and transaction IDs | `services/paymentStrategies.js`, `services/billingService.processPayment` | TC-27, TC-28 |
| FR-12.4 | Printable receipt and patient receipt ownership | `views/billing/receipt.ejs`, `controllers/billingController.js`, `controllers/portalController.js` | TC-28, TC-32 |
| FR-19.1 | Strategy factory instead of controller switch | `services/paymentStrategies.getPaymentStrategy` | TC-27, TC-28 |
| FR-10.1 | Notifications on appointment events | `services/appointmentService.js`, `services/eventBus.js`, `services/notificationService.js` | TC-10, TC-12, TC-15, TC-18 |
| FR-10.2 | Mock-only gateway with auditable records | `services/notificationService.js`, `models/Notification.js` | TC-10, TC-29; delivery is mock by design |
| FR-10.3 | Retry up to three and flag follow-up | `services/notificationService.js`, `controllers/notificationController.js` | TC-29, TC-30 |
| FR-10.4 | Notification list/detail/filter/follow-up resolution | `controllers/notificationController.js`, `views/notifications/` | TC-30 (resolution); list filters not separately automated |
| FR-13.1 | Real database-backed role dashboards | `controllers/adminController.js`, `controllers/doctorController.js`, `controllers/billingController.js`, `controllers/dashboardController.js`, `controllers/portalController.js` | TC-01 |
| FR-14.1 | Admin account creation/editing/activation | `controllers/adminController.js`, `models/User.js` | TC-33 |
| FR-14.2 | Audit trail for account/clinical operations | `models/ActivityLog.js`, callers across controllers | Not directly asserted by an automated test |
| FR-01.5 / FR-14.1 link | Active accounts and role-scoped access | `middleware/auth.js`, `routes/admin.js` | TC-05, TC-33 |

## 2. Non-functional requirements

| Requirement | Summary | Primary implementation | Verification |
|---|---|---|---|
| NFR-01 | Responsive, polished Bootstrap UI, validation/empty/flash states | `public/css/app.css`, `public/js/app.js`, `views/partials/`, all views | Compile check; TC-01 and workflows; 390 px DOM viewport checks for all five roles; physical-device visual review not performed |
| NFR-02 | Printable receipts/pages | `views/billing/receipt.ejs`, `public/js/app.js` | TC-28 asserts the print control and receipt rendering |
| NFR-03 | Application security controls | `middleware/`, `controllers/`, `models/`, EJS templates | TC-05, TC-06, TC-07, TC-09, TC-21, TC-33 |
| NFR-04 | Maintainable MVC and services | `routes/`, `controllers/`, `models/`, `services/`, `middleware/` | Structural inspection; compile check |
| NFR-05 | Transactions, constraints and central errors | `services/billingService.js`, `database/schema.sql`, `middleware/errorHandler.js` | TC-25–TC-30; error-page variants not separately automated |
| NFR-06 | Auditable mock notifications and retry cap | `services/notificationService.js`, `models/Notification.js` | TC-10, TC-29, TC-30 |
| NFR-07 | Indexed queries, pagination, Singleton/WAL | `database/schema.sql`, `config/db.js`, models | Structural inspection; performance load not benchmarked |
| NFR-08 | Node.js + SQLite portability | `package.json`, `config/db.js`, Node built-ins | Test run on Node.js 24.18.0 |
| NFR-09 | Data integrity and history preservation | schema constraints/indexes, archive workflow, audit logs | TC-11, TC-22–TC-24 |
| NFR-14 | Insurance policy validation | `services/billingService.js`, `services/paymentStrategies.js`, `models/Insurance.js` | Implemented; insurance-specific automated case not present |
| NFR-15 | Attributable clinical-history changes | `RecordChangeRequests`, `ActivityLogs`, record controller | TC-22, TC-23 |
| NFR-16 | Audit logging | `models/ActivityLog.js` and controller call sites | Implemented; not directly asserted |
| NFR-17 | Central error handling and sanitized production errors | `middleware/errorHandler.js`, `views/errors/` | TC-05, TC-06, TC-26, TC-32; 500 sanitization not separately automated |

## 3. Business rules and required patterns

| Item | Implementation | Verification |
|---|---|---|
| BR-1: old doctor edits require approval | `RecordController.update`, `RecordChangeRequest` model | TC-22, TC-23 |
| BR-2: no active doctor/patient double booking | `appointmentService`, partial unique indexes | TC-11 |
| BR-3: age derived, never stored | `utils/helpers.calculateAge`, patient views/controllers | Structural inspection; no `age` column in schema |
| BR-4: completed-only, one invoice per appointment | `billingService`, unique constraint | TC-13, TC-25, TC-26 |
| BR-5: reschedule only active appointments | `appointmentService`, controllers | TC-14, TC-16 |
| BR-6: cancellation retains row | `appointmentService.cancelAppointment` | TC-15 |
| BR-7: mock notifications only | `notificationService.MockGateway` | TC-10, TC-29; documentation explicitly states mock-only |
| BR-8: patient portal ownership | `portalController` ownership checks | TC-32 |
| BR-9: invoice status derived from payments | `billingService.processPayment`, `Invoice` totals | TC-27, TC-28 |
| Singleton pattern | `config/db.js` | Used by every model during the test run |
| Strategy pattern | `services/paymentStrategies.js` | TC-27, TC-28 |
| Observer pattern | `services/eventBus.js`, `services/notificationService.js` | TC-10, TC-12, TC-15, TC-18 |
| Middleware chain | `middleware/auth.js`, `csrf.js`, `rateLimit.js` | TC-02, TC-04, TC-05, TC-06, TC-33 |
| MVC | routes/controllers/models/views | Application starts and all tested routes render |

## 4. Phase 3 extension coverage

These items extend the original Phase 2 scope and are mapped separately so they are not confused with the original numbered SRS requirements.

| Item | Implementation | Verification / status |
|---|---|---|
| Public patient registration | `controllers/authController.showRegister/register`, `views/auth/register.ejs`, `models/User.js`, `models/Patient.js` | TC-35 passed; duplicate email/national ID and 14-digit validation enforced server-side |
| Password reset with provider-ready email | `controllers/authController.js`, `services/emailService.js`, `models/User.js` | TC-36 passed for hashing, expiry and single use; Resend/SendGrid delivery requires credentials; demo links are shown only outside production |
| Invoice line items, tax and receipt CSV | `models/InvoiceItem.js`, `services/billingService.js`, `controllers/billingController.js`, `views/billing/` | TC-37 and TC-38 passed; totals are computed from stored items |
| Insurance claim ledger | `models/InsuranceClaim.js`, `controllers/billingController.js`, `views/billing/claims.ejs` | TC-37 passed for automatic claim creation and status update; no external payer integration exists |
| Reports and CSV export | `models/Report.js`, `controllers/reportController.js`, `routes/reports.js`, `views/reports/` | TC-40 passed for role access, filters and CSV; no charting/BI engine |
| Multi-branch management | `models/Branch.js`, `controllers/adminController.js`, `routes/admin.js`, `views/admin/branches.ejs` | TC-39 passed for audited creation and access control; branch scoping is applied to staff records where assigned |
| Backup, validation and download | `services/backupService.js`, `controllers/backupController.js`, `routes/admin.js`, `views/admin/backups.ejs` | TC-42 passed; isolated restore drill passed; retention is opt-in |
| Arabic/English and RTL shell | `locales/en.js`, `locales/ar.js`, `middleware/i18n.js`, `public/css/app.css` | TC-41 passed for shell, navigation, auth chrome and RTL layout; page bodies outside the shell remain English |
| Automatic appointment reminders | `services/reminderScheduler.js`, `models/Notification.js` | Scheduler is wired and deduplicated by `event_key`; automatic delivery timing is not separately automated |
| Versioned migrations | `database/migrations.js`, `config/db.js` | Live migration evidence: all 16 users and all domain rows preserved; automatic pre-migration backup created |
| Security hardening | `app.js`, `middleware/`, session secret validation | Additional headers, HSTS when HTTPS and production session-secret checks implemented; HTTPS deployment not tested |

## 5. Coverage notes

- `Not automated` means the requirement was implemented and reviewed but not directly exercised by the 42-case suite. It is not marked as a passing test.
- The suite focuses on high-risk workflows: authorization, CSRF, XSS/SQL injection, slot integrity, approval rules, money calculations, retry limits, ownership, registration, reset security, reports, branches, i18n and backups.
- Responsive layout was additionally checked at a 390 px viewport for all five roles; physical-device visual review and formal accessibility scanning remain manual.
- Real email/SMS delivery, real card acquiring and HTTPS deployment remain external configuration tasks and are not claimed as verified.
- The backup/restore path has an isolated drill; the live database itself was not restored.
