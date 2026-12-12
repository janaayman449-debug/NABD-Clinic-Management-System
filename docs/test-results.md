# Actual Test Results

## 1. Latest verified run

| Field | Value |
|---|---|
| Date | 2026-12-10 |
| Platform | Windows |
| Node.js | v24.18.0 |
| Database | Isolated `tests/.tmp/integration-clinic.db`, seeded, removed after the run |
| Server | Real Express process on an ephemeral localhost port |
| Functional command | `npm test` (`node tests/run-tests.js`) |
| Static command | `npm run check` (`node tests/compile-check.js`) |
| Restore command | `node tests/restore-test.js` |
| Functional result | **42 of 42 passed** |
| Static result | **75 JavaScript files + 68 EJS templates, 0 failures** |
| Restore drill | **Passed** against a throwaway database only |
| Live database | `database/clinic.db` migrated once; all pre-existing rows preserved |

The integration suite and restore drill never read or write `database/clinic.db`.

## 2. Functional suite output

```text
NABD integration suite against http://localhost:<ephemeral> (isolated DB)

PASS  All five demo roles sign in and reach a dashboard
PASS  Guest is redirected to sign in for protected pages
PASS  Invalid credentials are rejected
PASS  Login throttle blocks after 5 failed attempts
PASS  Role guards deny cross-module access
PASS  POST without a CSRF token is rejected
PASS  Receptionist registers a patient and EJS escapes stored XSS
PASS  Duplicate patient detection points to the existing record
PASS  Patient search handles SQL-injection text safely
PASS  Receptionist books a valid future appointment
PASS  Double-booking the same doctor slot is rejected
PASS  Manual reminder creates a sent notification
PASS  A non-Completed appointment cannot be invoiced
PASS  Reschedule updates the slot and status
PASS  Cancel keeps the row, frees the slot and notifies the patient
PASS  Cancelled appointments cannot be rescheduled
PASS  Second appointment is created for the billing workflow
PASS  Doctor completes an appointment and creates a completion notification
PASS  Doctor creates a recent record and edits it directly
PASS  Doctor uploads a PDF attachment and adds a prescription
PASS  Record upload rejects an unsupported file type
PASS  Doctor edit of old history waits for administrator approval
PASS  Administrator approves the old-record change
PASS  Medical records archive and restore without deleting the row
PASS  Billing generates one invoice for the Completed appointment
PASS  Duplicate invoices and overpayments are rejected
PASS  Partial payment moves the invoice to Partially Paid
PASS  Final payment marks the invoice Paid and the receipt is printable
PASS  Failed notification can be retried successfully
PASS  Retry limit is capped at three attempts and follow-up can be resolved
PASS  Patient self-books and cancels their own appointment
PASS  Patient portal restricts records and invoices to the signed-in patient
PASS  Administrator creates and deactivates a staff account
PASS  Public patient registration creates linked user and patient records
PASS  Password reset uses a hashed single-use token and can be completed
PASS  Invoice line items, tax and an insurance claim are calculated from the database
PASS  Receipt CSV download contains totals and payment rows
PASS  Administrator manages branches with an audited creation
PASS  Reports render for their allowed roles and export CSV
PASS  Arabic language switch sets RTL and persists in the session
PASS  Administrator can create and validate a database backup
PASS  Logout destroys the authenticated session

------------------------------------------------------------------------
Tests: 42 | Passed: 42 | Failed: 0
------------------------------------------------------------------------
```

## 3. Static check output

```text
JavaScript files checked: 75
EJS templates compiled: 68
Result: all JavaScript files parsed and all EJS templates compiled.
```

## 4. Isolated backup/restore drill

```text
Applied migrations: 001_phase3_multibranch_i18n_billing_security
NABD demo data seeded successfully.
PASS  Isolated restore drill (8 patients preserved, checksum a4eea08452ae…)
```

The drill proves that:

- an online backup is created with a matching SHA-256 checksum;
- the backup passes `PRAGMA integrity_check`;
- a patient-row mutation is rolled back by restoring the backup;
- the row count is unchanged after restore;
- a pre-restore safety backup file and its database record are retained;
- restore without the exact `RESTORE` confirmation phrase is rejected.

The drill runs under `tests/.tmp/restore/` and is deleted afterward. It is never pointed at `database/clinic.db`.

## 5. Live database migration evidence

The live database was stopped, snapshotted, migrated and checked once:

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
| `PRAGMA integrity_check` | — | `ok` |
| `PRAGMA foreign_key_check` | — | 0 violations |

New tables confirmed after migration: `Branches`, `InvoiceItems`, `InsuranceClaims`, `LoginAttempts`, `EmailDeliveries`.
Counts above were captured immediately after migration. Later verification logins and backup checks added audit entries only; the final read-only check found **54 activity logs**, with every domain count unchanged (16 users, 8 patients, 15 appointments, 5 records, 5 invoices, 3 payments).


Safety copies:

- `database/backups/pre-migration-manual-2026-12-10T07-37-54-387Z.db` (explicit manual snapshot, 315,392 bytes)
- `database/backups/pre-migration-2026-12-10T07-37-54-437Z.db` (automatic migration backup, 323,584 bytes)
- `database/backups/clinic-pre-migration-2026-12-09T07-10-42-177Z.db` (earlier rehearsal copy)

## 6. Responsive and RTL verification

DOM-level viewport checks used a same-origin 390 × 844 iframe so that CSS media queries and authenticated pages were exercised at a mobile width. The current desktop viewport was also checked. This is not a substitute for physical-device visual review.

| Role | Home page | Main list page | Horizontal page overflow |
|---|---|---|---|
| Administrator | `/admin` | `/admin/backups` | None |
| Receptionist | `/receptionist` | `/appointments` | None |
| Doctor | `/doctor` | `/records` | None |
| Billing | `/billing` | `/billing/invoices` | None |
| Patient | `/patient` | `/patient/invoices` | None |

Additional findings:

- Mobile sidebar is off-canvas; the hamburger is visible for every role.
- Wide data tables scroll inside `.table-wrap` instead of widening the page.
- Arabic sets `dir="rtl"`, `lang="ar-EG"`, moves the sidebar to the right and translates navigation; English restores LTR.
- Mobile RTL and LTR both report no page-level horizontal overflow at 390 px.
- The billing revenue chart hides value labels on narrow screens so 12 monthly columns fit.

## 7. Defects found and fixed during this verification cycle

| Defect | Impact | Fix |
|---|---|---|
| Patient receipt view expected invoice `items` that the portal controller did not pass | 500 on a patient opening their own receipt | Controller now loads `InvoiceItem.findByInvoice` for invoice detail and receipt |
| Revenue report used `p.payment_method` | 500 on the revenue report because the column is `payments.method` | Query corrected to `p.method` |
| Test client stringified array fields | Line-item invoice test sent a single comma-joined value and hit a 422 | Test client now appends repeated form keys like a browser |
| Restored backup lost the pre-restore and restored-backup metadata records | Safety copy existed on disk but disappeared from the Backups UI | `restoreBackup` re-records both rows in the restored database |
| Mobile topbar overflowed by ~19 px | Page-level horizontal scroll at 390 px | Language switch is icon-only on very small screens; gaps reduced |
| Billing revenue chart overflowed by ~28 px | Page-level horizontal scroll on the billing dashboard | Value labels hidden and gaps reduced on small screens |
| Login throttle tests expected the old 10-attempt policy | Suite mismatch after the DB-backed 5-attempt policy | Test updated to expect 5 failures then 429 |
| Error pages assumed `currentUser`, `roleHome` or `currentUrl` always existed | An aborted request could turn a 500 into a second rendering error | Error views guard shared locals; `compile-check.js` now render-smokes 403/404/500 |

## 8. Not covered by this run

The following are not claimed as tested or working:

- Real email delivery through Resend or SendGrid (adapters exist; credentials are not configured).
- Real SMS delivery (the notification gateway remains an auditable mock).
- Real online card charging (manual card/POS recording only; no gateway credentials).
- HTTPS/TLS deployment behaviour (no hosting certificate configured).
- Physical printer/scanner output.
- Load, stress and long-running soak testing.
- Visual review on physical phones/tablets and formal accessibility scanning.
- Restore of the live production database (restore was proven only on an isolated copy).
- University evidence such as Jira history, the recorded demo video, the printed poster and team-contribution records.

Coverage gaps for specific requirements are listed explicitly in [traceability-matrix.md](traceability-matrix.md).
