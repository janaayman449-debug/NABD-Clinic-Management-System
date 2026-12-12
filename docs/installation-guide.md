# Installation and Deployment Guide

## 1. Prerequisites

| Requirement | Notes |
|---|---|
| Node.js | 18 LTS or newer; verified on Node.js 24.18.0 |
| npm | Included with Node.js |
| Operating system | Windows, macOS or Linux |
| Disk space | At least 100 MB for dependencies plus database/backups |
| Port | Default `3000`; configurable with `PORT` |

No external database server is required. SQLite is embedded.

## 2. First install

```bash
cd "D:\NABD Clinic"
npm install
npm start
```

Open <http://localhost:3000>. On first run the application creates `database/clinic.db`, applies the base schema, runs pending migrations and seeds demo data because the database is empty.

> Do not run `node database/seed.js` against an existing live database. The seed is for empty databases only; the `seedIfEmpty` guard is used by the application, but a manual reset would still be destructive.

## 3. Reusing an existing database

1. Stop any running Node.js process that has the database open.
2. Copy the whole database folder, including `clinic.db`, `clinic.db-wal` and `clinic.db-shm`, or use the backup module.
3. Start the application. `config/db.js` runs pending migrations and writes an automatic pre-migration backup to `database/backups/`.
4. Check the startup log for `Database migrated safely` and confirm row counts in Admin → Reports or the activity log.

Never delete `database/clinic.db` to force a schema refresh.

## 4. Recommended production environment

```text
NODE_ENV=production
SESSION_SECRET=<long random value>
HTTPS=1
APP_BASE_URL=https://your-clinic.example
EMAIL_PROVIDER=resend
EMAIL_API_KEY=<provider key>
EMAIL_FROM=no-reply@your-clinic.example
BACKUP_RETENTION_DAYS=30
```

Notes:

- The application refuses to start in production with a default or missing `SESSION_SECRET`.
- `HTTPS=1` enables secure cookies and HSTS; terminate TLS at a trusted reverse proxy.
- Leave `ALLOW_DEMO_EMAIL` unset in production so reset links are never shown in the UI.
- `DISABLE_SCHEDULERS=1` is intended for tests and maintenance only.

## 5. Reverse proxy and TLS

The application listens on plain HTTP. For public deployment, place it behind a reverse proxy such as Nginx or IIS with a valid certificate, forward the original host/protocol headers, and set `HTTPS=1`.

This repository does **not** include a certificate or a verified TLS deployment. HTTPS behaviour is therefore marked unverified.

## 6. Scheduled jobs

Two in-process schedulers start with the app:

| Job | Default | Control |
|---|---|---|
| Appointment reminders | Every 15 minutes, 24-hour horizon | `REMINDER_INTERVAL_MINUTES`, `REMINDER_HORIZON_HOURS`, `DISABLE_SCHEDULERS` |
| Daily backup | Once per day | `BACKUP_DIR`, `BACKUP_RETENTION_DAYS`, `DISABLE_SCHEDULERS` |

For multi-instance deployments, run one scheduler instance or disable schedulers on extra instances to avoid duplicate work.

## 7. Verification after installation

```bash
npm run check
npm test
node tests/restore-test.js
```

All commands must pass before handing the system to users. The tests use isolated databases and do not touch the live data.

## 8. Troubleshooting

| Symptom | Likely cause | Action |
|---|---|---|
| `SQLITE_BUSY` | Another process holds a long write lock | Stop duplicate servers; keep WAL files with the database |
| Login always redirects to sign-in | Cookies blocked or `HTTPS=1` on plain HTTP | Use HTTP locally or enable HTTPS correctly |
| Session secret error in production | Missing/weak `SESSION_SECRET` | Set a long random secret and restart |
| Email status is `not_configured` | No provider credentials | Configure `EMAIL_PROVIDER`, `EMAIL_API_KEY`, `EMAIL_FROM` or accept the explicit unconfigured state |
| Reset link not visible | Production mode without demo allowance | Check the configured email provider; demo links are intentionally hidden in production |
| Backup restore refused | Wrong confirmation phrase or non-admin user | Use an administrator account and type `RESTORE` exactly |
| Migration backup failure | Backup directory not writable | Fix permissions on `database/backups` or set `BACKUP_DIR` |
