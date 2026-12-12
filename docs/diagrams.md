# Architecture and Diagrams

This document describes the implemented architecture, the required design patterns, the database relationships, and the main workflows. All diagrams are Mermaid diagrams rendered by GitHub, GitLab and most Markdown viewers.

## 1. System context

```mermaid
flowchart LR
    Patient[Patient browser] -->|HTTPS/HTTP| Web[Express web application]
    Staff[Clinic staff browser] -->|HTTPS/HTTP| Web
    Web --> MVC[Routes + controllers + EJS views]
    MVC --> Models[Models and domain services]
    Models --> DB[(SQLite / better-sqlite3)]
    Models --> Observer[Observer event bus]
    Observer --> Gateway[Mock SMS/Email gateway]
    Gateway --> Log[Console log + Notifications table]
    Web --> Files[Private upload storage]
```

The application is a single Node.js process. The browser receives server-rendered EJS pages with progressive JavaScript enhancements for slot lookup, typeahead search, confirmation dialogs, loading states and printing.

## 2. Layered MVC architecture

```mermaid
flowchart TB
    subgraph Presentation
        EJS[EJS templates + Bootstrap 5]
        JS[public/js/app.js]
    end

    subgraph HTTP
        Routes[Route modules]
        Auth[Login / role / doctor / patient guards]
        CSRF[CSRF protection]
        Throttle[Login throttle]
        Errors[Central error handler]
    end

    subgraph Application
        Controllers[Controllers]
        AppointmentSvc[appointmentService]
        BillingSvc[billingService]
        NotificationSvc[notificationService]
        EventBus[eventBus]
        Strategies[paymentStrategies]
    end

    subgraph Persistence
        Models[Models]
        Singleton[db.js Singleton]
        SQLite[(SQLite database)]
    end

    EJS --> Routes
    JS --> Routes
    Routes --> Auth
    Auth --> CSRF
    CSRF --> Throttle
    Throttle --> Controllers
    Controllers --> AppointmentSvc
    Controllers --> BillingSvc
    Controllers --> Models
    AppointmentSvc --> EventBus
    EventBus --> NotificationSvc
    BillingSvc --> Strategies
    AppointmentSvc --> Models
    BillingSvc --> Models
    NotificationSvc --> Models
    Models --> Singleton
    Singleton --> SQLite
    Errors --> EJS
```

## 3. Role and module map

```mermaid
flowchart LR
    Admin((Administrator))
    Reception((Receptionist))
    Doctor((Doctor))
    Billing((Billing))
    Patient((Patient))

    Admin --> AdminModule[Users, audit, approvals, archive restore]
    Admin --> AllStaff[Operational modules]
    Admin --> Reports[Branches, reports, backups]
    Reception --> PatientModule[Registration, search, insurance]
    Reception --> AppointmentModule[Booking, reschedule, cancel, reminders]
    Reception --> ReadRecords[Read-only records]
    Doctor --> DoctorModule[Schedule, own appointments, completion]
    Doctor --> RecordModule[Records, prescriptions, attachments]
    Billing --> BillingModule[Invoices, line items, tax, payments, receipts]
    Billing --> Claims[Insurance claim ledger]
    Billing --> Revenue[Revenue report]
    Patient --> Portal[Own appointments, records, invoices, notifications]
    Patient --> SelfService[Public registration and password reset]
```

## 4. Entity relationship diagram

```mermaid
erDiagram
    Users ||--o| Patients : "links account"
    Users ||--o| Doctors : "links account"
    Patients ||--o{ Insurance : "has policies"
    Doctors ||--o{ DoctorSchedules : "works"
    Patients ||--o{ Appointments : "books"
    Doctors ||--o{ Appointments : "receives"
    Users ||--o{ Appointments : "creates"
    Patients ||--o{ MedicalRecords : "owns"
    Doctors ||--o{ MedicalRecords : "authors"
    Appointments ||--o| MedicalRecords : "may produce"
    MedicalRecords ||--o{ Prescriptions : "contains"
    MedicalRecords ||--o{ RecordChangeRequests : "reviewed through"
    Users ||--o{ RecordChangeRequests : "requests/reviews"
    Appointments ||--o{ Notifications : "triggers"
    Patients ||--o{ Notifications : "receives"
    Appointments ||--|| Invoices : "invoiced by"
    Patients ||--o{ Invoices : "owes"
    Insurance ||--o{ Invoices : "covers"
    Invoices ||--o{ Payments : "paid by"
    Users ||--o{ Payments : "processes"
    Users ||--o{ ActivityLogs : "writes"

    Users {
        int user_id PK
        string full_name
        string email UK
        string password_hash
        string role
        int is_active
        datetime last_login
    }

    Patients {
        int patient_id PK
        int user_id FK
        string full_name
        date date_of_birth
        string gender
        string contact_number
        string email
        int is_active
    }

    Doctors {
        int doctor_id PK
        int user_id FK
        string full_name
        string specialization
        decimal consultation_fee
        int is_available
        int is_active
    }

    DoctorSchedules {
        int schedule_id PK
        int doctor_id FK
        string day_of_week
        time start_time
        time end_time
        int is_available
    }

    Appointments {
        int appointment_id PK
        int patient_id FK
        int doctor_id FK
        date appointment_date
        time appointment_time
        string status
        string reason
    }

    MedicalRecords {
        int record_id PK
        int patient_id FK
        int doctor_id FK
        int appointment_id FK
        text diagnosis
        text treatment_notes
        string attachment_path
        int is_archived
    }

    RecordChangeRequests {
        int request_id PK
        int record_id FK
        int requested_by FK
        text proposed_diagnosis
        text proposed_treatment_notes
        string status
        int reviewed_by FK
    }

    Prescriptions {
        int prescription_id PK
        int record_id FK
        string medication
        string dosage
        string duration
        text instructions
    }

    Notifications {
        int notification_id PK
        int appointment_id FK
        string recipient_type
        int recipient_id
        string channel
        string status
        int retry_count
        int follow_up_required
    }

    Invoices {
        int invoice_id PK
        string invoice_number UK
        int appointment_id FK_UK
        int patient_id FK
        decimal total_amount
        decimal discount_amount
        decimal insurance_amount
        decimal payable_amount
        string status
    }

    Payments {
        int payment_id PK
        int invoice_id FK
        string method
        decimal amount
        string transaction_id
        string status
    }

    ActivityLogs {
        int log_id PK
        int user_id FK
        string action
        string entity_type
        int entity_id
        text description
    }
```

`FK_UK` marks the foreign key that is also unique (`Invoices.appointment_id`), enforcing one invoice per appointment.

## 5. Appointment booking and Observer notification

```mermaid
sequenceDiagram
    actor R as Receptionist
    participant B as Browser
    participant A as AppointmentController
    participant S as AppointmentService
    participant DB as SQLite
    participant E as EventBus
    participant N as NotificationService
    participant G as MockGateway

    R->>B: Choose patient/doctor/date/slot
    B->>A: POST /appointments + CSRF
    A->>S: bookAppointment(data)
    S->>DB: Validate schedule/slots/active conflicts
    S->>DB: INSERT Scheduled appointment
    S->>E: emit appointment:booked
    E->>N: observer callback
    N->>DB: INSERT notification (pending)
    N->>G: send SMS via mock / email via configured provider
    G-->>N: success or error
    N->>DB: UPDATE retry/status/follow-up
    S-->>A: appointment row
    A-->>B: 302 appointment detail + flash
```

## 6. Rescheduling, cancellation and completion

```mermaid
sequenceDiagram
    actor U as Staff or Doctor
    participant C as Controller
    participant S as AppointmentService
    participant DB as SQLite
    participant N as NotificationService

    alt Reschedule
        U->>C: POST reschedule
        C->>S: validate new slot
        S->>DB: UPDATE date/time/status=Rescheduled
        S->>N: emit rescheduled
    else Cancel
        U->>C: POST cancel + reason
        C->>S: cancel
        S->>DB: UPDATE status=Cancelled
        Note over DB: Row retained; active-slot indexes release it
        S->>N: emit cancelled
    else Complete
        U->>C: POST complete
        C->>S: complete
        S->>DB: UPDATE status=Completed
        S->>N: emit completed
    end
    C-->>U: Redirect + flash
```

## 7. Billing and Strategy payments

```mermaid
sequenceDiagram
    actor B as Billing Staff
    participant C as BillingController
    participant S as BillingService
    participant P as PaymentStrategy
    participant DB as SQLite

    B->>C: POST invoice for completed appointment
    C->>S: generateInvoice()
    S->>DB: Check status=Completed and no existing invoice
    S->>S: Normalise line items, tax, discount, insurance
    S->>DB: INSERT invoice + invoice items
    S->>DB: INSERT or update insurance claim when insured
    C-->>B: Invoice detail with claim panel

    B->>C: POST payment method/amount
    C->>S: processPayment()
    S->>P: getPaymentStrategy(method)
    P->>P: validate amount, balance, method rules
    P-->>S: transaction result
    S->>DB: BEGIN transaction
    S->>DB: INSERT payment
    S->>DB: SUM completed payments
    S->>DB: UPDATE invoice status
    S->>DB: COMMIT
    C-->>B: 302 printable receipt or CSV
```

## 8. Old medical-record approval

```mermaid
sequenceDiagram
    actor D as Doctor
    actor A as Administrator
    participant C as RecordController
    participant R as RecordModel
    participant Q as RecordChangeRequest
    participant DB as SQLite

    D->>C: POST edit of record older than 24h
    C->>R: isOlderThan(record, 24h)
    R-->>C: true
    C->>Q: pendingForRecord()
    alt No pending request
        C->>Q: INSERT Pending request with proposed values
        C-->>D: Redirect with approval notice
    else Pending request exists
        C-->>D: Reject duplicate submission
    end
    Note over DB: Original record remains unchanged

    A->>C: Open /records/pending
    C-->>A: Proposed diagnosis/notes and request history
    A->>C: POST approve or reject
    alt Approve
        C->>DB: UPDATE request Approved
        C->>DB: UPDATE record with proposed values
    else Reject
        C->>DB: UPDATE request Rejected
        Note over DB: Original record remains unchanged
    end
```

## 9. Appointment state model

```mermaid
stateDiagram-v2
    [*] --> Scheduled: book
    Scheduled --> Rescheduled: reschedule
    Rescheduled --> Rescheduled: reschedule again
    Scheduled --> Cancelled: cancel
    Rescheduled --> Cancelled: cancel
    Scheduled --> Completed: doctor completes
    Rescheduled --> Completed: doctor completes
    Cancelled --> [*]
    Completed --> [*]
```

`Cancelled` appointments do not participate in the active-slot unique indexes. `Completed` appointments remain in the indexes to preserve historical slot uniqueness.

## 10. Invoice state model

```mermaid
stateDiagram-v2
    [*] --> Pending: generate for Completed appointment
    Pending --> Partially Paid: partial payment
    Pending --> Paid: full payment or zero payable
    Partially Paid --> Partially Paid: another partial payment
    Partially Paid --> Paid: final payment
    Paid --> [*]
```

Invoice status is derived from completed payments. Adjustment rules prevent lowering the payable amount below payments already received.

## 11. Notification delivery model

```mermaid
stateDiagram-v2
    [*] --> pending: appointment event
    pending --> retrying: attempt 1
    retrying --> sent: mock gateway success
    retrying --> retrying: failure before max
    retrying --> failed: failure at max
    failed --> retrying: manual retry below max
    failed --> failed: resolve follow-up
    sent --> [*]
```

`follow_up_required` is a separate flag. When retries are exhausted the notification stays `failed` and is flagged for staff review; resolving the follow-up clears the flag without pretending the message was delivered.

## 12. Design pattern notes

### 12.1 Singleton

`config/db.js` lazily creates one `better-sqlite3` connection and caches it in module scope. The module also exposes `closeDatabase()` and `reopenDatabase()` for controlled testing. WAL mode, foreign keys, busy timeout and normal synchronous mode are configured once.

### 12.2 Strategy

`services/paymentStrategies.js` defines a base `PaymentStrategy` and three concrete classes. `getPaymentStrategy(method)` is the factory. Billing code calls `validate()` and `process()` without branching on payment type.

### 12.3 Observer

`services/eventBus.js` exposes an event emitter. Appointment domain code emits events; `notificationService.initialize()` subscribes once during startup. Notification code can be replaced with a real provider adapter without changing appointment logic.

### 12.4 Middleware chain

Authentication and authorization are layered:

```text
sessionContext → login check → role check → doctor/patient profile check → controller
```

CSRF protection runs before route handlers. The central error handler converts upload errors into flashes and renders safe error pages for all other failures.

## 13. Phase 3 data model additions

```mermaid
erDiagram
    Branches ||--o{ Users : "scopes staff"
    Branches ||--o{ Patients : "registers at"
    Branches ||--o{ Appointments : "hosts"
    Branches ||--o{ MedicalRecords : "stores"
    Invoices ||--o{ InvoiceItems : "contains"
    Invoices ||--o| InsuranceClaims : "may create"
    Insurance ||--o{ InsuranceClaims : "covers"
    Users ||--o{ Backups : "creates"
    Users ||--o{ EmailDeliveries : "triggers"

    Branches {
        int branch_id PK
        string name
        string code
        string address
        string phone
        int is_active
    }

    InvoiceItems {
        int item_id PK
        int invoice_id FK
        string description
        decimal quantity
        decimal unit_price
        decimal tax_rate
    }

    InsuranceClaims {
        int claim_id PK
        int invoice_id FK
        int insurance_id FK
        decimal claim_amount
        string status
        datetime submitted_at
    }

    Backups {
        int backup_id PK
        string file_path
        string filename
        int size_bytes
        string checksum_sha256
        string backup_type
        string integrity_status
    }

    LoginAttempts {
        string attempt_key PK
        int count
        int first_attempt
        int last_attempt
    }

    EmailDeliveries {
        int delivery_id PK
        string recipient
        string subject
        string template
        string provider
        string status
    }
```

### 13.1 Migration flow

```mermaid
flowchart LR
    Start[App starts] --> Open[Open SQLite in WAL mode]
    Open --> Base[Apply idempotent schema.sql]
    Base --> Check{Pending migrations?}
    Check -- No --> Ready[Serve requests]
    Check -- Yes --> Backup[VACUUM INTO pre-migration backup]
    Backup --> Tx[Run additive migration in a transaction]
    Tx --> Track[Record in schema_migrations]
    Track --> Ready
```

### 13.2 Reminder scheduler

```mermaid
sequenceDiagram
    participant T as Timer (15 min)
    participant N as NotificationService
    participant DB as SQLite
    T->>N: runReminderSweep(24h horizon)
    N->>DB: Find upcoming active appointments
    N->>DB: Check unique event_key
    alt new reminder
        N->>DB: INSERT notification with dedupe key
    else already queued
        N-->>T: skip duplicate
    end
```

### 13.3 Email delivery states

```mermaid
stateDiagram-v2
    [*] --> not_configured: no provider credentials
    [*] --> sent: provider accepts request
    [*] --> failed: provider error or missing recipient
    not_configured --> [*]: UI states no email was sent
    failed --> [*]: audited error, no false success
    sent --> [*]
```

Password-reset tokens are never logged in production and are stored only as SHA-256 hashes. The email adapter records every attempt in `EmailDeliveries` without storing message bodies or tokens.

### 13.4 Internationalisation and RTL

`middleware/i18n.js` resolves language from the session, user preference or `Accept-Language`, then exposes `t()` and `dir` to every view. Arabic loads Bootstrap RTL and `public/css/app.css` mirrors sidebar, margins, alignment and form controls. The language route stores the choice in the session and, when signed in, on the user record.
