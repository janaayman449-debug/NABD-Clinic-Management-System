# NABD Clinic Management System

Phase 2 capstone implementation of a role-based clinic management system for NABD Clinic. The application is a server-rendered Node.js/Express system backed by SQLite, with separate staff and patient experiences and a responsive healthcare SaaS interface built on Bootstrap 5.

This project extends the original Phase 1 prototype without modifying or resetting the original project in `D:\NABD\nabd-clinic`.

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

The database is created automatically at `database/clinic.db` from `database/schema.sql`. Demo data is inserted only when the `Users` table is empty. The seed never truncates or resets an existing database.

Optional environment variables:

| Variable | Purpose |
|---|---|
| `PORT` | HTTP port (default `3000`) |
| `DB_PATH` | Alternate SQLite database path (relative or absolute) |
| `SESSION_SECRET` | Session signing secret |
| `NODE_ENV` | Set to `production` for production error messages |
| `HTTPS=1` | Enables secure cookies when combined with `NODE_ENV=production` |
| `MOCK_NOTIFICATION_ALWAYS_FAIL=1` | Forces the mock notification gateway to fail (testing/demo) |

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
| `patient` | `/patient` | Own appointments, booking/rescheduling/cancellation, own records, prescriptions, attachments, invoices, receipts and notifications |
| `doctor` | `/doctor` | Today’s schedule, appointments, completion, rescheduling, reminders, patients, records, prescriptions, schedule management |
| `receptionist` | `/receptionist` | Front-desk dashboard, patient registration/search, appointment booking/rescheduling/cancellation, reminders, patient contact/insurance data |
| `billing` | `/billing` | Invoice generation, discounts/insurance adjustments, payments, receipts, patient billing view |
| `admin` | `/admin` | All operational views, account management, record-change approvals, archived-record restore, activity log |

Exact status values are enforced by the schema and application:

- Appointments: `Scheduled`, `Rescheduled`, `Cancelled`, `Completed`
- Invoices: `Pending`, `Partially Paid`, `Paid`

## Key business rules

- Only `Completed` appointments can be invoiced, and each appointment can have exactly one invoice.
- A doctor/patient cannot have two active appointments in the same slot; cancelled appointments release the slot.
- Patient age is always derived from `date_of_birth`; it is never stored.
- A doctor editing a medical record older than 24 hours creates an administrator approval request. Administrator edits save directly.
- Medical records are archived and restored, never deleted.
- Notifications are generated through the Observer pattern. The gateway is deliberately a mock: messages are logged and stored, never actually sent by SMS or email.
- Failed notifications retry up to three times and are flagged for follow-up when exhausted. Staff can also send a manual reminder.
- Payments support `Cash`, `Card` and `Insurance` through Strategy classes. Partial payments update invoice status automatically.

## Design patterns

| Pattern | Location | Purpose |
|---|---|---|
| Singleton | `config/db.js` | One cached better-sqlite3 connection for the application |
| Strategy | `services/paymentStrategies.js` | Cash, Card and Insurance validation/processing behaviour |
| Observer | `services/eventBus.js`, `services/notificationService.js` | Appointment events trigger notification records and mock delivery |
| Middleware chain | `middleware/auth.js`, `middleware/csrf.js`, `middleware/rateLimit.js` | Session, role, CSRF and login-throttle enforcement |
| MVC | `routes/`, `controllers/`, `models/`, `views/` | Separation of routing, request handling, persistence and presentation |

## Security controls

- bcrypt password hashing; inactive accounts are rejected.
- Regenerated session on login, 30-minute cookie lifetime, 10-minute idle timeout, `HttpOnly` and `SameSite=Lax` cookies.
- Login throttle: 10 failed attempts per IP + email per 15 minutes.
- CSRF synchronizer token on all state-changing requests; multipart forms pass the token in the query string because multer runs after CSRF validation.
- Role guards on every staff and portal route; patient portal queries are scoped to the signed-in patient.
- Parameterized SQL throughout.
- EJS escaping for untrusted output.
- Upload MIME/type validation, size limit and authenticated attachment downloads.
- Security headers: `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`.
- Foreign keys, check constraints, partial unique indexes and transactions protect data integrity.
- Central 401/403/404/500 pages and sanitized production errors.

## Verification

```bash
npm run check   # JavaScript parse + EJS compile checks
npm test        # isolated HTTP integration suite
```

Latest verified result:

- `npm run check`: **58 JavaScript files checked, 58 EJS templates compiled, 0 failures**
- `npm test`: **34 tests, 34 passed, 0 failed**

The integration suite starts a real server on a random port with a throwaway database, exercises workflows over HTTP, and removes the temporary database afterward. It does not touch `database/clinic.db`.

## Documentation

- [Software Requirements Specification](docs/SRS.md)
- [Architecture and diagrams](docs/diagrams.md)
- [Test cases](docs/test-cases.md)
- [Traceability matrix](docs/traceability-matrix.md)
- [Actual test results](docs/test-results.md)

## Scope notes

- SMS and email delivery is intentionally simulated. The UI and documentation never claim real delivery.
- The optional backup module is not part of the five required Phase 2 modules; the `Backups` table is reserved for future work.
- The responsive UI is designed for desktop, tablet and mobile widths; automated tests verify rendering and workflows, not visual design quality.
