'use strict';

/**
 * NABD Clinic — isolated HTTP integration suite.
 *
 * The suite starts a real Express server on a random port against a throwaway
 * SQLite database. It never touches database/clinic.db.
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const Database = require('better-sqlite3');
const { todayISO, addDays, toISODate, roundMoney } = require('../utils/helpers');

const projectRoot = path.join(__dirname, '..');
const tmpDir = path.join(__dirname, '.tmp');
const dbPath = path.join(tmpDir, 'integration-clinic.db');
const uploadRoot = path.join(projectRoot, 'storage', 'medical');

let baseUrl = '';
let server = null;
let db = null;
let uploadedFiles = [];
const results = [];

function cleanupDatabaseFiles() {
  fs.mkdirSync(tmpDir, { recursive: true });
  for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(`${dbPath}${suffix}`, { force: true });
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertStatus(response, expected, label) {
  assert(
    response.status === expected,
    `${label}: expected HTTP ${expected}, got ${response.status}${response.location ? ` -> ${response.location}` : ''}`
  );
}

function assertIncludes(body, expected, label) {
  const value = String(body || '');
  if (process.env.DEBUG_TESTS === '1' && !value.includes(expected)) {
    console.log(`\n--- ${label} response excerpt ---\n${value.slice(0, 2500)}\n--- end excerpt ---\n`);
  }
  assert(
    value.includes(expected),
    `${label}: response did not contain ${JSON.stringify(expected)}`
  );
}

function idFromLocation(response, prefix, label) {
  assertStatus(response, 302, label);
  const location = String(response.location || '');
  const expectedPrefix = `${prefix}/`;
  assert(location.startsWith(expectedPrefix), `${label}: expected redirect to ${expectedPrefix}<id>, got ${location}`);
  const value = Number.parseInt(location.slice(expectedPrefix.length).split(/[/?#]/)[0], 10);
  assert(Number.isInteger(value) && value > 0, `${label}: could not parse record id from ${location}`);
  return value;
}

function parseCsrf(html) {
  const match = String(html || '').match(/name="_csrf" value="([^"]+)"/);
  return match ? match[1] : null;
}

class Client {
  constructor(label, email = null, password = null) {
    this.label = label;
    this.email = email;
    this.password = password;
    this.cookies = new Map();
    this.csrf = null;
  }

  cookieHeader() {
    return Array.from(this.cookies.entries()).map(([key, value]) => `${key}=${value}`).join('; ');
  }

  absorbCookies(response) {
    const cookies = typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : (response.headers.get('set-cookie') ? [response.headers.get('set-cookie')] : []);
    cookies.forEach(cookie => {
      const pair = cookie.split(';')[0];
      const index = pair.indexOf('=');
      if (index > 0) this.cookies.set(pair.slice(0, index), pair.slice(index + 1));
    });
  }

  async request(urlPath, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (this.cookies.size) headers.Cookie = this.cookieHeader();
    let body = options.body;
    if (body instanceof URLSearchParams) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      body = body.toString();
    }
    const response = await fetch(`${baseUrl}${urlPath}`, {
      method: options.method || 'GET',
      headers,
      body,
      redirect: 'manual'
    });
    this.absorbCookies(response);
    const text = await response.text();
    return {
      status: response.status,
      location: response.headers.get('location'),
      headers: response.headers,
      text
    };
  }

  get(urlPath, options = {}) {
    return this.request(urlPath, options);
  }

  post(urlPath, values, options = {}) {
    const body = values instanceof FormData ? values : new URLSearchParams(values || {});
    return this.request(urlPath, { ...options, method: 'POST', body });
  }

  async refreshToken(pagePath = '/profile') {
    const page = await this.get(pagePath);
    assertStatus(page, 200, `${this.label} token page ${pagePath}`);
    const token = parseCsrf(page.text);
    assert(token, `${this.label}: no CSRF token found on ${pagePath}`);
    this.csrf = token;
    return token;
  }

  async token(pagePath = '/profile') {
    if (!this.csrf) await this.refreshToken(pagePath);
    return this.csrf;
  }

  async login() {
    const page = await this.get('/auth/login');
    assertStatus(page, 200, `${this.label} login page`);
    const token = parseCsrf(page.text);
    assert(token, `${this.label}: login page has no CSRF token`);
    const response = await this.post('/auth/login', {
      email: this.email,
      password: this.password,
      _csrf: token
    });
    assertStatus(response, 302, `${this.label} login`);
    this.csrf = null;
    await this.refreshToken('/profile');
    return response;
  }

  async loginExpect(status, expectedText = '') {
    const page = await this.get('/auth/login');
    assertStatus(page, 200, `${this.label} login page`);
    const token = parseCsrf(page.text);
    const response = await this.post('/auth/login', {
      email: this.email,
      password: this.password,
      _csrf: token
    });
    assertStatus(response, status, `${this.label} login`);
    if (expectedText) assertIncludes(response.text, expectedText, `${this.label} login`);
    return response;
  }
}

async function startServer() {
  cleanupDatabaseFiles();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['app.js'], {
      cwd: projectRoot,
      env: {
        ...process.env,
        PORT: '0',
        DB_PATH: dbPath,
        SESSION_SECRET: 'integration-test-session-secret',
        NODE_ENV: 'test'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error(`Server did not start in 40 seconds.\n${stdout}\n${stderr}`));
    }, 40000);

    child.stdout.on('data', chunk => {
      stdout += chunk.toString();
      const match = stdout.match(/running at http:\/\/localhost:(\d+)/);
      if (match && !settled) {
        settled = true;
        clearTimeout(timer);
        baseUrl = `http://localhost:${match[1]}`;
        server = child;
        resolve(child);
      }
    });
    child.stderr.on('data', chunk => {
      stderr += chunk.toString();
      if (process.env.DEBUG_TESTS === '1') process.stderr.write(chunk);
    });
    child.on('exit', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Server exited before listening (code ${code}).\n${stdout}\n${stderr}`));
    });
  });
}

async function stopServer() {
  if (!server) return;
  const child = server;
  server = null;
  await new Promise(resolve => {
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch (_) { /* ignore */ }
      resolve();
    }, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try { child.kill('SIGTERM'); } catch (_) { clearTimeout(timer); resolve(); }
  });
}

function openDatabase() {
  db = new Database(dbPath);
  db.pragma('busy_timeout = 5000');
}

function one(sql, params = []) {
  return db.prepare(sql).get(...params);
}

function all(sql, params = []) {
  return db.prepare(sql).all(...params);
}

function run(sql, params = []) {
  return db.prepare(sql).run(...params);
}

async function record(name, fn) {
  const started = Date.now();
  try {
    await fn();
    results.push({ name, passed: true, ms: Date.now() - started });
    console.log(`PASS  ${name}`);
  } catch (error) {
    results.push({ name, passed: false, ms: Date.now() - started, error: error.message });
    console.log(`FAIL  ${name}`);
    console.log(`      ${error.message}`);
  }
}

async function findSlots(client, doctorId, startOffset, needed = 1) {
  for (let offset = startOffset; offset <= startOffset + 21; offset += 1) {
    const date = toISODate(addDays(new Date(), offset));
    const response = await client.get(`/api/slots?doctorId=${doctorId}&date=${date}`);
    if (response.status !== 200) continue;
    let data;
    try { data = JSON.parse(response.text); } catch (_) { continue; }
    if (data.working && Array.isArray(data.slots) && data.slots.length >= needed) {
      return { date, slots: data.slots.map(slot => slot.time) };
    }
  }
  throw new Error(`No future slots found for doctor ${doctorId} from offset ${startOffset}`);
}

async function main() {
  await startServer();
  openDatabase();

  const admin = new Client('admin', 'admin@nabd.clinic', 'Admin@123');
  const receptionist = new Client('receptionist', 'reception@nabd.clinic', 'Reception@123');
  const doctor = new Client('doctor', 'dr.hassan@nabd.clinic', 'Doctor@123');
  const billing = new Client('billing', 'billing@nabd.clinic', 'Billing@123');
  const patient = new Client('patient', 'sarah.ahmed@example.com', 'Patient@123');

  console.log(`\nNABD integration suite against ${baseUrl} (isolated DB)\n`);

  await record('All five demo roles sign in and reach a dashboard', async () => {
    const logins = [
      [admin, '/admin'],
      [receptionist, '/receptionist'],
      [doctor, '/doctor'],
      [billing, '/billing'],
      [patient, '/patient']
    ];
    for (const [client, expectedHome] of logins) {
      const response = await client.login();
      assert(
        response.location === expectedHome,
        `${client.label} login redirected to ${response.location}, expected ${expectedHome}`
      );
    }
    const pages = [
      [admin, '/admin'],
      [receptionist, '/receptionist'],
      [doctor, '/doctor'],
      [billing, '/billing'],
      [patient, '/patient']
    ];
    for (const [client, pagePath] of pages) {
      assertStatus(await client.get(pagePath), 200, `${client.label} dashboard`);
    }
  });

  await record('Guest is redirected to sign in for protected pages', async () => {
    const guest = new Client('guest');
    const response = await guest.get('/admin');
    assertStatus(response, 302, 'guest admin page');
    assert(response.location === '/auth/login', `guest redirect was ${response.location}`);
  });

  await record('Invalid credentials are rejected', async () => {
    const invalid = new Client('invalid', 'admin@nabd.clinic', 'wrong-password');
    await invalid.loginExpect(401, 'Invalid email or password');
  });

  await record('Login throttle blocks the 11th failed attempt', async () => {
    const throttled = new Client('throttle', `nobody.${Date.now()}@nabd.clinic`, 'WrongPass123');
    const page = await throttled.get('/auth/login');
    const token = parseCsrf(page.text);
    let last;
    for (let attempt = 1; attempt <= 11; attempt += 1) {
      last = await throttled.post('/auth/login', {
        email: throttled.email,
        password: throttled.password,
        _csrf: token
      });
      if (attempt <= 10) assertStatus(last, 401, `failed login ${attempt}`);
    }
    assertStatus(last, 429, '11th failed login');
    assertIncludes(last.text, 'Too many failed sign-in attempts', 'throttle message');
  });

  await record('Role guards deny cross-module access', async () => {
    const cases = [
      [patient, '/admin'],
      [billing, '/records'],
      [doctor, '/billing'],
      [receptionist, '/admin'],
      [patient, '/patients/1']
    ];
    for (const [client, pagePath] of cases) {
      assertStatus(await client.get(pagePath), 403, `${client.label} ${pagePath}`);
    }
  });

  await record('POST without a CSRF token is rejected', async () => {
    const response = await receptionist.post('/patients', {
      full_name: 'No Token Patient',
      date_of_birth: '1992-01-01',
      gender: 'Female',
      contact_number: '+201000000001',
      email: 'no-token@example.com'
    });
    assertStatus(response, 403, 'CSRF-free patient POST');
    assertIncludes(response.text, 'Security check failed', 'CSRF response');
    const count = one('SELECT COUNT(*) AS c FROM Patients WHERE email = ?', ['no-token@example.com']).c;
    assert(count === 0, 'CSRF-free request created a patient');
  });

  let xssPatientId;
  await record('Receptionist registers a patient and EJS escapes stored XSS', async () => {
    const token = await receptionist.token();
    const marker = `<script>alert('xss')</script> QA Patient`;
    const email = `qa.xss.${Date.now()}@example.com`;
    const response = await receptionist.post('/patients', {
      _csrf: token,
      full_name: marker,
      date_of_birth: '1990-05-15',
      gender: 'Female',
      contact_number: '+201234567890',
      email,
      address: '12 QA Street',
      emergency_contact_name: 'QA Contact',
      emergency_contact_phone: '+201234567891'
    });
    xssPatientId = idFromLocation(response, '/patients', 'patient registration');
    const stored = one('SELECT * FROM Patients WHERE patient_id = ?', [xssPatientId]);
    assert(stored && stored.email === email, 'Registered patient was not stored');
    const page = await receptionist.get(`/patients/${xssPatientId}`);
    assertStatus(page, 200, 'registered patient page');
    assertIncludes(page.text, '&lt;script&gt;', 'escaped patient name');
    assert(!page.text.includes('<script>alert(\'xss\')</script>'), 'Raw script tag was rendered into the page');
  });

  await record('Duplicate patient detection points to the existing record', async () => {
    const before = one('SELECT COUNT(*) AS c FROM Patients').c;
    const token = await receptionist.token();
    const response = await receptionist.post('/patients', {
      _csrf: token,
      full_name: `<script>alert('xss')</script> QA Patient`,
      date_of_birth: '1990-05-15',
      gender: 'Female',
      contact_number: '+201234567890',
      email: `duplicate.${Date.now()}@example.com`
    });
    assertStatus(response, 302, 'duplicate patient registration');
    assert(response.location === `/patients/${xssPatientId}`, `duplicate redirect was ${response.location}`);
    const after = one('SELECT COUNT(*) AS c FROM Patients').c;
    assert(after === before, 'Duplicate patient was created');
  });

  await record('Patient search handles SQL-injection text safely', async () => {
    const response = await receptionist.get(`/patients?q=${encodeURIComponent("' OR 1=1 --")}`);
    assertStatus(response, 200, 'SQL-injection patient search');
    assert(!response.text.includes('SQLITE_ERROR'), 'SQLite error leaked into search response');
  });

  let appointmentA;
  const bookingOne = await findSlots(receptionist, 1, 7, 2);
  await record('Receptionist books a valid future appointment', async () => {
    const token = await receptionist.token();
    const response = await receptionist.post('/appointments', {
      _csrf: token,
      patient_id: '1',
      doctor_id: '1',
      appointment_date: bookingOne.date,
      appointment_time: bookingOne.slots[0],
      reason: 'QA booking A'
    });
    appointmentA = idFromLocation(response, '/appointments', 'appointment booking');
    const row = one('SELECT * FROM Appointments WHERE appointment_id = ?', [appointmentA]);
    assert(row && row.status === 'Scheduled', 'Booked appointment was not Scheduled');
    assert(row.patient_id === 1 && row.doctor_id === 1, 'Booked appointment targets the wrong patient or doctor');
    const notification = one(
      'SELECT * FROM Notifications WHERE appointment_id = ? ORDER BY notification_id DESC LIMIT 1',
      [appointmentA]
    );
    assert(notification, 'Booking did not create an observer notification');
    assert(notification.status === 'sent', `Booking notification status was ${notification.status}`);
  });

  await record('Double-booking the same doctor slot is rejected', async () => {
    const before = one('SELECT COUNT(*) AS c FROM Appointments').c;
    const token = await receptionist.token();
    const response = await receptionist.post('/appointments', {
      _csrf: token,
      patient_id: '2',
      doctor_id: '1',
      appointment_date: bookingOne.date,
      appointment_time: bookingOne.slots[0],
      reason: 'QA duplicate slot'
    });
    assertStatus(response, 422, 'double booking');
    assertIncludes(response.text, 'already booked', 'double booking message');
    const after = one('SELECT COUNT(*) AS c FROM Appointments').c;
    assert(after === before, 'Double booking created an appointment');
  });

  await record('Manual reminder creates a sent notification', async () => {
    const before = one('SELECT COUNT(*) AS c FROM Notifications WHERE appointment_id = ?', [appointmentA]).c;
    const token = await receptionist.token();
    const response = await receptionist.post(`/appointments/${appointmentA}/remind`, { _csrf: token });
    assertStatus(response, 302, 'manual reminder');
    const after = one('SELECT COUNT(*) AS c FROM Notifications WHERE appointment_id = ?', [appointmentA]).c;
    assert(after === before + 1, 'Manual reminder did not add a notification');
    const latest = one(
      'SELECT * FROM Notifications WHERE appointment_id = ? ORDER BY notification_id DESC LIMIT 1',
      [appointmentA]
    );
    assert(latest.status === 'sent', `Reminder status was ${latest.status}`);
  });

  await record('A non-Completed appointment cannot be invoiced', async () => {
    const token = await billing.token();
    const response = await billing.post('/billing/invoices', {
      _csrf: token,
      appointment_id: String(appointmentA),
      discount_amount: '0'
    });
    assertStatus(response, 422, 'invoice before completion');
    assertIncludes(response.text, 'Completed appointment', 'invoice-before-completion message');
    const invoice = one('SELECT * FROM Invoices WHERE appointment_id = ?', [appointmentA]);
    assert(!invoice, 'Invoice was created for a non-Completed appointment');
  });

  let rescheduledSlot;
  await record('Reschedule updates the slot and status', async () => {
    const remaining = await findSlots(receptionist, 1, 7, 1);
    const slot = remaining.slots[0];
    assert(slot, 'No alternate slot was available');
    const token = await receptionist.token();
    const response = await receptionist.post(`/appointments/${appointmentA}/reschedule`, {
      _csrf: token,
      appointment_date: bookingOne.date,
      appointment_time: slot
    });
    assertStatus(response, 302, 'reschedule');
    const row = one('SELECT * FROM Appointments WHERE appointment_id = ?', [appointmentA]);
    assert(row.status === 'Rescheduled', `Rescheduled appointment status was ${row.status}`);
    assert(row.appointment_date === bookingOne.date, 'Rescheduled date did not change');
    assert(row.appointment_time === slot, 'Rescheduled time did not change');
    rescheduledSlot = slot;
  });

  await record('Cancel keeps the row, frees the slot and notifies the patient', async () => {
    const token = await receptionist.token();
    const response = await receptionist.post(`/appointments/${appointmentA}/cancel`, {
      _csrf: token,
      cancel_reason: 'QA cancellation'
    });
    assertStatus(response, 302, 'cancel appointment');
    const row = one('SELECT * FROM Appointments WHERE appointment_id = ?', [appointmentA]);
    assert(row && row.status === 'Cancelled', 'Cancelled appointment row is missing or has the wrong status');
    assert(row.appointment_time === rescheduledSlot, 'Cancelling unexpectedly changed the slot');
    const notification = one(
      'SELECT * FROM Notifications WHERE appointment_id = ? ORDER BY notification_id DESC LIMIT 1',
      [appointmentA]
    );
    assert(notification.status === 'sent', `Cancellation notification status was ${notification.status}`);
  });

  await record('Cancelled appointments cannot be rescheduled', async () => {
    const token = await receptionist.token();
    const response = await receptionist.post(`/appointments/${appointmentA}/reschedule`, {
      _csrf: token,
      appointment_date: bookingOne.date,
      appointment_time: rescheduledSlot
    });
    assertStatus(response, 422, 'reschedule cancelled appointment');
    assertIncludes(response.text, 'cannot be rescheduled', 'cancelled reschedule message');
  });

  let appointmentB;
  const bookingTwo = await findSlots(receptionist, 1, 8, 1);
  await record('Second appointment is created for the billing workflow', async () => {
    const token = await receptionist.token();
    const response = await receptionist.post('/appointments', {
      _csrf: token,
      patient_id: '1',
      doctor_id: '1',
      appointment_date: bookingTwo.date,
      appointment_time: bookingTwo.slots[0],
      reason: 'QA booking B for billing'
    });
    appointmentB = idFromLocation(response, '/appointments', 'second appointment');
    const row = one('SELECT * FROM Appointments WHERE appointment_id = ?', [appointmentB]);
    assert(row.status === 'Scheduled', 'Second appointment is not Scheduled');
  });

  await record('Doctor completes an appointment and creates a completion notification', async () => {
    const before = one('SELECT COUNT(*) AS c FROM Notifications WHERE appointment_id = ?', [appointmentB]).c;
    const token = await doctor.token();
    const response = await doctor.post(`/doctor/appointments/${appointmentB}/complete`, { _csrf: token });
    assertStatus(response, 302, 'doctor complete appointment');
    const row = one('SELECT * FROM Appointments WHERE appointment_id = ?', [appointmentB]);
    assert(row.status === 'Completed', `Completed appointment status was ${row.status}`);
    const after = one('SELECT COUNT(*) AS c FROM Notifications WHERE appointment_id = ?', [appointmentB]).c;
    assert(after === before + 1, 'Completion did not create an observer notification');
  });

  let newRecordId;
  await record('Doctor creates a recent record and edits it directly', async () => {
    const token = await doctor.token();
    const created = await doctor.post('/records', {
      _csrf: token,
      patient_id: '1',
      appointment_id: String(appointmentB),
      diagnosis: 'QA integration diagnosis',
      treatment_notes: 'Initial QA note'
    });
    newRecordId = idFromLocation(created, '/records', 'record creation');
    const record = one('SELECT * FROM MedicalRecords WHERE record_id = ?', [newRecordId]);
    assert(record && record.diagnosis === 'QA integration diagnosis', 'Created record was not stored');
    const edited = await doctor.post(`/records/${newRecordId}`, {
      _csrf: token,
      diagnosis: 'QA integration diagnosis updated',
      treatment_notes: 'Updated QA note'
    });
    assertStatus(edited, 302, 'recent record edit');
    const updated = one('SELECT * FROM MedicalRecords WHERE record_id = ?', [newRecordId]);
    assert(updated.diagnosis === 'QA integration diagnosis updated', 'Recent doctor edit was not saved directly');
    const pending = one('SELECT COUNT(*) AS c FROM RecordChangeRequests WHERE record_id = ?', [newRecordId]).c;
    assert(pending === 0, 'A recent edit incorrectly created an approval request');
  });

  await record('Doctor uploads a PDF attachment and adds a prescription', async () => {
    const token = await doctor.token();
    const form = new FormData();
    form.append('diagnosis', 'QA integration diagnosis with attachment');
    form.append('treatment_notes', 'Attachment QA note');
    form.append('attachment', new Blob([Buffer.from('%PDF-1.4\n% NABD QA test\n')], { type: 'application/pdf' }), 'qa-note.pdf');
    const uploaded = await doctor.post(`/records/${newRecordId}?_csrf=${encodeURIComponent(token)}`, form);
    assertStatus(uploaded, 302, 'PDF attachment upload');
    const record = one('SELECT * FROM MedicalRecords WHERE record_id = ?', [newRecordId]);
    assert(record.attachment_path && record.attachment_path.endsWith('.pdf'), 'PDF attachment path was not saved');
    assert(record.diagnosis === 'QA integration diagnosis with attachment', 'Attachment edit did not save the diagnosis');
    uploadedFiles.push(record.attachment_path);

    const prescription = await doctor.post(`/records/${newRecordId}/prescriptions`, {
      _csrf: token,
      medication: 'QA Medication',
      dosage: '5 mg',
      duration: '5 days',
      instructions: 'Take after food'
    });
    assertStatus(prescription, 302, 'add prescription');
    const rx = one('SELECT * FROM Prescriptions WHERE record_id = ? ORDER BY prescription_id DESC LIMIT 1', [newRecordId]);
    assert(rx && rx.medication === 'QA Medication', 'Prescription was not stored');
  });

  await record('Record upload rejects an unsupported file type', async () => {
    const recordBefore = one('SELECT * FROM MedicalRecords WHERE record_id = 2');
    const token = await admin.token();
    const form = new FormData();
    form.append('attachment', new Blob([Buffer.from('not an allowed medical document')], { type: 'text/plain' }), 'bad.txt');
    const response = await admin.post(`/records/2?_csrf=${encodeURIComponent(token)}`, form, {
      headers: { Referer: `${baseUrl}/records/2/edit` }
    });
    assertStatus(response, 302, 'unsupported upload');
    const recordAfter = one('SELECT * FROM MedicalRecords WHERE record_id = 2');
    assert(recordAfter.diagnosis === recordBefore.diagnosis, 'Unsupported upload changed the record');
    assert(recordAfter.attachment_path === recordBefore.attachment_path, 'Unsupported upload changed the attachment');
  });

  let changeRequestId;
  await record('Doctor edit of old history waits for administrator approval', async () => {
    // Record 4 is older than 24 hours and has no seeded pending request.
    const before = one('SELECT * FROM MedicalRecords WHERE record_id = 4');
    const token = await doctor.token();
    const response = await doctor.post('/records/4', {
      _csrf: token,
      diagnosis: 'QA approved diagnosis',
      treatment_notes: 'QA approved treatment note'
    });
    assertStatus(response, 302, 'old record edit');
    const unchanged = one('SELECT * FROM MedicalRecords WHERE record_id = 4');
    assert(unchanged.diagnosis === before.diagnosis, 'Old record changed before approval');
    const request = one(
      "SELECT * FROM RecordChangeRequests WHERE record_id = 4 AND status = 'Pending' ORDER BY request_id DESC LIMIT 1"
    );
    assert(request, 'No pending change request was created');
    assert(request.proposed_diagnosis === 'QA approved diagnosis', 'Pending request has the wrong proposed diagnosis');
    changeRequestId = request.request_id;
  });

  await record('Administrator approves the old-record change', async () => {
    const token = await admin.token();
    const pendingPage = await admin.get('/records/pending');
    assertStatus(pendingPage, 200, 'pending approvals page');
    assertIncludes(pendingPage.text, 'QA approved diagnosis', 'pending approvals content');
    const response = await admin.post(`/records/pending/${changeRequestId}/approve`, {
      _csrf: token,
      review_notes: 'QA approval'
    });
    assertStatus(response, 302, 'approve record change');
    const request = one('SELECT * FROM RecordChangeRequests WHERE request_id = ?', [changeRequestId]);
    assert(request.status === 'Approved', `Change request status was ${request.status}`);
    const record = one('SELECT * FROM MedicalRecords WHERE record_id = 4');
    assert(record.diagnosis === 'QA approved diagnosis', 'Approved diagnosis was not applied');
  });

  await record('Medical records archive and restore without deleting the row', async () => {
    const token = await admin.token();
    const archived = await admin.post('/records/2/archive', { _csrf: token });
    assertStatus(archived, 302, 'archive record');
    let record = one('SELECT * FROM MedicalRecords WHERE record_id = 2');
    assert(record && record.is_archived === 1, 'Record was deleted or not archived');
    const restored = await admin.post('/records/2/restore', { _csrf: token });
    assertStatus(restored, 302, 'restore record');
    record = one('SELECT * FROM MedicalRecords WHERE record_id = 2');
    assert(record && record.is_archived === 0, 'Record was not restored');
  });

  let invoiceId;
  let invoiceRow;
  await record('Billing generates one invoice for the Completed appointment', async () => {
    const token = await billing.token();
    const response = await billing.post('/billing/invoices', {
      _csrf: token,
      appointment_id: String(appointmentB),
      discount_amount: '10',
      notes: 'QA billing note'
    });
    invoiceId = idFromLocation(response, '/billing/invoices', 'invoice creation');
    invoiceRow = one('SELECT * FROM Invoices WHERE invoice_id = ?', [invoiceId]);
    assert(invoiceRow.status === 'Pending', `New invoice status was ${invoiceRow.status}`);
    assert(Number(invoiceRow.discount_amount) === 10, 'Invoice discount was not applied');
    assert(
      Number(invoiceRow.payable_amount) === roundMoney(Number(invoiceRow.total_amount) - 10),
      'Invoice payable amount is incorrect'
    );
    const count = one('SELECT COUNT(*) AS c FROM Invoices WHERE appointment_id = ?', [appointmentB]).c;
    assert(count === 1, 'More than one invoice exists for the appointment');
  });

  await record('Duplicate invoices and overpayments are rejected', async () => {
    const token = await billing.token();
    const duplicate = await billing.post('/billing/invoices', {
      _csrf: token,
      appointment_id: String(appointmentB),
      discount_amount: '0'
    });
    assertStatus(duplicate, 422, 'duplicate invoice');
    assertIncludes(duplicate.text, 'already exists', 'duplicate invoice message');

    const paid = one(
      "SELECT IFNULL(SUM(amount),0) AS paid FROM Payments WHERE invoice_id = ? AND status = 'Completed'",
      [invoiceId]
    ).paid;
    const balance = roundMoney(Number(invoiceRow.payable_amount) - Number(paid));
    const over = await billing.post(`/billing/invoices/${invoiceId}/payments`, {
      _csrf: token,
      method: 'Cash',
      amount: String(roundMoney(balance + 100)),
      reference: 'QA-OVER'
    });
    assertStatus(over, 422, 'overpayment');
    assertIncludes(over.text, 'cannot exceed', 'overpayment message');
    const payments = one('SELECT COUNT(*) AS c FROM Payments WHERE invoice_id = ?', [invoiceId]).c;
    assert(payments === 0, 'An overpayment was recorded');
  });

  let partialAmount;
  await record('Partial payment moves the invoice to Partially Paid', async () => {
    const token = await billing.token();
    const fresh = one('SELECT * FROM Invoices WHERE invoice_id = ?', [invoiceId]);
    const balance = roundMoney(Number(fresh.payable_amount) -
      one("SELECT IFNULL(SUM(amount),0) AS paid FROM Payments WHERE invoice_id = ? AND status = 'Completed'", [invoiceId]).paid);
    partialAmount = roundMoney(balance / 2);
    const response = await billing.post(`/billing/invoices/${invoiceId}/payments`, {
      _csrf: token,
      method: 'Card',
      amount: String(partialAmount),
      reference: 'QA-PARTIAL'
    });
    assertStatus(response, 302, 'partial payment');
    assert(response.location.includes(`/billing/invoices/${invoiceId}/receipt`), 'Partial payment did not redirect to a receipt');
    const invoice = one('SELECT * FROM Invoices WHERE invoice_id = ?', [invoiceId]);
    assert(invoice.status === 'Partially Paid', `Invoice status after partial payment was ${invoice.status}`);
    const payment = one('SELECT * FROM Payments WHERE invoice_id = ? ORDER BY payment_id DESC LIMIT 1', [invoiceId]);
    assert(payment.method === 'Card' && Number(payment.amount) === partialAmount, 'Partial payment details are incorrect');
  });

  await record('Final payment marks the invoice Paid and the receipt is printable', async () => {
    const token = await billing.token();
    const fresh = one('SELECT * FROM Invoices WHERE invoice_id = ?', [invoiceId]);
    const paid = one("SELECT IFNULL(SUM(amount),0) AS paid FROM Payments WHERE invoice_id = ? AND status = 'Completed'", [invoiceId]).paid;
    const remaining = roundMoney(Number(fresh.payable_amount) - Number(paid));
    const response = await billing.post(`/billing/invoices/${invoiceId}/payments`, {
      _csrf: token,
      method: 'Cash',
      amount: String(remaining),
      reference: 'QA-FINAL'
    });
    assertStatus(response, 302, 'final payment');
    const invoice = one('SELECT * FROM Invoices WHERE invoice_id = ?', [invoiceId]);
    assert(invoice.status === 'Paid', `Invoice status after final payment was ${invoice.status}`);
    const payment = one('SELECT * FROM Payments WHERE invoice_id = ? ORDER BY payment_id DESC LIMIT 1', [invoiceId]);
    assert(payment.method === 'Cash' && Number(payment.amount) === remaining, 'Final payment details are incorrect');
    const receiptPath = response.location.split('?')[0];
    const receipt = await billing.get(receiptPath);
    assertStatus(receipt, 200, 'staff receipt');
    assertIncludes(receipt.text, invoice.invoice_number, 'receipt invoice number');
    assertIncludes(receipt.text, 'data-print', 'receipt print control');
  });

  let retryNotificationId;
  await record('Failed notification can be retried successfully', async () => {
    const notification = one(
      'SELECT * FROM Notifications WHERE appointment_id = ? ORDER BY notification_id DESC LIMIT 1',
      [appointmentB]
    );
    assert(notification, 'No notification found for the completed appointment');
    run(
      "UPDATE Notifications SET status = 'failed', retry_count = 0, max_retries = 3, follow_up_required = 1, recipient_address = 'qa@example.com', sent_at = NULL WHERE notification_id = ?",
      [notification.notification_id]
    );
    const token = await admin.token();
    const response = await admin.post(`/notifications/${notification.notification_id}/retry`, { _csrf: token });
    assertStatus(response, 302, 'retry notification');
    const retried = one('SELECT * FROM Notifications WHERE notification_id = ?', [notification.notification_id]);
    assert(retried.status === 'sent', `Retried notification status was ${retried.status}`);
    assert(retried.retry_count === 1, `Retry count was ${retried.retry_count}`);
    retryNotificationId = notification.notification_id;
  });

  await record('Retry limit is capped at three attempts and follow-up can be resolved', async () => {
    const capped = one(
      "SELECT * FROM Notifications WHERE status = 'failed' AND retry_count >= max_retries ORDER BY notification_id LIMIT 1"
    );
    assert(capped, 'No seeded notification at the retry limit was available');
    const token = await admin.token();
    const retried = await admin.post(`/notifications/${capped.notification_id}/retry`, { _csrf: token });
    assertStatus(retried, 302, 'retry capped notification');
    const afterRetry = one('SELECT * FROM Notifications WHERE notification_id = ?', [capped.notification_id]);
    assert(afterRetry.retry_count === capped.max_retries, 'Retrying exceeded the maximum attempt count');
    assert(afterRetry.follow_up_required === 1, 'Capped notification was not flagged for follow-up');
    const resolved = await admin.post(`/notifications/${capped.notification_id}/resolve`, { _csrf: token });
    assertStatus(resolved, 302, 'resolve notification follow-up');
    const afterResolve = one('SELECT * FROM Notifications WHERE notification_id = ?', [capped.notification_id]);
    assert(afterResolve.follow_up_required === 0, 'Follow-up flag was not cleared');
    assert(retryNotificationId, 'Retry workflow did not run');
  });

  let portalAppointmentId;
  await record('Patient self-books and cancels their own appointment', async () => {
    const availability = await findSlots(patient, 2, 10, 1);
    const token = await patient.token();
    const booked = await patient.post('/patient/appointments/book', {
      _csrf: token,
      doctor_id: '2',
      appointment_date: availability.date,
      appointment_time: availability.slots[0],
      reason: 'QA patient portal booking'
    });
    assertStatus(booked, 302, 'patient booking');
    assert(booked.location.startsWith('/patient/appointments'), `Patient booking redirected to ${booked.location}`);
    const row = one(
      "SELECT * FROM Appointments WHERE patient_id = 1 AND doctor_id = 2 AND reason = 'QA patient portal booking' ORDER BY appointment_id DESC LIMIT 1"
    );
    assert(row, 'Patient portal booking was not stored');
    portalAppointmentId = row.appointment_id;
    assert(row.status === 'Scheduled', 'Patient portal booking is not Scheduled');
    const cancelled = await patient.post(`/patient/appointments/${portalAppointmentId}/cancel`, { _csrf: token });
    assertStatus(cancelled, 302, 'patient cancellation');
    const after = one('SELECT * FROM Appointments WHERE appointment_id = ?', [portalAppointmentId]);
    assert(after.status === 'Cancelled', 'Patient cancellation did not update the status');
  });

  await record('Patient portal restricts records and invoices to the signed-in patient', async () => {
    const ownRecord = await patient.get(`/patient/records/${newRecordId}`);
    assertStatus(ownRecord, 200, 'patient own record');
    const otherRecord = await patient.get('/patient/records/2');
    assertStatus(otherRecord, 404, 'patient other record');
    const ownInvoice = await patient.get(`/patient/invoices/${invoiceId}`);
    assertStatus(ownInvoice, 200, 'patient own invoice');
    const ownReceipt = await patient.get(`/patient/invoices/${invoiceId}/receipt`);
    assertStatus(ownReceipt, 200, 'patient own receipt');
    const otherInvoice = await patient.get('/patient/invoices/2');
    assertStatus(otherInvoice, 302, 'patient other invoice');
    assert(otherInvoice.location === '/patient/invoices', `Other invoice redirect was ${otherInvoice.location}`);
    const notifications = await patient.get('/patient/notifications');
    assertStatus(notifications, 200, 'patient notifications');
  });

  let tempUser;
  await record('Administrator creates and deactivates a staff account', async () => {
    const email = `qa.reception.${Date.now()}@nabd.clinic`;
    const token = await admin.token();
    const created = await admin.post('/admin/users', {
      _csrf: token,
      full_name: 'QA Test Receptionist',
      email,
      phone: '+201099998888',
      role: 'receptionist',
      password: 'TestPass123',
      confirmPassword: 'TestPass123',
      is_active: '1'
    });
    assertStatus(created, 302, 'create staff account');
    tempUser = one('SELECT * FROM Users WHERE email = ?', [email]);
    assert(tempUser && tempUser.role === 'receptionist', 'Created staff account was not stored');

    const tempClient = new Client('temp staff', email, 'TestPass123');
    await tempClient.login();
    assertStatus(await tempClient.get('/receptionist'), 200, 'new staff dashboard');

    const toggled = await admin.post(`/admin/users/${tempUser.user_id}/toggle`, { _csrf: token });
    assertStatus(toggled, 302, 'deactivate staff account');
    const inactive = one('SELECT * FROM Users WHERE user_id = ?', [tempUser.user_id]);
    assert(inactive.is_active === 0, 'Staff account was not deactivated');

    const blocked = new Client('inactive staff', email, 'TestPass123');
    await blocked.loginExpect(403, 'deactivated');
  });

  await record('Logout destroys the authenticated session', async () => {
    const token = await patient.token();
    const logout = await patient.post('/auth/logout', { _csrf: token });
    assertStatus(logout, 302, 'logout');
    const protectedPage = await patient.get('/patient');
    assertStatus(protectedPage, 302, 'patient page after logout');
    assert(protectedPage.location === '/auth/login', `Logout redirect was ${protectedPage.location}`);
  });
}

async function cleanupUploads() {
  for (const attachmentPath of uploadedFiles) {
    try {
      const filename = path.basename(attachmentPath);
      fs.rmSync(path.join(uploadRoot, filename), { force: true });
    } catch (_) {
      // Best-effort test cleanup only.
    }
  }
  uploadedFiles = [];
}

async function finish() {
  if (db) {
    try { db.close(); } catch (_) { /* ignore */ }
    db = null;
  }
  await stopServer();
  await cleanupUploads();
  cleanupDatabaseFiles();
}

(async () => {
  let exitCode = 0;
  try {
    await main();
  } catch (error) {
    exitCode = 1;
    console.error('\nSuite crashed before all tests ran:');
    console.error(error.stack || error.message);
  } finally {
    await finish();
  }

  const passed = results.filter(result => result.passed).length;
  const failed = results.filter(result => !result.passed).length;
  console.log('\n' + '-'.repeat(72));
  console.log(`Tests: ${results.length} | Passed: ${passed} | Failed: ${failed}`);
  console.log('-'.repeat(72));
  if (failed) {
    console.log('\nFailed tests:');
    results.filter(result => !result.passed).forEach(result => {
      console.log(`- ${result.name}: ${result.error}`);
    });
    exitCode = 1;
  }
  process.exitCode = exitCode;
})();
