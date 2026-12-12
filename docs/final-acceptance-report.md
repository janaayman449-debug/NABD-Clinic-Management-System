# Final Acceptance Report

**Project:** NABD Clinic Management System  
**Working copy:** `D:\NABD Clinic`  
**Report date:** 2026-12-10  
**Authoritative inputs:** `D:\NABD\NABD_Clinic_SRS_IEEE (1).pdf` and `D:\NABD\NABD_Phase2_Work_Plan.pdf`  
**Database:** existing `database/clinic.db` preserved and migrated in place  
**Release action:** no commit, push, deploy or hosting/secret change was performed

---

## A. Executive summary

The system has moved from a **NOT READY** strict audit result to a **conditionally acceptable academic-demo state**.

The five required clinical modules — authentication/roles, patients, appointments, medical records/prescriptions, and billing/payments — are implemented and exercised end-to-end. Phase 3 extensions now also cover public registration, secure password reset, line-item/tax/insurance billing, claims, reports, branches, backups, migrations, Arabic/RTL shell support and responsive fixes.

| Measure | Before this cycle | After this cycle |
|---|---|---|
| Strict compliance estimate (93-item checklist) | 60.8% (56.5 / 93) | **86.0% (80 / 93)** |
| Evidence-weighted estimate (partial = 0.5) | 68.1% | **89.2% (83 / 93)** |
| Automated integration tests | 34 / 34 | **42 / 42** |
| Static checks | 58 JS / 58 EJS | **75 JS / 68 EJS, 0 failures** |
| Isolated restore drill | Not present | **Passed** |
| Live database migration | Not applied | **Applied; all rows preserved** |
| Five-role mobile check | Not evidenced | **No page-level overflow at 390 px** |
| Arabic RTL | Not evidenced | **Desktop + mobile passed** |

**Acceptance decision:** **Conditionally accepted for academic demonstration. Not approved for production deployment.** Product readiness is high, but real email, online card charging, HTTPS/TLS, hardware output, load/accessibility testing and university evidence remain open or externally blocked.

The percentage is an evidence-based engineering estimate using the same 93-item checklist as the prior audit, not a formally certified auditor score. The 13 residual items are listed in section C.4.

---

## B. Scope, constraints and method

### B.1 Constraints honoured

- The existing application, stack, five roles and working data were preserved.
- `database/clinic.db` was never reset, deleted, recreated or overwritten with seed data.
- `seed:reset` and destructive scripts were not run.
- Migrations are additive and versioned; a consistent pre-migration backup is created automatically.
- Automated tests and the restore drill use isolated temporary databases only.
- No commit, push, deploy, Git-history rewrite or hosting/secret change was made.
- External integrations are not claimed to work without configuration and testing.

### B.2 Verification method

1. Compared the implementation against the SRS and Phase 2 work plan.
2. Added missing schema, services, routes, controllers and views without replacing working modules.
3. Ran the real Express server over HTTP against a seeded throwaway database.
4. Exercised authentication, CSRF, authorization, XSS/SQL-injection handling, booking, records, approvals, billing, claims, reports, branches, backups and i18n.
5. Ran a separate restore drill against a throwaway database.
6. Migrated the live database once, with before/after row counts, integrity and foreign-key checks.
7. Performed DOM-level responsive checks at a 390 × 844 viewport for all five roles, plus Arabic RTL at desktop and mobile widths.
8. Re-ran static compilation checks after all edits.

### B.3 Environment

| Item | Value |
|---|---|
| Platform | Windows |
| Node.js | v24.18.0 |
| Database | SQLite via better-sqlite3, WAL mode |
| Test database | `tests/.tmp/integration-clinic.db` (removed after run) |
| Restore database | `tests/.tmp/restore/restore-clinic.db` (removed after drill) |
| Live database | `database/clinic.db` |
| Test server | Real Express process on an ephemeral localhost port |

---

## C. Before/after compliance

### C.1 Status by area

| Area | Before | After | Evidence |
|---|---|---|---|
| Authentication and accounts | Partial | Complete for local auth | Login, logout, throttle, inactive account, public registration, reset flow |
| Roles and authorization | Complete | Complete | All five roles, role guards, ownership boundaries |
| Patients | Complete | Complete + public registration | Registration, duplicate detection, search, profile |
| Appointments | Complete | Complete | Booking, reschedule, cancel, completion, reminders, conflict rules |
| Medical records and prescriptions | Partial | Complete | Recent edits, >24 h approval, previous values, attachments, archive/restore, receptionist read-only |
| Billing and payments | Partial | Complete for manual/POS workflow | Line items, tax, discount, insurance, partial/final payments, receipts, CSV |
| Insurance claims | Missing | Complete for local ledger | Auto-create/update, status updates, claims view |
| Notifications | Partial | Complete for mock + provider-ready email | Observer delivery, retries, reminder scheduler, email audit |
| Reports | Missing | Complete | Appointments, revenue, doctor performance, filters, CSV, print |
| Branches | Missing | Complete | Default branch, admin management, scoped staff |
| Backups and recovery | Missing/out of scope | Complete | Manual/daily backups, integrity, checksum, download, restore + safety copy |
| Migrations | Missing | Complete | Versioned additive migration, pre-migration backup, live evidence |
| Arabic/English | Missing | Partial | Shell, navigation, auth and RTL complete; some page bodies English |
| Responsive UI | Partial | Stronger | Mobile sidebar, table scrolling, topbar/chart overflow fixed |
| Security | Partial | Stronger | Hashed reset tokens, DB-backed throttle, headers, HSTS when HTTPS |
| Documentation | Outdated | Updated | README, test evidence, traceability, installation/user/backup guides, this report |

### C.2 What was closed this cycle

- Public patient registration with transaction-safe user/patient creation and duplicate detection.
- Secure password reset: hashed at rest, single-use, one-hour expiry, generic responses, no token logging, provider-ready email.
- Persistent DB-backed login throttle at 5 failures per 15 minutes.
- Email adapter with Resend/SendGrid support, delivery audit and explicit `not_configured` state.
- Appointment reminder scheduler with 24-hour horizon, 15-minute sweep and duplicate-prevention keys.
- Line-item invoices with quantity, unit price, per-line tax, invoice tax, discount and insurance.
- Automatic insurance claim creation/update and a claims ledger.
- Receipt CSV export and patient receipt ownership.
- Appointment, revenue and doctor-performance reports with filters, CSV and print.
- Branch management and audited creation.
- Backup creation, validation, checksum, protected download, restore and pre-restore safety copy.
- Versioned migrations with automatic pre-migration backup.
- Arabic/English shell localisation, RTL layout and session persistence.
- Receptionist record permissions narrowed to read-only.
- Previous diagnosis/treatment values retained in approval history.
- Responsive fixes for the mobile topbar and billing revenue chart.
- Error-page rendering hardened so a failure cannot cascade into a second exception.
- Expanded automated suite from 34 to 42 cases.

### C.3 Changed-file groups

Tracked files modified: **50**. New source/documentation files: **20+**. Highlights:

| Group | Files |
|---|---|
| Runtime/wiring | `app.js`, `config/constants.js`, `config/db.js`, `middleware/i18n.js`, `middleware/rateLimit.js` |
| Migrations/models | `database/migrations.js`, `models/Branch.js`, `models/InvoiceItem.js`, `models/InsuranceClaim.js`, `models/Report.js`, plus updated `User`, `Patient`, `Doctor`, `DoctorSchedule`, `Appointment`, `Invoice`, `MedicalRecord`, `Notification`, `RecordChangeRequest` |
| Services | `services/billingService.js`, `services/backupService.js`, `services/emailAdapter.js`, `services/reminderScheduler.js`, `services/paymentGatewayAdapter.js`, plus appointment/notification/payment updates |
| Controllers/routes | `controllers/authController.js`, `billingController.js`, `portalController.js`, `recordController.js`, `backupController.js`, `branchController.js`, `reportController.js`; `routes/admin.js`, `auth.js`, `billing.js`, `reports.js` |
| Views | Registration, forgot-password, billing generate/invoice/receipt/claims, backup/branch/report views, record approval history, shell partials |
| Client assets | `public/css/app.css`, `public/js/app.js` |
| Tests | `tests/run-tests.js`, `tests/restore-test.js`, `tests/compile-check.js` |
| Docs | `README.md`, `docs/test-cases.md`, `docs/test-results.md`, `docs/traceability-matrix.md`, new installation/user/backup guides and this report |

### C.4 Residual items behind the 13-point gap

| # | Residual item | Status | Why it remains |
|---|---|---|---|
| 1 | Real email delivery through Resend/SendGrid | Partial | Adapter and audit exist; no provider credentials configured, so no live send was tested |
| 2 | Complete Arabic translation of every page body | Partial | Shell, navigation, auth and common chrome are translated; some content pages remain English |
| 3 | Automatic reminder scheduler execution evidence | Partial | Scheduler is wired and deduplicated; timing is not covered by the HTTP suite |
| 4 | Doctor schedule-management automated evidence | Partial | Implemented and rendered; no dedicated automated case |
| 5 | Direct audit-log assertion | Partial | Audit entries are written and visible; tests assert them only indirectly |
| 6 | Insurance payment-method direct test | Partial | Insurance adjustment/claim is tested; the Insurance payment Strategy is not separately exercised |
| 7 | Online card gateway | Not met | Manual/POS card recording only; no gateway credentials or provider mapping |
| 8 | HTTPS/TLS deployment verification | Not met | Requires hosting, certificate and reverse-proxy configuration |
| 9 | Physical printer/scanner output | Not verified | Requires hardware |
| 10 | Load/performance benchmark | Not done | No stress/soak run or profiling report |
| 11 | Physical-device visual/accessibility scan | Not done | DOM viewport checks only; no phone/tablet review or formal audit |
| 12 | Jira history evidence | Missing | University/external workspace evidence |
| 13 | Video/poster/team-contribution evidence package | Missing | Recording, printing and team records are external actions |

This is why the report does **not** claim 100% or production readiness.

---

## D. Implemented capabilities

### D.1 Authentication and accounts

- Email/password login with bcrypt and inactive-account rejection.
- Session regeneration, idle timeout, `HttpOnly`, `SameSite=Lax`, secure cookies under HTTPS.
- Persistent login throttle at 5 failures per 15 minutes per IP + email.
- Role-based post-login homes for all five roles.
- Public patient registration with server validation, 14-digit national ID, duplicate handling and transactional user/patient creation.
- Password reset with SHA-256-hashed, single-use, one-hour tokens. Real email is provider-ready; the UI never pretends delivery when unconfigured.

### D.2 Patients

- Staff registration/search/profile with duplicate detection.
- Optional insurance policy capture.
- Contact and demographic updates.
- Age derived from date of birth.
- Patient portal limited to the signed-in patient's own data.

### D.3 Appointments and doctors

- Staff and patient booking with working-hours and slot validation.
- Active double-booking prevention using service checks and partial unique indexes.
- Reschedule and cancel with notifications; cancellation keeps the row and frees the slot.
- Doctor completion enables billing.
- Manual reminders.
- Automatic reminders for the next 24 hours with deduplication.
- Doctor schedule management and doctor performance reporting.

### D.4 Medical records

- Diagnosis, treatment notes and prescriptions.
- PDF/JPG/PNG attachments up to 5 MB with authenticated downloads.
- Recent edits save directly; edits older than 24 hours create an administrator approval request.
- Approval history shows proposed and previous diagnosis/treatment values.
- Archive and restore, never delete.
- Receptionists may read but not create/edit/archive/prescribe.
- Branch ID retained on records.

### D.5 Billing, payments and claims

- Completed-appointment-only, one-invoice-per-appointment enforcement.
- Line items with description, quantity, unit price and tax rate.
- Invoice-level tax for lines left at 0%, discount and insurance coverage.
- Automatic claim creation/update for insured invoices; claim statuses `Draft`, `Submitted`, `Approved`, `Rejected`, `Paid`.
- Cash, Card and Insurance Strategy classes; partial payments update invoice status.
- Overpayment and invalid-amount rejection.
- Printable receipt and receipt CSV.
- Claims ledger and revenue report.

### D.6 Reports, branches and backups

- Appointment, revenue and doctor-performance reports with date/status/branch/doctor filters.
- Role-filtered access and CSV exports.
- Print-friendly report pages.
- Branch management with a default `Main Branch` for existing data and audited creation.
- Manual/daily SQLite backups with SHA-256 checksums and integrity validation.
- Protected download outside the web root.
- Admin-only restore with exact `RESTORE` confirmation and pre-restore safety backup.
- Opt-in retention; default keeps all backups.

### D.7 Localisation and responsive UI

- English/Arabic dictionaries, English fallback and session persistence.
- Arabic sets `dir="rtl"`, `lang="ar-EG"`, right-side navigation and RTL spacing.
- Bootstrap RTL stylesheet and RTL CSS overrides.
- Mobile off-canvas sidebar, scrollable table containers, compact topbar and chart adjustments.

---

## E. Migration evidence

The live database was migrated once after stopping the app. A manual snapshot and an automatic migration backup were created first.

| Check | Before | After |
|---|---|---|
| Users | 16 | 16 |
| Patients | 8 | 8 |
| Doctors | 4 | 4 |
| Appointments | 15 | 15 |
| Medical records | 5 | 5 |
| Prescriptions | 5 | 5 |
| Invoices | 5 | 5 |
| Payments | 3 | 3 |
| Notifications | 5 | 5 |
| Activity logs | 39 | 39 |
| Insurance policies | 4 | 4 |
| Applied migrations | none | `001_phase3_multibranch_i18n_billing_security` |
| Integrity | — | `ok` |
| Foreign-key violations | — | 0 |

New tables confirmed: `Branches`, `InvoiceItems`, `InsuranceClaims`, `LoginAttempts`, `EmailDeliveries`.
Counts above were captured immediately after migration. Later verification logins and backup checks added audit entries only; the final read-only check found **54 activity logs**, with every domain count unchanged (16 users, 8 patients, 15 appointments, 5 records, 5 invoices, 3 payments).


Safety copies:

- `database/backups/pre-migration-manual-2026-12-10T07-37-54-387Z.db`
- `database/backups/pre-migration-2026-12-10T07-37-54-437Z.db`
- `database/backups/clinic-pre-migration-2026-12-09T07-10-42-177Z.db`

The live database was **not** restored. Restore was proven only against an isolated copy.

---

## F. Test evidence

### F.1 Automated integration suite — 42 / 42 passed

Groups covered:

- Authentication, throttle, CSRF, role guards, logout.
- Patient registration, duplicate detection, XSS escaping, SQL-injection-safe search.
- Appointment booking, conflict rejection, reminder, reschedule, cancel, completion.
- Record creation, direct edit, old-record approval, admin approval, attachments, prescriptions, archive/restore.
- Invoice generation, duplicate/overpayment rejection, partial/final payments, printable receipt.
- Notification retry and retry cap.
- Patient self-service and ownership.
- Staff account lifecycle.
- Public registration and password-reset hashing/single use.
- Line-item tax/insurance claim and receipt CSV.
- Branch management, reports/CSV, Arabic RTL, backup creation/validation.
- Session destruction on logout.

Full output is recorded in [test-results.md](test-results.md).

### F.2 Static checks — 0 failures

```text
JavaScript files checked: 75
EJS templates compiled: 68
Result: all JavaScript files parsed and all EJS templates compiled.
```

### F.3 Isolated restore drill — passed

```text
PASS  Isolated restore drill (8 patients preserved, checksum a4eea08452ae…)
```

Verified: checksum match, integrity, mutation rollback, unchanged row count, safety backup record, wrong-confirmation rejection.

### F.4 Defects found and fixed during verification

- Patient receipt failed because invoice items were not passed to the view.
- Revenue report used a non-existent `payment_method` column.
- Test client stringified repeated line-item fields.
- Restored backups lost safety-copy metadata inside the replaced database.
- Mobile topbar overflowed horizontally.
- Billing revenue chart overflowed horizontally.
- Throttle test still expected the retired 10-attempt policy.
- Error pages assumed shared locals; an aborted request could break the 500 page itself. Error views now guard locals and the static check render-smokes 403/404/500.

All were fixed and the complete suite re-run green.

---

## G. Responsive, localisation and accessibility evidence

| Role | Home page | Main list page | 390 px overflow |
|---|---|---|---|
| Administrator | `/admin` | `/admin/backups` | None |
| Receptionist | `/receptionist` | `/appointments` | None |
| Doctor | `/doctor` | `/records` | None |
| Billing | `/billing` | `/billing/invoices` | None |
| Patient | `/patient` | `/patient/invoices` | None |

Arabic RTL checks:

- `dir="rtl"`, `lang="ar-EG"`.
- Sidebar moved to the right; main content margin mirrored.
- Arabic navigation and auth text rendered.
- Mobile RTL at 390 px: no page-level overflow, hamburger visible.
- Switching back to English restored LTR.

Limitations: these are DOM/CSS measurements in a browser, not screenshots on physical devices. Formal WCAG/axe/Lighthouse re-audit and colour-contrast review were not performed in this cycle.

---

## H. Security and data-integrity assessment

| Control | Status |
|---|---|
| bcrypt password hashing | Implemented |
| Session regeneration and idle timeout | Implemented |
| CSRF on state-changing requests | Implemented and tested |
| Role and ownership authorization | Implemented and tested |
| SQL injection resistance | Parameterized SQL; tested |
| XSS escaping | EJS escaping; tested with stored payload |
| Upload type/size validation | Implemented and tested |
| Authenticated attachment download | Implemented |
| Login throttling | DB-backed; tested |
| Password-reset token hashing/expiry/single use | Implemented and tested |
| Generic reset responses | Implemented |
| No reset-token logging in production | Implemented |
| Security headers / HSTS when HTTPS | Implemented; HTTPS not deployment-tested |
| Foreign keys / constraints / transactions | Enabled; migration checks clean |
| Audit logging | Implemented; direct assertion still partial |
| Central error pages / sanitized production errors | Implemented; not exhaustively tested |
| Backups outside web root / admin download / restore confirmation | Implemented and tested |
| Backup encryption | Not implemented; protect with OS/storage controls |

Residual security risks are mainly deployment-level: TLS termination, email provider credentials, gateway integration, and operational access to backup files.

---

## I. External dependencies and university evidence

### I.1 External integrations

| Dependency | Current state | What is needed to claim it works |
|---|---|---|
| Email (Resend/SendGrid) | Provider-ready adapter, audit, explicit `not_configured` | Set `EMAIL_PROVIDER`, `EMAIL_API_KEY`, `EMAIL_FROM`; send a real reset/registration email and record evidence |
| SMS | Auditable mock | A provider adapter and credentials, or formal acceptance that SMS is simulated |
| Online card charging | Not implemented | Gateway selection, credentials, request/response mapping, PCI/security review, sandbox tests |
| Manual card/POS | Recorded as a payment method | This is not an online charge and is labelled as such |
| HTTPS/TLS | Not verified | Certificate, reverse proxy, `HTTPS=1`, secure-cookie/HSTS test |
| Printer/scanner | Not verified | Physical device test and evidence |

### I.2 University/external evidence still required

- Jira project history: epics, stories, sprint boards, burndown and assignment evidence.
- Recorded end-to-end demo video using the five roles.
- Printed poster and final presentation slides.
- Team-contribution matrix and meeting/peer evidence.
- Final submission packaging and university-specific forms.

### I.3 Product documentation delivered

- `README.md` — current setup, env, roles, tests and scope.
- `docs/test-cases.md` — 42 functional cases and static checks.
- `docs/test-results.md` — exact latest evidence, migration and responsive results.
- `docs/traceability-matrix.md` — requirement-to-code-to-test mapping.
- `docs/installation-guide.md` — install, production env, TLS notes, troubleshooting.
- `docs/user-guide.md` — role-by-role operating instructions.
- `docs/backup-recovery-guide.md` — backup, validation, restore and disaster recovery.
- `docs/final-acceptance-report.md` — this report.

---

## J. Acceptance decision and next actions

### J.1 Decision

**CONDITIONALLY ACCEPTED FOR ACADEMIC DEMONSTRATION.**  
**NOT APPROVED FOR PRODUCTION DEPLOYMENT.**

Rationale:

- All 42 automated integration tests pass.
- Static checks pass for 75 JavaScript files and 68 EJS templates.
- The isolated restore drill passes.
- The live database was migrated with every existing row preserved.
- All five roles were exercised; responsive and Arabic RTL shell checks passed.
- The five core modules are functional end-to-end.
- Production blockers are external or explicitly unverified, not hidden failures.

### J.2 Conditions for unconditional/product acceptance

1. Configure a real email provider and prove one real reset/registration email end-to-end.
2. Deploy behind TLS and verify secure cookies, HSTS and redirect behaviour.
3. Either integrate an online payment gateway or formally accept manual card/POS recording as the product boundary.
4. Test receipt printing and any scanner workflow on the actual hardware.
5. Complete physical-device visual review and a formal accessibility scan.
6. Run a load/soak test and record response times and error rates.
7. Complete Jira, video, poster and team-contribution evidence.
8. Optionally complete Arabic page-body translation and direct audit/insurance-payment test cases.

### J.3 Immediate hand-over actions

1. Review this report and the updated README.
2. Keep the pre-migration and pre-restore backups until the university submission is closed.
3. Do not run `seed:reset` or delete `database/clinic.db`.
4. Record the demo video using the seeded accounts in the README.
5. Capture the test output and migration evidence into the university submission pack.
6. If the work is to be published later, commit the reviewed changes deliberately; nothing was committed or pushed in this cycle.

### J.4 Sign-off fields

| Field | Value |
|---|---|
| Technical verification completed | 2026-12-10 |
| Strict compliance estimate | 86.0% (80 / 93) |
| Evidence-weighted estimate | 89.2% (83 / 93) |
| Automated tests | 42 / 42 passed |
| Static checks | 0 failures |
| Restore drill | Passed (isolated) |
| Live migration | Passed; row counts preserved |
| Production readiness | Blocked on external configuration/evidence |
| Academic demo readiness | Ready, subject to university evidence package |
