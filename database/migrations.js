'use strict';

/**
 * Versioned, additive SQLite migrations.
 *
 * The original Phase 2 schema is still created by database/schema.sql. Every
 * change introduced after Phase 2 lives here so that an existing clinic.db is
 * upgraded without dropping tables or rewriting existing rows.
 *
 * Rules:
 *  - Never DROP a table or column.
 *  - Never rewrite existing values unless filling a new NOT NULL default.
 *  - Every migration is idempotent enough to be safe if a previous run was
 *    interrupted before schema_migrations was written.
 */

const fs = require('fs');
const path = require('path');

function quoteIdent(identifier) {
  return `"${String(identifier).replace(/"/g, '""')}"`;
}

function tableExists(db, table) {
  return Boolean(db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?"
  ).get(table));
}

function columnExists(db, table, column) {
  if (!tableExists(db, table)) return false;
  return db.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all()
    .some(row => row.name === column);
}

function addColumn(db, table, column, definition) {
  if (!columnExists(db, table, column)) {
    db.exec(`ALTER TABLE ${quoteIdent(table)} ADD COLUMN ${quoteIdent(column)} ${definition}`);
  }
}

function createIndex(db, name, sql) {
  // The SQL already carries the index name; only make it idempotent.
  db.exec(sql.replace(/^CREATE INDEX\s+/, 'CREATE INDEX IF NOT EXISTS '));
}

const migrations = [
  {
    id: '001_phase3_multibranch_i18n_billing_security',
    description: 'Branches, national IDs, language preference, invoice lines/tax, insurance claims, backup metadata, persistent login throttling and notification dedupe keys.',
    up(db) {
      // ---- Branches ---------------------------------------------------------
      if (!tableExists(db, 'Branches')) {
        db.exec(`
          CREATE TABLE Branches (
            branch_id   INTEGER PRIMARY KEY AUTOINCREMENT,
            name        VARCHAR(120) NOT NULL,
            code        VARCHAR(20)  NOT NULL UNIQUE,
            address     TEXT,
            phone       VARCHAR(30),
            email       VARCHAR(150),
            is_active   INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
            created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
          );
        `);
      }
      db.prepare(`
        INSERT OR IGNORE INTO Branches (branch_id, name, code, address, phone, email, is_active)
        VALUES (1, 'Main Branch', 'MAIN', 'Default branch for existing records', NULL, NULL, 1)
      `).run();

      // ---- Users ------------------------------------------------------------
      addColumn(db, 'Users', 'language', "TEXT NOT NULL DEFAULT 'en'");
      addColumn(db, 'Users', 'branch_id', 'INTEGER');
      addColumn(db, 'Users', 'reset_token_used_at', 'DATETIME');
      db.exec("UPDATE Users SET branch_id = 1 WHERE branch_id IS NULL AND role <> 'admin'");
      createIndex(db, 'idx_users_branch', 'CREATE INDEX idx_users_branch ON Users(branch_id)');

      // ---- Patients ---------------------------------------------------------
      addColumn(db, 'Patients', 'national_id', 'VARCHAR(30)');
      addColumn(db, 'Patients', 'registration_source', "VARCHAR(20) NOT NULL DEFAULT 'staff'");
      createIndex(db, 'idx_patients_national_id', 'CREATE INDEX idx_patients_national_id ON Patients(national_id)');
      db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS uq_patients_national_id
        ON Patients(national_id)
        WHERE national_id IS NOT NULL AND national_id <> ''
      `);

      // ---- Doctors and schedules -------------------------------------------
      addColumn(db, 'Doctors', 'branch_id', 'INTEGER NOT NULL DEFAULT 1');
      addColumn(db, 'DoctorSchedules', 'branch_id', 'INTEGER NOT NULL DEFAULT 1');
      createIndex(db, 'idx_doctors_branch', 'CREATE INDEX idx_doctors_branch ON Doctors(branch_id)');
      createIndex(db, 'idx_schedules_branch', 'CREATE INDEX idx_schedules_branch ON DoctorSchedules(branch_id)');

      // ---- Appointments -----------------------------------------------------
      addColumn(db, 'Appointments', 'branch_id', 'INTEGER NOT NULL DEFAULT 1');
      addColumn(db, 'Appointments', 'cancellation_reason', 'TEXT');
      createIndex(db, 'idx_appointments_branch_date', 'CREATE INDEX idx_appointments_branch_date ON Appointments(branch_id, appointment_date)');

      // ---- Medical records --------------------------------------------------
      addColumn(db, 'MedicalRecords', 'branch_id', 'INTEGER NOT NULL DEFAULT 1');
      createIndex(db, 'idx_records_branch', 'CREATE INDEX idx_records_branch ON MedicalRecords(branch_id)');
      addColumn(db, 'RecordChangeRequests', 'previous_diagnosis', 'TEXT');
      addColumn(db, 'RecordChangeRequests', 'previous_treatment_notes', 'TEXT');

      // ---- Notifications ----------------------------------------------------
      addColumn(db, 'Notifications', 'event_key', 'VARCHAR(120)');
      addColumn(db, 'Notifications', 'message_type', 'VARCHAR(30)');
      addColumn(db, 'Notifications', 'reminder_for', 'DATE');
      addColumn(db, 'Notifications', 'delivery_provider', 'VARCHAR(40)');
      db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_event_key
        ON Notifications(event_key)
        WHERE event_key IS NOT NULL
      `);

      // ---- Invoices and billing --------------------------------------------
      addColumn(db, 'Invoices', 'branch_id', 'INTEGER NOT NULL DEFAULT 1');
      addColumn(db, 'Invoices', 'subtotal', 'DECIMAL(10,2) NOT NULL DEFAULT 0.00');
      addColumn(db, 'Invoices', 'tax_rate', 'DECIMAL(5,2) NOT NULL DEFAULT 0.00');
      addColumn(db, 'Invoices', 'tax_amount', 'DECIMAL(10,2) NOT NULL DEFAULT 0.00');
      db.exec('UPDATE Invoices SET subtotal = total_amount WHERE subtotal = 0');
      createIndex(db, 'idx_invoices_branch_issue', 'CREATE INDEX idx_invoices_branch_issue ON Invoices(branch_id, issue_date)');

      if (!tableExists(db, 'InvoiceItems')) {
        db.exec(`
          CREATE TABLE InvoiceItems (
            item_id     INTEGER PRIMARY KEY AUTOINCREMENT,
            invoice_id  INTEGER NOT NULL,
            description VARCHAR(180) NOT NULL,
            quantity    DECIMAL(10,2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
            unit_price  DECIMAL(10,2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
            line_total  DECIMAL(10,2) NOT NULL DEFAULT 0 CHECK (line_total >= 0),
            tax_rate    DECIMAL(5,2) NOT NULL DEFAULT 0 CHECK (tax_rate >= 0),
            tax_amount  DECIMAL(10,2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
            created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (invoice_id) REFERENCES Invoices(invoice_id) ON DELETE CASCADE
          );
        `);
      }
      createIndex(db, 'idx_invoice_items_invoice', 'CREATE INDEX idx_invoice_items_invoice ON InvoiceItems(invoice_id)');

      if (!tableExists(db, 'InsuranceClaims')) {
        db.exec(`
          CREATE TABLE InsuranceClaims (
            claim_id      INTEGER PRIMARY KEY AUTOINCREMENT,
            claim_number  VARCHAR(30) NOT NULL UNIQUE,
            invoice_id    INTEGER NOT NULL,
            patient_id    INTEGER NOT NULL,
            insurance_id  INTEGER NOT NULL,
            amount        DECIMAL(10,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
            status        VARCHAR(20) NOT NULL DEFAULT 'Submitted'
                          CHECK (status IN ('Draft','Submitted','Approved','Rejected','Paid')),
            submitted_at  DATETIME,
            resolved_at   DATETIME,
            notes         TEXT,
            created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (invoice_id)   REFERENCES Invoices(invoice_id)         ON DELETE CASCADE,
            FOREIGN KEY (patient_id)   REFERENCES Patients(patient_id)         ON DELETE CASCADE,
            FOREIGN KEY (insurance_id) REFERENCES Insurance(insurance_id)      ON DELETE RESTRICT
          );
        `);
      }
      createIndex(db, 'idx_claims_invoice', 'CREATE INDEX idx_claims_invoice ON InsuranceClaims(invoice_id)');
      createIndex(db, 'idx_claims_status', 'CREATE INDEX idx_claims_status ON InsuranceClaims(status)');

      // ---- Backups ----------------------------------------------------------
      addColumn(db, 'Backups', 'filename', 'VARCHAR(255)');
      addColumn(db, 'Backups', 'size_bytes', 'INTEGER');
      addColumn(db, 'Backups', 'checksum_sha256', 'VARCHAR(64)');
      addColumn(db, 'Backups', 'backup_type', "VARCHAR(20) NOT NULL DEFAULT 'manual'");
      addColumn(db, 'Backups', 'integrity_status', "VARCHAR(20) NOT NULL DEFAULT 'pending'");
      addColumn(db, 'Backups', 'notes', 'TEXT');
      addColumn(db, 'Backups', 'validated_at', 'DATETIME');
      addColumn(db, 'Backups', 'restored_at', 'DATETIME');
      createIndex(db, 'idx_backups_created', 'CREATE INDEX idx_backups_created ON Backups(created_at)');

      // ---- Persistent login throttling -------------------------------------
      if (!tableExists(db, 'LoginAttempts')) {
        db.exec(`
          CREATE TABLE LoginAttempts (
            attempt_key   VARCHAR(190) PRIMARY KEY,
            count         INTEGER NOT NULL DEFAULT 0,
            first_attempt INTEGER NOT NULL,
            last_attempt  INTEGER NOT NULL
          );
        `);
      }

      // ---- Email delivery audit (never stores message bodies/tokens) -------
      if (!tableExists(db, 'EmailDeliveries')) {
        db.exec(`
          CREATE TABLE EmailDeliveries (
            delivery_id INTEGER PRIMARY KEY AUTOINCREMENT,
            recipient   VARCHAR(190) NOT NULL,
            subject     VARCHAR(190) NOT NULL,
            template    VARCHAR(60),
            provider    VARCHAR(40),
            status      VARCHAR(20) NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending','sent','not_configured','failed')),
            error_message TEXT,
            created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
          );
        `);
      }
      createIndex(db, 'idx_email_deliveries_created', 'CREATE INDEX idx_email_deliveries_created ON EmailDeliveries(created_at)');

      // ---- Activity log branch scope ---------------------------------------
      addColumn(db, 'ActivityLogs', 'branch_id', 'INTEGER');
      createIndex(db, 'idx_activity_branch', 'CREATE INDEX idx_activity_branch ON ActivityLogs(branch_id)');
    }
  }
];

function backupBeforeMigration(db, { projectRoot, dbPath }) {
  try {
    const configured = process.env.DB_BACKUP_DIR;
    const backupDir = configured
      ? path.resolve(configured)
      : path.join(projectRoot, 'database', 'backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const target = path.join(backupDir, `pre-migration-${stamp}.db`);
    if (fs.existsSync(target)) return target;
    // VACUUM INTO creates a consistent copy while the database is open.
    db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
    return target;
  } catch (error) {
    // A backup failure must not be silently ignored: migrations are important,
    // but a missing backup is a safety issue. Re-throw so the caller can stop.
    throw new Error(`Could not create pre-migration backup: ${error.message}`);
  }
}

function applyMigrations(db, { projectRoot, dbPath, existingDatabase = false } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id          VARCHAR(120) PRIMARY KEY,
      applied_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  const applied = new Set(
    db.prepare('SELECT id FROM schema_migrations').all().map(row => row.id)
  );
  const pending = migrations.filter(migration => !applied.has(migration.id));
  if (!pending.length) return { applied: [], backup: null };

  let backup = null;
  if (existingDatabase && tableExists(db, 'Users')) {
    backup = backupBeforeMigration(db, { projectRoot, dbPath });
  }

  const appliedNow = [];
  for (const migration of pending) {
    const run = db.transaction(() => {
      migration.up(db);
      db.prepare('INSERT INTO schema_migrations (id) VALUES (?)').run(migration.id);
    });
    run();
    appliedNow.push(migration.id);
  }
  return { applied: appliedNow, backup };
}

module.exports = {
  applyMigrations,
  migrations,
  // exported for tests and tooling
  _internals: { tableExists, columnExists, addColumn }
};
