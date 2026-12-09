-- =============================================================================
-- NABD Clinic Management System — Database Schema (Phase 2)
-- SQLite / better-sqlite3
--
-- The core table and column names follow the Phase 1 ERD (Appendix B of the
-- SRS). Columns marked "(Phase 2 extension)" were added to support the Phase 2
-- workflows that the original tables did not model (for example the mock
-- notification gateway and the pending medical-record change workflow).
-- =============================================================================

PRAGMA foreign_keys = ON;

-- -----------------------------------------------------------------------------
-- Users — authentication and account management (FR-01, FR-14)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Users (
    user_id         INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name       VARCHAR(100) NOT NULL,
    email           VARCHAR(150) NOT NULL COLLATE NOCASE UNIQUE,
    phone           VARCHAR(30),
    password_hash   VARCHAR(255) NOT NULL,
    role            VARCHAR(20)  NOT NULL DEFAULT 'patient'
                    CHECK (role IN ('patient','doctor','receptionist','billing','admin')),
    is_active       INTEGER      NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
    last_login      DATETIME,
    reset_token     VARCHAR(128),          -- Phase 2 extension (password reset)
    reset_expires   DATETIME,              -- Phase 2 extension
    created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_users_email  ON Users(email);
CREATE INDEX IF NOT EXISTS idx_users_role   ON Users(role);
CREATE INDEX IF NOT EXISTS idx_users_active ON Users(is_active);
CREATE INDEX IF NOT EXISTS idx_users_name   ON Users(full_name COLLATE NOCASE);

-- -----------------------------------------------------------------------------
-- Patients — registration and search (FR-02, FR-07, FR-16)
-- Age is intentionally NOT stored; it is derived from date_of_birth.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Patients (
    patient_id                INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id                   INTEGER UNIQUE,
    full_name                 VARCHAR(100) NOT NULL COLLATE NOCASE,
    date_of_birth             DATE         NOT NULL,
    gender                    VARCHAR(10)  NOT NULL
                              CHECK (gender IN ('Male','Female','Other')),
    contact_number            VARCHAR(30)  NOT NULL,
    email                     VARCHAR(150) COLLATE NOCASE,
    address                   TEXT,
    emergency_contact_name    VARCHAR(100),
    emergency_contact_phone   VARCHAR(30),
    date_registered           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    is_active                 INTEGER      NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
    created_at                DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at                DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES Users(user_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_patients_name    ON Patients(full_name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_patients_contact ON Patients(contact_number);
CREATE INDEX IF NOT EXISTS idx_patients_dob     ON Patients(date_of_birth);
CREATE INDEX IF NOT EXISTS idx_patients_email   ON Patients(email);
CREATE INDEX IF NOT EXISTS idx_patients_active  ON Patients(is_active);

-- -----------------------------------------------------------------------------
-- Insurance — insurance details (FR-02.1, FR-11.4, NFR-14)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Insurance (
    insurance_id        INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id          INTEGER      NOT NULL,
    provider_name       VARCHAR(120) NOT NULL,
    policy_number       VARCHAR(80)  NOT NULL,
    member_id           VARCHAR(80),       -- Phase 2 extension
    coverage_type       VARCHAR(50),       -- Phase 2 extension
    coverage_percentage DECIMAL(5,2) NOT NULL DEFAULT 0
                        CHECK (coverage_percentage >= 0 AND coverage_percentage <= 100),
    expiry_date         DATE,
    is_active           INTEGER      NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
    created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (patient_id) REFERENCES Patients(patient_id) ON DELETE CASCADE,
    UNIQUE (provider_name, policy_number)
);

CREATE INDEX IF NOT EXISTS idx_insurance_patient  ON Insurance(patient_id);
CREATE INDEX IF NOT EXISTS idx_insurance_provider ON Insurance(provider_name);
CREATE INDEX IF NOT EXISTS idx_insurance_policy   ON Insurance(policy_number);
CREATE INDEX IF NOT EXISTS idx_insurance_active   ON Insurance(is_active);

-- -----------------------------------------------------------------------------
-- Doctors — doctor information and availability (FR-06, FR-18)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Doctors (
    doctor_id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id           INTEGER UNIQUE,
    full_name         VARCHAR(100) NOT NULL COLLATE NOCASE,
    specialization    VARCHAR(100) NOT NULL,
    qualification     VARCHAR(120),
    phone             VARCHAR(30),
    email             VARCHAR(150) COLLATE NOCASE,
    consultation_fee  DECIMAL(10,2) NOT NULL DEFAULT 0.00
                      CHECK (consultation_fee >= 0),
    is_available      INTEGER NOT NULL DEFAULT 1 CHECK (is_available IN (0,1)),
    is_active         INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
    created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES Users(user_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_doctors_name           ON Doctors(full_name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_doctors_specialization ON Doctors(specialization);
CREATE INDEX IF NOT EXISTS idx_doctors_active         ON Doctors(is_active);

-- -----------------------------------------------------------------------------
-- DoctorSchedules — working days and hours (FR-06.2, FR-18.1)
-- One row per doctor/day. is_available=0 means the doctor does not work that day.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS DoctorSchedules (
    schedule_id  INTEGER PRIMARY KEY AUTOINCREMENT,
    doctor_id    INTEGER NOT NULL,
    day_of_week  VARCHAR(10) NOT NULL
                 CHECK (day_of_week IN ('Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday')),
    start_time   TIME NOT NULL,
    end_time     TIME NOT NULL,
    is_available INTEGER NOT NULL DEFAULT 1 CHECK (is_available IN (0,1)),
    created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (doctor_id) REFERENCES Doctors(doctor_id) ON DELETE CASCADE,
    UNIQUE (doctor_id, day_of_week),
    CHECK (end_time > start_time)
);

CREATE INDEX IF NOT EXISTS idx_schedules_doctor ON DoctorSchedules(doctor_id);
CREATE INDEX IF NOT EXISTS idx_schedules_day    ON DoctorSchedules(day_of_week);

-- -----------------------------------------------------------------------------
-- Appointments — booking, rescheduling, cancellation and completion
-- (FR-03, FR-04, FR-05, FR-06, FR-17)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Appointments (
    appointment_id   INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id       INTEGER NOT NULL,
    doctor_id        INTEGER NOT NULL,
    appointment_date DATE NOT NULL,
    appointment_time TIME NOT NULL,
    status           VARCHAR(20) NOT NULL DEFAULT 'Scheduled'
                     CHECK (status IN ('Scheduled','Rescheduled','Cancelled','Completed')),
    reason           TEXT,
    created_by       INTEGER,
    created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (patient_id) REFERENCES Patients(patient_id) ON DELETE RESTRICT,
    FOREIGN KEY (doctor_id)  REFERENCES Doctors(doctor_id)  ON DELETE RESTRICT,
    FOREIGN KEY (created_by) REFERENCES Users(user_id)      ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_appointments_patient      ON Appointments(patient_id);
CREATE INDEX IF NOT EXISTS idx_appointments_doctor        ON Appointments(doctor_id);
CREATE INDEX IF NOT EXISTS idx_appointments_date          ON Appointments(appointment_date);
CREATE INDEX IF NOT EXISTS idx_appointments_status        ON Appointments(status);
CREATE INDEX IF NOT EXISTS idx_appointments_patient_date  ON Appointments(patient_id, appointment_date);
CREATE INDEX IF NOT EXISTS idx_appointments_doctor_date   ON Appointments(doctor_id, appointment_date);

-- Database-level double-booking guard (BR-2 / FR-03.3).
-- Cancelled appointments deliberately do not occupy the slot (FR-05.2).
CREATE UNIQUE INDEX IF NOT EXISTS uq_appointments_active_doctor_slot
    ON Appointments(doctor_id, appointment_date, appointment_time)
    WHERE status IN ('Scheduled','Rescheduled','Completed');

-- A patient cannot be in two places at the same time either.
CREATE UNIQUE INDEX IF NOT EXISTS uq_appointments_active_patient_slot
    ON Appointments(patient_id, appointment_date, appointment_time)
    WHERE status IN ('Scheduled','Rescheduled','Completed');

-- -----------------------------------------------------------------------------
-- MedicalRecords — diagnoses, treatment notes and attachments (FR-08, FR-09)
-- Records are archived, never deleted (FR-09.1).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS MedicalRecords (
    record_id       INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id      INTEGER NOT NULL,
    doctor_id       INTEGER,
    appointment_id  INTEGER,
    diagnosis       TEXT NOT NULL,
    treatment_notes TEXT,
    attachment_path VARCHAR(255),
    is_archived     INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (patient_id)     REFERENCES Patients(patient_id)     ON DELETE CASCADE,
    FOREIGN KEY (doctor_id)      REFERENCES Doctors(doctor_id)      ON DELETE SET NULL,
    FOREIGN KEY (appointment_id) REFERENCES Appointments(appointment_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_records_patient  ON MedicalRecords(patient_id);
CREATE INDEX IF NOT EXISTS idx_records_doctor   ON MedicalRecords(doctor_id);
CREATE INDEX IF NOT EXISTS idx_records_archived ON MedicalRecords(is_archived);
CREATE INDEX IF NOT EXISTS idx_records_created  ON MedicalRecords(created_at);

-- -----------------------------------------------------------------------------
-- RecordChangeRequests — pending approval for edits to existing history
-- (FR-09.3, NFR-15, BR-1). The Administrator is the approving manager (TBD-3).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS RecordChangeRequests (
    request_id       INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id        INTEGER NOT NULL,
    requested_by     INTEGER NOT NULL,
    proposed_diagnosis       TEXT NOT NULL,
    proposed_treatment_notes TEXT,
    status           VARCHAR(20) NOT NULL DEFAULT 'Pending'
                     CHECK (status IN ('Pending','Approved','Rejected')),
    reviewed_by      INTEGER,
    review_notes     TEXT,
    created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_at      DATETIME,
    FOREIGN KEY (record_id)    REFERENCES MedicalRecords(record_id) ON DELETE CASCADE,
    FOREIGN KEY (requested_by) REFERENCES Users(user_id) ON DELETE RESTRICT,
    FOREIGN KEY (reviewed_by)  REFERENCES Users(user_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_change_requests_status ON RecordChangeRequests(status);
CREATE INDEX IF NOT EXISTS idx_change_requests_record ON RecordChangeRequests(record_id);
CREATE INDEX IF NOT EXISTS idx_change_requests_user   ON RecordChangeRequests(requested_by);

-- -----------------------------------------------------------------------------
-- Prescriptions — medication, dosage and duration (FR-08.2, FR-16.2)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Prescriptions (
    prescription_id INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id       INTEGER NOT NULL,
    medication      VARCHAR(120) NOT NULL,
    dosage          VARCHAR(80)  NOT NULL,
    duration        VARCHAR(80)  NOT NULL,
    instructions    TEXT,
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (record_id) REFERENCES MedicalRecords(record_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_prescriptions_record ON Prescriptions(record_id);

-- -----------------------------------------------------------------------------
-- Notifications — Observer pattern + mock SMS/Email gateway
-- (FR-10, FR-20, NFR-06)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Notifications (
    notification_id    INTEGER PRIMARY KEY AUTOINCREMENT,
    appointment_id     INTEGER,
    user_id            INTEGER,
    recipient_type     VARCHAR(20) NOT NULL
                       CHECK (recipient_type IN ('patient','doctor','staff')),
    recipient_id       INTEGER NOT NULL,
    channel            VARCHAR(10) NOT NULL DEFAULT 'email'
                       CHECK (channel IN ('sms','email')),
    recipient_address  VARCHAR(190),
    message            TEXT NOT NULL,
    status             VARCHAR(20) NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending','sent','failed','retrying')),
    retry_count        INTEGER NOT NULL DEFAULT 0,
    max_retries        INTEGER NOT NULL DEFAULT 3,
    next_retry         DATETIME,
    sent_at            DATETIME,
    follow_up_required INTEGER NOT NULL DEFAULT 0 CHECK (follow_up_required IN (0,1)),
    error_message      TEXT,
    created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (appointment_id) REFERENCES Appointments(appointment_id) ON DELETE SET NULL,
    FOREIGN KEY (user_id)        REFERENCES Users(user_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_notifications_appointment ON Notifications(appointment_id);
CREATE INDEX IF NOT EXISTS idx_notifications_recipient   ON Notifications(recipient_type, recipient_id);
CREATE INDEX IF NOT EXISTS idx_notifications_status      ON Notifications(status);
CREATE INDEX IF NOT EXISTS idx_notifications_followup    ON Notifications(follow_up_required);
CREATE INDEX IF NOT EXISTS idx_notifications_created     ON Notifications(created_at);

-- -----------------------------------------------------------------------------
-- Invoices — one invoice per completed appointment (FR-11, BR-4)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Invoices (
    invoice_id       INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_number   VARCHAR(30) NOT NULL UNIQUE,   -- Phase 2 extension (human-readable)
    appointment_id   INTEGER NOT NULL UNIQUE,
    patient_id       INTEGER NOT NULL,
    doctor_id        INTEGER,
    insurance_id     INTEGER,
    total_amount     DECIMAL(10,2) NOT NULL DEFAULT 0.00 CHECK (total_amount >= 0),
    discount_amount  DECIMAL(10,2) NOT NULL DEFAULT 0.00 CHECK (discount_amount >= 0),
    insurance_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00 CHECK (insurance_amount >= 0),
    payable_amount   DECIMAL(10,2) NOT NULL DEFAULT 0.00 CHECK (payable_amount >= 0),
    status           VARCHAR(20) NOT NULL DEFAULT 'Pending'
                     CHECK (status IN ('Pending','Partially Paid','Paid')),
    notes            TEXT,
    issue_date       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (appointment_id) REFERENCES Appointments(appointment_id) ON DELETE RESTRICT,
    FOREIGN KEY (patient_id)     REFERENCES Patients(patient_id)         ON DELETE RESTRICT,
    FOREIGN KEY (doctor_id)      REFERENCES Doctors(doctor_id)           ON DELETE SET NULL,
    FOREIGN KEY (insurance_id)   REFERENCES Insurance(insurance_id)      ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_invoices_patient     ON Invoices(patient_id);
CREATE INDEX IF NOT EXISTS idx_invoices_status      ON Invoices(status);
CREATE INDEX IF NOT EXISTS idx_invoices_appointment ON Invoices(appointment_id);
CREATE INDEX IF NOT EXISTS idx_invoices_issue_date  ON Invoices(issue_date);

-- -----------------------------------------------------------------------------
-- Payments — Cash / Card / Insurance via Strategy pattern (FR-12, FR-19)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Payments (
    payment_id     INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_id     INTEGER NOT NULL,
    method         VARCHAR(20) NOT NULL
                   CHECK (method IN ('Cash','Card','Insurance')),
    amount         DECIMAL(10,2) NOT NULL CHECK (amount > 0),
    payment_date   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    transaction_id VARCHAR(100) NOT NULL,
    status         VARCHAR(20) NOT NULL DEFAULT 'Completed'
                   CHECK (status IN ('Completed','Failed','Refunded')),
    processed_by   INTEGER,                       -- Phase 2 extension
    notes          TEXT,
    created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (invoice_id)   REFERENCES Invoices(invoice_id) ON DELETE CASCADE,
    FOREIGN KEY (processed_by) REFERENCES Users(user_id)      ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_payments_invoice ON Payments(invoice_id);
CREATE INDEX IF NOT EXISTS idx_payments_method  ON Payments(method);
CREATE INDEX IF NOT EXISTS idx_payments_date    ON Payments(payment_date);
CREATE INDEX IF NOT EXISTS idx_payments_status  ON Payments(status);

-- -----------------------------------------------------------------------------
-- ActivityLogs — audit trail used by recent-activity widgets (Phase 2 extension)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ActivityLogs (
    log_id      INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER,
    action      VARCHAR(80) NOT NULL,
    entity_type VARCHAR(40),
    entity_id   INTEGER,
    description TEXT,
    ip_address  VARCHAR(64),
    created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES Users(user_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_activity_created ON ActivityLogs(created_at);
CREATE INDEX IF NOT EXISTS idx_activity_user    ON ActivityLogs(user_id);

-- -----------------------------------------------------------------------------
-- Backups — reserved for the optional FR-15 administrator module.
-- The five required Phase 2 modules do not depend on this table.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS Backups (
    backup_id    INTEGER PRIMARY KEY AUTOINCREMENT,
    created_by   INTEGER,
    file_path    VARCHAR(255),
    is_encrypted INTEGER NOT NULL DEFAULT 1 CHECK (is_encrypted IN (0,1)),
    status       VARCHAR(20) NOT NULL DEFAULT 'Completed',
    created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (created_by) REFERENCES Users(user_id) ON DELETE SET NULL
);
