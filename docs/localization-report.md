# Localization and RTL/LTR Verification Report

Date: 2026-12-12  
Scope: NABD Clinic web application (English/Arabic, LTR/RTL)  
Status: Complete for the audited application surface; no commit or deployment was made.

## 1. Outcome

The application now uses one localization system for server-rendered EJS pages, backend flash/validation messages, client-side interactions, charts, forms, tables, modals, notifications, and error pages.

- English remains the default language.
- Arabic switches the document to `lang="ar-EG" dir="rtl"`.
- English uses `lang="en" dir="ltr"`.
- The choice persists in the `nabd.lang` cookie and in the session.
- A language switch is applied by the server on the next rendered page; no manual browser refresh is required after clicking the switch.
- Dates, numbers, and currency are locale-aware presentation only. Stored values and business rules are unchanged.
- User data, credentials, URLs, email addresses, phone numbers, IDs, and free-text clinical content are never machine-translated. They are isolated with `bdi`, `dir="auto"`, or LTR input direction where needed.

No untranslated UI copy was detected by the automated page crawl. All 1,608 catalog phrases have English and Arabic entries.

## 2. Verification Results

| Check | Command | Result |
| --- | --- | --- |
| Integration and crawl suite | `node tests/run-tests.js` | **51/51 passed** |
| Localization static audit | `node tests/check-locales.js` | **PASS — 14,928 assertions** |
| JavaScript/EJS compile check | `node tests/compile-check.js` | **PASS — 91 JS files, 68 EJS templates** |
| Isolated restore drill | `node tests/restore-test.js` | **PASS — 8 patients preserved** |
| Phrase build (offline) | `$env:I18N_OFFLINE='1'; node scripts/i18n-build.js` | **1,608/1,608 translated, 0 untranslated, 0 failures** |

### Localization inventory

- Semantic keys: **332 English / 332 Arabic** — parity confirmed.
- Generated phrase catalog: **1,608 English / 1,608 Arabic** — parity confirmed.
- EJS templates scanned: **68**.
- Backend files scanned: **64**.
- Unique client `tr()` keys checked: **21**.
- Unwrapped translatable text/attributes: **0**.
- Arabic crawl pages with English UI-copy hits: **0**.
- Arabic pages with missing-catalog warnings: **0**.

## 3. Role and Page Coverage

The Arabic crawl followed same-origin HTML links for each role, including filtered, paginated, and detail views. It asserted RTL direction, Arabic document language, client translation payload, Bootstrap RTL, no English UI-copy hits, and no missing phrase warnings on every page.

| Role | Arabic page/query URLs crawled | Result |
| --- | ---: | --- |
| Administrator | 232 | PASS |
| Receptionist | 136 | PASS |
| Doctor | 52 | PASS |
| Billing | 61 | PASS |
| Patient | 23 | PASS |
| **Role total** | **504** | **PASS** |

Additional coverage:

- 7 public, authentication, and error pages rendered in Arabic RTL.
- Logged-in Arabic 403 authorization page rendered in RTL with no missing phrases.
- English LTR pages rendered for all five roles.
- English and Arabic login, validation, flash-message, and dynamic backend-message tests passed.
- The administrator users page was checked for bidirectional isolation of email and phone values.

## 4. Verified Modules

The following modules were exercised in both localization modes, directly or through the authenticated role crawl:

- Authentication: login, logout, public patient registration, forgot/reset password, profile.
- Administrator: dashboard, users, user create/edit/activate/deactivate, branches, backups, activity log.
- Patients: directory, search/filter, create/edit, archive/restore, patient record.
- Appointments: list/filter, create, reschedule, cancel, complete, validation and conflict messages.
- Medical records: create, edit, pending approval, archive/restore, attachments, prescriptions.
- Billing: invoices, generation, partial/final payment, adjustment, claims, receipts, CSV export.
- Notifications: log, show, retry, follow-up resolution, channel/status labels.
- Reports: dashboards, revenue/doctor reports, print view, CSV export.
- Patient portal: dashboard, self-booking, cancellation, appointments, records, invoices, notifications.
- Public site: landing page, doctor directory, language switch, public error pages.
- Charts: titles, axes, legends, tooltips, dataset labels, counters, and empty states.
- Shared UI: sidebar, topbar, breadcrumbs, tables, cards, dropdowns, modals, confirmation dialogs, pagination, forms, date/time inputs, and empty states.

## 5. Implementation Summary

### Localization architecture

- `locales/en.js` / `locales/ar.js` provide semantic keys for shell, navigation, shared labels, enums, and client messages.
- `locales/phrases.en.js` / `locales/phrases.ar.js` provide the generated phrase catalog used by `tt()` for static page copy and known dynamic backend patterns.
- `middleware/i18n.js` resolves the active language with precedence `requested -> session -> cookie -> user preference -> en`, exposes `t`, `tt`, `plural`, `bidi`, enum/status/role/channel/method label maps, locale-aware date/money formatting, flash/error translation, `res.render` message overrides, client translation payload, and cookie persistence.
- Arabic strings are short-circuited in `tt()` so already-localized messages are not translated twice.
- `reasonText()` translates the fixed cancellation suffix while preserving user-entered appointment reasons.
- Dynamic backend patterns translate validation and notification sentences while preserving names, dates, times, and other data.
- Enum values are rendered through label maps rather than raw database values.

### Direction and bidirectional text

- `partials/head.ejs` sets `lang` and `dir` from the active locale and loads Bootstrap LTR or RTL accordingly.
- `public/css/app.css` uses logical properties for shell spacing, sidebars, controls, tables, and alignment.
- Directional action arrows mirror in RTL. Pagination chevrons choose their own direction in the template so they are not double-flipped.
- Email, telephone, URL, number, password, date, time, and month inputs keep LTR data direction inside RTL pages.
- Free-text inputs use `dir="auto"`; displayed email addresses, phone numbers, and IDs are wrapped with `<bdi>` where they appear inline.
- Client-side confirmation dialogs, slot picker states, password feedback, invoice calculator labels, and money/plural helpers use the same translation payload.

### Build-time tooling

`scripts/i18n-*.js` provide phrase extraction, catalog building, glossary/overrides, static wrapping, plural/date fixes, RTL CSS fixes, and audit helpers. Google Translate is used only by the build-time catalog process when explicitly enabled; runtime translation is fully local and static.

## 6. Main Files Changed or Added

### Localization core and data

- `locales/en.js`
- `locales/ar.js`
- `locales/phrases.en.js`
- `locales/phrases.ar.js`
- `middleware/i18n.js`
- `scripts/i18n-*.js`
- `package.json` (`check:i18n` script)

### Views

All **68** EJS templates under `views/`, including:

- `views/partials/*` — head, sidebar, topbar, pagination, flash, footer, scripts, public navigation/footer.
- `views/public/*`, `views/auth/*`, `views/errors/*`.
- `views/admin/*`, `views/patients/*`, `views/appointments/*`, `views/records/*`.
- `views/doctor/*`, `views/receptionist/*`.
- `views/billing/*`, `views/notifications/*`, `views/reports/*`.
- `views/patient/*`.

### Client and styling

- `public/css/app.css` — logical RTL/LTR layout, bidi utilities, LTR data inputs, RTL arrow mirroring.
- `public/js/app.js` — client translations, bidi input handling, plural/money helpers, confirmation modal, slot picker, calculator.
- `views/partials/head.ejs` — locale/direction document attributes and asset version update.

### Backend presentation paths

Localized flash/validation and dynamic patterns were applied in the affected admin, appointment, auth, billing, portal, record, notification, report, and shared helper paths. No authentication, payment, appointment, or authorization rule was changed.

### Tests and report

- `tests/check-locales.js` — key/phrase parity, wrapped text/attributes, client keys, backend messages, CSS/direction checks.
- `tests/run-tests.js` — integration, all-role Arabic RTL and English LTR, language persistence, validation/flash translation, dynamic backend patterns, public/auth/error pages, 403 page, and link crawl.
- `tests/compile-check.js` — JavaScript parse and EJS compilation.
- `tests/restore-test.js` — isolated backup/restore verification.
- `docs/localization-report.md` — this report.

## 7. Data and Database Safety

- `database/clinic.db` is not modified by this work.
- No reset, reseed, truncate, or destructive migration was performed.
- Integration and restore tests use isolated temporary databases.
- No environment variables or secrets were changed.
- Existing English output and existing English-expecting tests were preserved.
- Backup-validation tests may create timestamped copies under `database/backups/`; these do not modify the live database.

## 8. Remaining Limitations

1. **No visual browser screenshots.** The environment did not provide browser screenshots, so RTL/LTR evidence is based on rendered HTML, DOM assertions, CSS rules, and measured page content rather than visual regression images.
2. **User/demo data intentionally remains in its source language.** Patient names, doctor names, diagnoses, notes, free-text reasons, branch/specialization values, credentials, URLs, email addresses, phone numbers, and IDs are data, not UI copy. They are isolated for correct bidirectional display.
3. **Arabic pluralization is two-form.** Counts use the application's `plural(count, singular, plural)` helper rather than full CLDR Arabic dual/plural categories. This is readable but not a complete Arabic grammar implementation.
4. **Native date/time picker UI is browser-controlled.** Document language, input direction, and displayed date labels are localized, but the appearance of the native calendar popup depends on the browser/OS.
5. **The phrase catalog is static at runtime.** New UI copy added later must be added to the catalog and the phrase build rerun; the application does not call an external translation service at runtime.
6. **Crawl scope.** The automated crawl covers same-origin HTML pages and skips assets, downloads, attachments, API JSON, and language-transition endpoints. API/backend messages are covered by dedicated validation and dynamic-pattern tests, but not every possible API payload field is enumerated.
7. **Translation review.** Arabic catalog entries include curated overrides and build-time translations. A native Arabic clinical reviewer should still review patient-facing and legal/consent wording before production sign-off.

## 9. Recommended Pre-Release Check

Run the following from the project root:

```powershell
$env:I18N_OFFLINE='1'
node scripts/i18n-build.js
node tests/check-locales.js
node tests/run-tests.js
node tests/compile-check.js
node tests/restore-test.js
```

Expected current result:

```text
Localization checks: PASS — 14,928 assertions
Integration tests:   51/51 passed
Compile check:       91 JS files, 68 EJS templates — PASS
Restore drill:       PASS — 8 patients preserved
Phrase catalog:      1,608/1,608 translated
```
