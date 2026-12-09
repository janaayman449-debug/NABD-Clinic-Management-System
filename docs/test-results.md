# Actual Test Results

## 1. Latest verified run

| Field | Value |
|---|---|
| Date | 2026-12-07 |
| Platform | Windows |
| Node.js | v24.18.0 |
| npm | 11.16.0 |
| Database | Isolated `tests/.tmp/integration-clinic.db`, seeded, removed after the run |
| Server | Real Express process on an ephemeral localhost port |
| Functional command | `npm test` |
| Static command | `npm run check` |
| Functional result | **34 of 34 passed** |
| Static result | **58 JavaScript files + 58 EJS templates, 0 failures** |
| Final re-verification | Re-run after final UI polish: **34/34 passed** (ephemeral port), static check still **0 failures** |

The production database `database/clinic.db` was not used by this run.

## 2. Functional suite output

```text
> nabd-clinic-management@2.0.0 test
> node tests/run-tests.js


NABD integration suite against http://localhost:53320 (isolated DB)

PASS  All five demo roles sign in and reach a dashboard
PASS  Guest is redirected to sign in for protected pages
PASS  Invalid credentials are rejected
PASS  Login throttle blocks the 11th failed attempt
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
PASS  Logout destroys the authenticated session

------------------------------------------------------------------------
Tests: 34 | Passed: 34 | Failed: 0
------------------------------------------------------------------------
```

## 3. Static check output

```text
> nabd-clinic-management@2.0.0 check
> node tests/compile-check.js

JavaScript files checked: 58
EJS templates compiled: 58
Result: all JavaScript files parsed and all EJS templates compiled.
```

## 4. Defects found and fixed during verification

These were genuine failures encountered while executing the suite, then corrected and re-tested:

| Defect | Impact | Fix |
|---|---|---|
| Models used `info.lastInsertRowId` | better-sqlite3 exposes `lastInsertRowid`; every model `create()` returned `null`, causing 500s on writes | Corrected all model call sites |
| CSRF error page rendered before shared locals | A rejected CSRF request produced 500 because `roleHome` was undefined | Registered shared locals before `csrfProtection`; dynamic 403 title |
| Receptionist home and sidebar linked to `/receptionist` | No route was mounted at that path | Added `routes/receptionist.js` and mounted the canonical home |
| Test harness used `PORT=0` but app coerced it to 3000 | Isolation claim was inaccurate | Port resolver now honours `0` for an ephemeral port |
| Login greeting used first token of full name | “Dr. Hassan Mostafa” rendered as “Welcome back, Dr.!” | Greeting now skips the “Dr.” prefix for display |
| Lighthouse contrast/meta on dashboard pages | Accessibility score 95 and SEO 80 on admin dashboard | Darkened muted/amber tokens, added meta description, cache-busted CSS/JS; Lighthouse re-run: Accessibility 100 / Best Practices 100 / SEO 100 |

## 5. Test isolation evidence

- The suite creates `tests/.tmp/integration-clinic.db` and its WAL files.
- It starts a real HTTP server and parses the ephemeral port from the startup log.
- It exercises real login, CSRF, forms, uploads, redirects and database constraints.
- At the end, it closes the database, stops the child process, deletes uploaded test files and removes the temporary database.
- The main seed database `database/clinic.db` is untouched by the suite.

## 6. Not covered by this run

The following are outside the automated suite and are not claimed as tested here:

- Real SMS/email delivery (intentionally mock-only).
- Real card gateway and real insurance claim integration.
- Visual design review on physical devices or automated accessibility scanning.
- Load/performance benchmarking.
- Password-reset link workflow.
- The optional backup module.

Coverage gaps for specific requirements are listed explicitly in [traceability-matrix.md](traceability-matrix.md).
