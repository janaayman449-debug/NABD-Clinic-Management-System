# User Guide

## 1. Signing in

1. Open the application URL.
2. Choose **العربية** in the top-right to switch to Arabic/RTL, or **English** to return to LTR.
3. Enter your email and password.
4. After sign-in you are taken to the home page for your role.

Demo credentials are listed in the project [README](../README.md#demo-accounts). If your account is deactivated, sign-in is refused; contact an administrator.

Forgotten password: use **Forgot password?** on the sign-in page. When an email provider is configured, a single-use link valid for one hour is sent. When no provider is configured, the page clearly states that no email was sent and, outside production, may show a local demo link.

## 2. Common navigation

- The left sidebar contains role-specific modules.
- The top bar shows the current page, language switch, notifications and your account menu.
- On phones and tablets the sidebar becomes an off-canvas menu opened by the menu button.
- Wide tables scroll sideways inside their card; the whole page should not scroll horizontally.
- Flash messages confirm successful actions or explain validation errors.

## 3. Patient portal

| Task | Steps |
|---|---|
| Register | On the sign-in page choose **Create an account**, enter your details and a 14-digit national ID, then sign in |
| Book an appointment | **Appointments → Book**, choose a doctor, date and available time, then confirm |
| Reschedule | Open an active appointment and choose **Reschedule**; cancelled or completed visits cannot be moved |
| Cancel | Open an active appointment, choose **Cancel** and give a reason |
| View records | **Medical records** shows only your own records; open a record to see diagnosis, notes, prescriptions and attachments |
| View bills | **My bills** lists your invoices; open one to see line items, insurance and payments |
| Download a receipt | Open a paid invoice and choose the receipt/CSV action |
| Notifications | **Notifications** shows booking, cancellation, reminder and completion messages |

You can only see data linked to your own patient account.

## 4. Receptionist workspace

| Task | Steps |
|---|---|
| Find a patient | **Patients**; search by name, phone, email or national ID |
| Register a patient | **Patients → New patient**; complete required fields and optional insurance |
| Book for a patient | **Appointments → Book**; select the patient, doctor and available slot |
| Reschedule or cancel | Open the appointment and use the matching action; the patient is notified |
| Send a reminder | Open an appointment and choose **Send reminder** |
| View clinical records | Receptionists may open records read-only if permitted, but cannot create, edit, archive or prescribe |
| Update contact/insurance | Open the patient profile and edit demographic or policy details |

Duplicate patients are detected by matching name, date of birth and phone; the system points to the existing record instead of creating a second one.

## 5. Doctor workspace

| Task | Steps |
|---|---|
| Review the day | **My day** shows today’s schedule and outstanding tasks |
| Complete a visit | Open an appointment and choose **Complete**; this enables billing |
| Manage availability | **My schedule** sets working days, start/end times and slot length |
| Create a record | Open the patient or appointment and choose **New record**; enter diagnosis and treatment notes |
| Prescribe | Inside a record, add medication, dosage and instructions |
| Upload a file | Attach a PDF, JPG or PNG up to 5 MB |
| Edit a recent record | Edits within 24 hours save directly |
| Edit an older record | The change becomes a pending request; an administrator must approve it before it is applied |
| Send a reminder | Open an appointment and choose **Send reminder** |
| View performance | **Reports → Doctor performance** shows your own completed visits and revenue contribution |

Doctors can only act on their own appointments and records unless an administrator role explicitly broadens access.

## 6. Billing workspace

| Task | Steps |
|---|---|
| Generate an invoice | Open a **Completed** appointment and choose **Generate invoice** |
| Add line items | Enter description, quantity, unit price and optional line tax; add or remove rows as needed |
| Apply adjustments | Set invoice tax, discount and, if the patient has a policy, insurance coverage |
| Review totals | The live calculator shows subtotal, tax, discount, insurance and patient payable |
| Record a payment | Open the invoice and choose **Add payment**; select Cash, Card or Insurance and enter the amount |
| Print/download a receipt | Open the receipt and use **Print** or download the CSV |
| Track claims | **Insurance claims** lists claims generated from insured invoices; update status as the payer responds |
| Review revenue | **Reports → Revenue** filters by date, status and branch and exports CSV |

Rules enforced by the system:

- A non-completed appointment cannot be invoiced.
- One invoice per appointment.
- Payments cannot be zero, negative or above the remaining balance.
- Invoice status changes automatically between Pending, Partially Paid and Paid.
- Card is recorded as a manual/POS transaction; no online card charge occurs.

## 7. Administrator workspace

| Task | Steps |
|---|---|
| Monitor operations | **Administrator** shows counts, recent activity and operational alerts |
| Manage staff | **Staff accounts** creates, edits, deactivates and reactivates users |
| Approve record changes | **Record approvals** shows pending edits with previous and proposed values |
| Restore archived records | **Medical records → Archived** restores a record; nothing is deleted |
| Manage branches | **Branches** creates and lists clinic branches with an audit entry |
| Run reports | **Reports** provides appointment, revenue and doctor-performance views with CSV/print |
| Back up data | **Backups & recovery** creates, validates and downloads a backup |
| Restore data | Choose a backup, type `RESTORE` exactly and confirm; a pre-restore safety copy is created first |
| Review audit history | **Activity log** shows who did what and when |

Restore is a destructive operation for current data. Test restores only on a copy, never on the live database during normal clinic hours.

## 8. Language and layout

- The language switch changes the session language and is preserved across pages.
- Arabic sets RTL direction, right-aligned sidebar and Arabic navigation/auth text.
- English restores LTR.
- Some content pages remain English even in Arabic mode; this is documented as a partial-localisation boundary.

## 9. Troubleshooting

| Problem | Action |
|---|---|
| “Slot already booked” | Choose another time; the slot is held by an active appointment |
| “Cannot invoice this appointment” | Complete the visit first |
| “Payment cannot exceed balance” | Reduce the amount to the shown balance |
| Record edit needs approval | The record is older than 24 hours; ask an administrator to approve the pending request |
| Email not received | Check the profile address and the provider configuration; the UI reports when no provider is configured |
| Backup download denied | Only administrators can download backups |
| Session expired | Sign in again; sessions expire after inactivity |
