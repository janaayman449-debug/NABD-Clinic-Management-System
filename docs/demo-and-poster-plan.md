# Demo, Poster and University Evidence Plan

> This document is a production plan and shot list. It is **not** evidence by itself. The video, poster, Jira export and team records must actually be created and submitted.

## 1. Demo prerequisites

- Start the app with a **copy** of the database or the approved demo database, never a reset of live data.
- Confirm all five demo accounts work.
- Use future-dated slots for booking so validation passes on the recording day.
- Prepare one completed appointment, one recent record, one old record, one insured unpaid invoice and one paid invoice.
- Keep the browser at 100% zoom and a clean profile; close unrelated tabs and notifications.
- Record at 1080p, microphone tested, cursor visible, no patient data beyond the approved seeded data.
- Do not show terminal secrets, `.env` values, session cookies or real provider keys.

## 2. Recommended demo length

Target **7–9 minutes**. Longer recordings lose reviewer attention. Use chapters/captions.

## 3. End-to-end script

| Time | Role | Action | What to say / prove |
|---|---|---|---|
| 0:00–0:30 | Guest | Open landing page and sign-in | Product name, five-role clinic system, clean responsive UI |
| 0:30–1:00 | Guest | Switch to Arabic, show RTL, switch back | Localisation and RTL support without losing the page |
| 1:00–1:30 | Patient | Register a new account and sign in | Public registration, linked user/patient record, validation |
| 1:30–2:10 | Patient | Book an appointment, then cancel another | Ownership, slot rules, notification |
| 2:10–2:40 | Receptionist | Find/register patient, book a future appointment | Front-desk workflow, duplicate detection |
| 2:40–3:10 | Doctor | Open today’s schedule and complete the visit | Completion enables billing |
| 3:10–4:00 | Doctor | Create record, add prescription, upload PDF | Clinical record, attachment, prescription |
| 4:00–4:40 | Doctor/Admin | Edit a recent record, then show old-record approval | 24-hour rule, previous vs proposed values |
| 4:40–5:00 | Admin | Approve the pending record change | Approval workflow and audit history |
| 5:00–6:00 | Billing | Generate invoice with two line items, tax, discount, insurance | Live totals, claim creation |
| 6:00–6:40 | Billing | Record partial then final payment; print/download receipt | Payment strategy, status changes, CSV |
| 6:40–7:10 | Billing/Admin | Show claims ledger, revenue report, CSV export | Reporting and insurance ledger |
| 7:10–7:40 | Admin | Show activity log, branches and backup validation | Audit, multi-branch, backup safety |
| 7:40–8:10 | Admin/Patient | Show patient own-data boundary; try another patient URL | Ownership boundary and 403/redirect |
| 8:10–8:40 | All | Close with architecture, tests and limitations | MVC, Singleton/Strategy/Observer, 42/42 tests, honest external blockers |

## 4. Shot list

1. Landing/login, desktop.
2. Arabic RTL toggle and back.
3. Registration success.
4. Patient booking and cancellation confirmation.
5. Receptionist patient search and booking.
6. Doctor schedule and completion.
7. Record creation, prescription and PDF attachment.
8. Old-record approval queue with previous/proposed values.
9. Admin approval confirmation.
10. Invoice line items and live totals.
11. Insurance claim panel and claim status.
12. Partial payment, final payment and receipt.
13. Receipt CSV and revenue report with filters.
14. Activity log, branches and backup integrity.
15. Mobile view of a dashboard/table at a narrow width.
16. Closing architecture/test slide.

## 5. Poster outline

Suggested A1/A2 sections:

| Section | Content |
|---|---|
| Title | NABD Clinic Management System — role-based, auditable, responsive |
| Problem | Fragmented appointments, records, prescriptions and billing; role confusion; lost history |
| Objectives | Five-role workflow, data integrity, secure access, transparent billing, backup/recovery |
| Architecture | EJS → Express MVC → services → SQLite; Singleton, Strategy, Observer |
| Modules | Auth/roles, patients, appointments, records, billing/claims, reports, branches, backups |
| Security | bcrypt, CSRF, role/ownership checks, throttling, hashed reset tokens, upload validation |
| Data model | Core entities plus invoice items, claims, branches, migrations |
| Verification | 42/42 tests, 75 JS + 68 EJS checks, restore drill, preserved live migration |
| Screenshots | Dashboard, record approval, invoice/claim, reports, Arabic RTL |
| Limitations | Email/payment/TLS/hardware unconfigured; Arabic bodies partial; no load test |
| Team and links | Names, roles, repository, demo video QR code, university details |

Design notes: use the app's teal/cream palette, one large architecture diagram, three or four screenshots, and a small honest "verified vs external" panel.

## 6. Jira evidence structure

Create or export:

- Epics: Authentication, Patients, Appointments, Medical Records, Billing, Reports/Branches, Backups/Security, Documentation/Testing.
- Stories with acceptance criteria matching `docs/traceability-matrix.md`.
- Sprint boards and burndown for the implementation timeline.
- Assignments showing team contribution.
- Defect tickets for the issues found during verification (receipt items, revenue column, restore metadata, mobile overflow).
- Links from stories to commits/PRs if the repository is published later.

Export PDF/CSV plus screenshots of boards and reports. Do not fabricate history; if Jira was not used earlier, record an honest retrospective board and explain the tooling transition.

## 7. University evidence checklist

| Evidence | Owner | Status |
|---|---|---|
| Final report PDF | Team | Draft complete in repository; export required |
| Test results PDF | QA lead | Ready from `docs/test-results.md`; export required |
| Demo video | Presenter | Not recorded |
| Poster | Design lead | Outline ready; print required |
| Jira export/screenshots | Project lead | Missing |
| Team contribution matrix | Team | Missing |
| Installation proof on a clean machine | QA lead | Not captured |
| Backup/restore demonstration | Admin/QA | Drill executed; video capture pending |
| External limitations statement | Team | Included in final report |
| University submission forms | Project lead | External |

## 8. Suggested live demo fallback

If the network/hosting is unavailable, run locally:

```bash
npm start
```

If a demo database is needed, copy `database/clinic.db` to a separate path and start with `DB_PATH=<copy>`; never reset the live file. If the projector fails, use the recorded video and the test evidence PDF.
