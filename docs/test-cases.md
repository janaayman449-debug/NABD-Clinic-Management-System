# Test Cases

## 1. Strategy

The functional tests are executable HTTP integration tests, not screenshots or claims. `tests/run-tests.js`:

1. Starts the real Express application on a random port.
2. Creates an isolated SQLite database in `tests/.tmp/`.
3. Runs the normal demo seed.
4. Signs in as real seeded accounts and submits real forms with CSRF tokens.
5. Checks HTTP status, redirects, rendered HTML and database state.
6. Removes the temporary database and uploaded test files afterward.

The production database `database/clinic.db` is never used by the suite.

Static checks are separate: `tests/compile-check.js` parses every project JavaScript file and compiles every EJS template.

## 2. Preconditions

- `npm install` completed.
- Node.js 18+ available (verified on Node.js 24.18.0).
- Ports are assigned dynamically for the test server.
- The test suite creates its own seeded database; no manual data preparation is required.
- Tests execute in suite order because later billing/record scenarios intentionally depend on earlier appointment and patient setup.

## 3. Static checks

| ID | Check | Command | Expected result | Actual result |
|---|---|---|---|---|
| CHK-01 | All project JavaScript files parse | `npm run check` | Every `.js` file passes `node --check` | Pass — 75 files |
| CHK-02 | All EJS templates compile | `npm run check` | Every `.ejs` template compiles with EJS | Pass — 68 templates |

## 4. Automated functional test cases

### Authentication, sessions and authorization

| ID | Test scenario | Procedure / assertion | Expected result | Result |
|---|---|---|---|---|
| TC-01 | All five roles sign in | Log in as admin, receptionist, doctor, billing and patient; assert each redirect target and dashboard status | Each login returns 302 to its role home and each dashboard returns 200 | Pass |
| TC-02 | Guest redirect | Request `/admin` without a session | 302 to `/auth/login` | Pass |
| TC-03 | Invalid credentials | Submit a valid email with a wrong password | 401 with an invalid-credentials message | Pass |
| TC-04 | Login throttle | Submit 5 wrong passwords for an unused email, then a 6th attempt | Attempts 1–5 return 401; attempt 6 returns 429 with the throttle message | Pass |
| TC-05 | Role guards | Request admin, records, billing and patient pages from unauthorized roles | All denied requests return 403 | Pass |
| TC-06 | CSRF rejection | POST a patient registration without a CSRF token | 403 security page; no patient row is created | Pass |
| TC-34 | Logout | Sign out the patient, then request `/patient` | 302 logout; the protected page then redirects to sign-in | Pass |

### Patients, XSS and SQL injection

| ID | Test scenario | Procedure / assertion | Expected result | Result |
|---|---|---|---|---|
| TC-07 | Patient registration and stored-XSS escaping | Register a patient whose name is `<script>alert('xss')</script> QA Patient`; open the profile | Patient row exists; HTML contains escaped `&lt;script&gt;`; raw script tag is absent | Pass |
| TC-08 | Duplicate detection | Re-submit the same name/date/phone with a different email | Redirect to the existing patient; patient count is unchanged | Pass |
| TC-09 | SQL-injection-safe search | Search with `' OR 1=1 --` | 200 response with no SQLite error leakage | Pass |

### Appointments and doctor workflow

| ID | Test scenario | Procedure / assertion | Expected result | Result |
|---|---|---|---|---|
| TC-10 | Valid booking | Find a future doctor slot and book it as receptionist for patient 1 | 302 appointment detail; database row is `Scheduled`; booking notification is `sent` | Pass |
| TC-11 | Double booking | Book the identical doctor/date/time for a different patient | 422 with “already booked”; no extra appointment row | Pass |
| TC-12 | Manual reminder | POST the reminder action for the appointment | 302; one additional notification exists and is `sent` | Pass |
| TC-13 | Invoice before completion | Attempt to generate an invoice for the `Scheduled` appointment | 422; no invoice row | Pass |
| TC-14 | Reschedule | Move the appointment to another available slot on the same date | 302; date/time change; status is `Rescheduled` | Pass |
| TC-15 | Cancellation | Cancel with a reason | 302; row retained; status `Cancelled`; slot unchanged; cancellation notification `sent` | Pass |
| TC-16 | Cancelled reschedule guard | Attempt to reschedule the cancelled appointment | 422 with “cannot be rescheduled” | Pass |
| TC-17 | Second booking | Book a second future appointment for the billing workflow | 302; row is `Scheduled` | Pass |
| TC-18 | Doctor completion | Doctor completes the second appointment | 302; status `Completed`; completion notification added | Pass |

### Medical records, prescriptions and approvals

| ID | Test scenario | Procedure / assertion | Expected result | Result |
|---|---|---|---|---|
| TC-19 | Recent record direct edit | Doctor creates a record for patient 1, then edits it immediately | Record exists; edit saves directly; no change request created | Pass |
| TC-20 | PDF upload and prescription | Upload a valid PDF while editing the recent record; add a prescription | 302; attachment path ends with `.pdf`; diagnosis saved; prescription row exists | Pass |
| TC-21 | Unsupported upload | Upload a `text/plain` file to a record using multipart + query CSRF token | 302 back to referrer; record diagnosis and attachment are unchanged | Pass |
| TC-22 | Old-record approval request | Doctor edits record 4, which is older than 24 hours | 302; original row unchanged; pending request contains the proposed diagnosis | Pass |
| TC-23 | Administrator approval | Open the approval queue and approve the request | 302; request status `Approved`; record receives the proposed diagnosis | Pass |
| TC-24 | Archive and restore | Archive a record, verify the row, then restore it | Row still exists with `is_archived=1`, then `0`; no deletion | Pass |

### Billing and payments

| ID | Test scenario | Procedure / assertion | Expected result | Result |
|---|---|---|---|---|
| TC-25 | Invoice generation | Generate an invoice for the completed appointment with discount 10 | 302 invoice page; status `Pending`; discount applied; payable = total − 10; exactly one invoice | Pass |
| TC-26 | Duplicate invoice and overpayment | Generate a second invoice; submit a payment above the balance | Duplicate returns 422 “already exists”; overpayment returns 422 “cannot exceed”; no extra payment | Pass |
| TC-27 | Partial payment | Submit a Card payment for half the balance | 302 receipt redirect; payment row stored; invoice status `Partially Paid` | Pass |
| TC-28 | Final payment and receipt | Submit Cash for the remaining balance; open the receipt | Invoice status `Paid`; final payment stored; receipt returns 200 with invoice number and print control | Pass |

### Notifications

| ID | Test scenario | Procedure / assertion | Expected result | Result |
|---|---|---|---|---|
| TC-29 | Successful retry | Mark an appointment notification failed with zero retries; retry as admin | 302; status `sent`; retry count becomes 1 | Pass |
| TC-30 | Retry cap and follow-up | Retry a notification already at max attempts, then resolve its follow-up | Retry count remains 3; notification stays failed; follow-up flag is 1, then 0 after resolution | Pass |

### Patient portal and account administration

| ID | Test scenario | Procedure / assertion | Expected result | Result |
|---|---|---|---|---|
| TC-31 | Patient self-booking and cancellation | Patient books a future slot for themselves, then cancels it | Booking is stored for the signed-in patient; status `Scheduled`; cancellation changes it to `Cancelled` | Pass |
| TC-32 | Portal ownership | Patient opens own/other records and invoices | Own record/invoice/receipt return 200; other patient's record returns 404; other invoice redirects to own invoices | Pass |
| TC-33 | Staff account lifecycle | Admin creates a receptionist, logs in as it, deactivates it, then logs in again | Account created and can sign in; after deactivation sign-in returns 403 with deactivated-account message | Pass |

### Phase 3 extensions

| ID | Test scenario | Procedure / assertion | Expected result | Result |
|---|---|---|---|---|
| TC-35 | Public patient registration | Submit the public registration form with a unique email and 14-digit national ID | 302; linked `Users` and `Patients` rows are created in one transaction; confirmation is shown | Pass |
| TC-36 | Password reset security | Request a reset for a seeded account; inspect the stored token, use the link, then reuse it | Only a SHA-256 hash is stored; the first reset succeeds; the second use is rejected; the token expires after one hour | Pass |
| TC-37 | Line items, tax and insurance claim | Generate an invoice with two lines, 10% tax, 80% insurance and a discount | Subtotal 250, tax 25, total 275, insurance 220, payable 55; invoice items and a `Submitted` claim exist; updating the claim to `Approved` is audited | Pass |
| TC-38 | Receipt CSV | Download `/billing/invoices/:id/receipt.csv` as billing staff | CSV contains the invoice number, totals and payment rows with correct content type | Pass |
| TC-39 | Branch management | Admin creates a branch and views the audited branch list | Branch row exists; activity log entry records the creation; non-admin access is denied | Pass |
| TC-40 | Reports and exports | Admin opens appointment, revenue and doctor reports; filters and downloads CSV; billing opens revenue | Allowed roles return 200; CSV responses contain data; unauthorized roles get 403 | Pass |
| TC-41 | Arabic RTL and persistence | Switch to Arabic, open a dashboard, then switch back to English | `dir="rtl"`, `lang="ar-EG"`, Arabic navigation text and RTL sidebar offset; English restores LTR; session persists the choice | Pass |
| TC-42 | Backup create/validate/download | Admin creates a backup through the UI, validates it, then downloads it | Backup file is created outside `public/`; integrity is `ok`; SHA-256 checksum matches; download is admin-only | Pass |

## 5. Result summary

| Metric | Result |
|---|---|
| Functional integration test cases | 42 |
| Passed | 42 |
| Failed | 0 |
| Static checks | 2 of 2 passed |
| Isolated restore drill | Passed against `tests/.tmp/restore` only |
| Responsive viewport checks | Passed at 390 px for all five roles (no page-level horizontal overflow) |
| Test database isolation | Confirmed; temporary database removed after run |

The detailed command, environment and actual output are recorded in [test-results.md](test-results.md).

## 6. Additional verification outside `run-tests.js`

- `node tests/restore-test.js` creates a throwaway seeded database, takes a backup, mutates a patient row, restores the backup, and asserts the mutation is rolled back, the checksum matches, the pre-restore safety copy is recorded, and a wrong confirmation phrase is rejected.
- Browser checks at a 390 × 844 viewport confirmed off-canvas navigation, scrollable data tables and no page-level horizontal overflow for admin, receptionist, doctor, billing and patient homes and their main list pages. Arabic RTL was checked at desktop and mobile widths.
- The live database migration was applied once with a pre-migration `VACUUM INTO` backup; row counts were unchanged before and after.

## 7. Coverage boundaries

The automated suite does not visually judge responsive layout, colour contrast or typography. It does verify that pages render, forms accept/deny data, security controls work, and database state matches the expected workflow. Real SMS/email delivery and real payment acquisition remain outside the automated scope because no provider credentials are configured. The backup/restore path is verified only in the isolated drill, never against `database/clinic.db`.
