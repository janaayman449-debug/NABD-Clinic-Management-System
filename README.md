# NABD Clinic Management System

Role-based clinic management system built for the NABD Clinic capstone. It is a server-rendered Node.js/Express application backed by SQLite, with separate staff and patient experiences, a responsive Bootstrap 5 interface, English/Arabic shell localisation, and an auditable history-preserving workflow.

This repository extends the original Phase 1 prototype and the Phase 2 implementation. It does **not** reset or replace the existing `database/clinic.db`; schema changes are additive and versioned.

## Current verification status

| Item | Result |
|---|---|
| Automated integration suite | **42 / 42 passed** |
| Static checks | **75 JavaScript files + 68 EJS templates, 0 failures** |
| Isolated backup/restore drill | **Passed** against a throwaway database |
| Live database migration | **Applied once; all 16 users and all domain rows preserved** |
| Mobile DOM checks (390 px) | **No page-level horizontal overflow for all five roles** |
| Arabic RTL | **Passed at desktop and mobile widths** |
| Real email/SMS/payment/TLS | **Not configured or not verified** |

See [test-results.md](docs/test-results.md) for exact output and [final-acceptance-report.md](docs/final-acceptance-report.md) for the transparent readiness decision.

## Technology

| Layer | Technology |
|---|---|
| Runtime | Node.js 18+ (verified on Node.js 24.18.0) |
| Web framework | Express 4 |
| Views | EJS + Bootstrap 5.3 + bootstrap-icons |
| Database | SQLite via better-sqlite3, WAL mode, foreign keys enabled |
| Authentication | express-session + bcryptjs |
| Uploads | multer, 5 MB limit, PDF/JPG/PNG only, authenticated downloads |
| Validation | Server-side validators plus browser constraints |
| Architecture | MVC with domain services and shared middleware |

## Quick start

```bash
npm install
npm start
```

Open <http://localhost:3000>.

The application creates `database/clinic.db` from `database/schema.sql` when it does not exist. Demo data is inserted only when the `Users` table is empty. The seed never truncates or resets an existing database. On an existing database, pending migrations run automatically and a consistent `VACUUM INTO` backup is written to `database/backups/` before migration.

## Environment variables

| Variable | Purpose |
|---|---|
| `PORT` | HTTP port (default `3000`; `0` selects an ephemeral port) |
| `DB_PATH` | Alternate SQLite database path (relative or absolute) |
| `SESSION_SECRET` | Session signing secret; a strong value is required in production |
| `NODE_ENV` | `production` enables production error handling and stricter checks |
| `HTTPS=1` | Enables secure cookies and HSTS when behind HTTPS |
| `APP_BASE_URL` | Public base URL used in outgoing email links |
| `EMAIL_PROVIDER` | `resend` or `sendgrid`; leave empty for the explicit `not_configured` state |
| `EMAIL_API_KEY` | Provider API key |
| `EMAIL_FROM` | Verified sender address |
| `EMAIL_FROM_NAME` | Optional sender display name |
| `EMAIL_REPLY_TO` | Optional reply-to address |
| `ALLOW_DEMO_EMAIL=1` | Allows demo-only email links outside development; never enable in production |
| `DISABLE_SCHEDULERS=1` | Disables reminder and daily-backup schedulers (used by tests) |
| `REMINDER_INTERVAL_MINUTES` | Reminder sweep interval (default 15) |
| `REMINDER_HORIZON_HOURS` | How far ahead reminders are queued (default 24) |
| `BACKUP_DIR` | Backup directory (default `database/backups`) |
| `BACKUP_RETENTION_DAYS` | Opt-in automatic deletion; `0` keeps every backup |
| `DEFAULT_TAX_RATE` | Default invoice tax rate when no line-level rate is supplied |
| `MOCK_NOTIFICATION_ALWAYS_FAIL=1` | Forces the mock notification gateway to fail for retry testing |
| `PAYMENT_GATEWAY_PROVIDER` / `PAYMENT_GATEWAY_PUBLIC_KEY` / `PAYMENT_GATEWAY_SECRET` | Reserved for a future online gateway; no real charging is implemented |

## Demo accounts

| Role | Email | Password |
|---|---|---|
| Administrator | `admin@nabd.clinic` | `Admin@123` |
| Receptionist | `reception@nabd.clinic` | `Reception@123` |
| Doctor | `dr.hassan@nabd.clinic` | `Doctor@123` |
| Doctor | `dr.mona@nabd.clinic` | `Doctor@123` |
| Billing Staff | `billing@nabd.clinic` | `Billing@123` |
| Patient | `sarah.ahmed@example.com` | `Patient@123` |

Additional seeded doctor and patient accounts are listed in `database/seed.js`.

## Roles and modules

| Role | Main workspace | Capabilities |
|---|---|---|
| `patient` | `/patient` | Public registration, own appointments (book/reschedule/cancel), own records, prescriptions, attachments, invoices, receipt CSV, notifications, profile |
| `doctor` | `/doctor` | Today’s schedule, appointments, completion, rescheduling, reminders, patients, records, prescriptions, schedule management, doctor performance report |
| `receptionist` | `/receptionist` | Front-desk dashboard, patient registration/search, appointment booking/rescheduling/cancellation, reminders, patient contact/insurance data, read-only medical-record access |
| `billing` | `/billing` | Invoice line items, tax/discount/insurance, payments, receipts, receipt CSV, insurance claim ledger, revenue report |
| `admin` | `/admin` | All operational views, staff accounts, record-change approvals, archived-record restore, branches, reports, backups, activity log |

Exact status values are enforced by the schema and application:

- Appointments: `Scheduled`, `Rescheduled`, `Cancelled`, `Completed`
- Invoices: `Pending`, `Partially Paid`, `Paid`
- Insurance claims: `Draft`, `Submitted`, `Approved`, `Rejected`, `Paid`

## Key business rules

- Public registration creates a linked `Users` + `Patients` account in one transaction, validates a 14-digit national ID and rejects duplicate emails/national IDs.
- Only `Completed` appointments can be invoiced, and each appointment can have exactly one invoice.
- A doctor/patient cannot have two active appointments in the same slot; cancelled appointments release the slot.
- Patient age is always derived from `date_of_birth`; it is never stored.
- A doctor editing a medical record older than 24 hours creates an administrator approval request. Administrator edits save directly. Approval history keeps the previous diagnosis and treatment notes.
- Receptionists can read records but cannot create, edit, archive or prescribe.
- Medical records are archived and restored, never deleted.
- Invoice totals are computed from line items: `(quantity × unit price)`, line or invoice tax, discount, then insurance coverage. Automatic claims are created for insured invoices.
- Payments support `Cash`, `Card` and `Insurance` through Strategy classes. Partial payments update invoice status automatically.
- Notifications are generated through the Observer pattern. The delivery gateway is an auditable mock; no SMS is sent. Email uses a real provider only when configured, otherwise it reports `not_configured`.
- Failed notifications retry up to three times and are flagged for follow-up when exhausted. Staff can also send a manual reminder.
- Automatic reminders run every 15 minutes for appointments in the next 24 hours and use a unique event key to prevent duplicates.

## Security controls

- bcrypt password hashing; inactive accounts are rejected.
- Regenerated session on login, 30-minute cookie lifetime, 10-minute idle timeout, `HttpOnly` and `SameSite=Lax` cookies.
- Persistent login throttle: 5 failed attempts per IP + email per 15 minutes.
- CSRF synchronizer token on all state-changing requests; multipart forms pass the token in the query string because multer runs after CSRF validation.
- Role guards on every staff and portal route; patient portal queries are scoped to the signed-in patient.
- Parameterized SQL throughout and EJS escaping for untrusted output.
- Upload MIME/type validation, size limit and authenticated attachment downloads.
- Password-reset tokens are stored only as SHA-256 hashes, expire after one hour and are single-use with generic responses.
- Security headers: `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`; HSTS when HTTPS is enabled.
- Foreign keys, check constraints, partial unique indexes and transactions protect data integrity.
- Central 401/403/404/500 pages and sanitized production errors.

## Database migrations and backups

- `database/schema.sql` creates the Phase 2 base schema.
- `database/migrations.js` contains additive, versioned migrations tracked in `schema_migrations`.
- Existing databases receive an automatic pre-migration backup through `VACUUM INTO` before any pending migration runs.
- Admin → **Backups & recovery** creates online backups, validates integrity, shows SHA-256 checksums and provides protected download.
- Restore requires the exact confirmation phrase, creates a pre-restore safety copy, and is admin-only. Test restores only against an isolated database.
- Retention is opt-in; the default keeps every backup.

## Design patterns

| Pattern | Location | Purpose |
|---|---|---|
| Singleton | `config/db.js` | One cached better-sqlite3 connection for the application |
| Strategy | `services/paymentStrategies.js` | Cash, Card and Insurance validation/processing behaviour |
| Observer | `services/eventBus.js`, `services/notificationService.js` | Appointment events trigger notification records and delivery |
| Middleware chain | `middleware/auth.js`, `middleware/csrf.js`, `middleware/rateLimit.js` | Session, role, CSRF and login-throttle enforcement |
| MVC | `routes/`, `controllers/`, `models/`, `views/` | Separation of routing, request handling, persistence and presentation |

## Testing

```bash
npm run check                 # JavaScript parse + EJS compile checks
npm test                      # isolated HTTP integration suite (42 cases)
node tests/restore-test.js    # isolated backup/restore drill
```

The integration suite starts a real server on an ephemeral port with a throwaway database under `tests/.tmp/`, exercises workflows over HTTP, and removes the temporary database afterward. It does not touch `database/clinic.db`. The restore drill likewise uses only `tests/.tmp/restore/`.

## Documentation

- [Software Requirements Specification](docs/SRS.md)
- [Architecture and diagrams](docs/diagrams.md)
- [Test cases](docs/test-cases.md)
- [Actual test results](docs/test-results.md)
- [Requirements traceability matrix](docs/traceability-matrix.md)
- [Installation guide](docs/installation-guide.md)
- [User guide](docs/user-guide.md)
- [Backup and recovery guide](docs/backup-recovery-guide.md)
- [Demo and poster plan](docs/demo-and-poster-plan.md)
- [Final acceptance report](docs/final-acceptance-report.md)

## Scope and known external dependencies

- SMS delivery remains simulated and auditable; no SMS provider is configured.
- Email adapters for Resend and SendGrid are implemented and audited, but no provider credentials are configured in this environment. The UI never claims an email was sent when it was not.
- Card payments record a manual/POS transaction. No online card gateway is implemented or verified.
- HTTPS/TLS deployment behaviour requires hosting configuration and was not verified locally.
- Physical printer/scanner output requires hardware and was not verified.
- Arabic covers the shell, navigation, authentication chrome and RTL layout; some page bodies remain English.
- Load/stress testing and formal accessibility scanning were not performed.
- Jira history, the recorded demo video, printed poster and team-contribution evidence are university deliverables outside this repository.
