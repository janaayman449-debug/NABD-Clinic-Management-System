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
const { phraseTranslator, formatDate, formatNumber, formatCurrency } = require('../middleware/i18n');

const projectRoot = path.join(__dirname, '..');
const tmpDir = path.join(__dirname, '.tmp');
const dbPath = path.join(tmpDir, 'integration-clinic.db');
const uploadRoot = path.join(projectRoot, 'storage', 'medical');

let baseUrl = '';
let server = null;
let db = null;
let uploadedFiles = [];
let serverStderr = '';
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
  if (process.env.DEBUG_TESTS === '1' && response.status !== expected) {
    console.log(`\n--- ${label} unexpected ${response.status} excerpt ---\n${String(response.text || '').slice(0, 12000)}\n--- end excerpt ---\n`);
  }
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

const ENGLISH_UI_TERMS = [
  'Dashboard', 'Appointments', 'Patients', 'Doctors', 'Medical Records', 'Invoices',
  'Payments', 'Reports', 'Notifications', 'Settings', 'Profile', 'Sign in', 'Sign out',
  'Search', 'Save changes', 'Book appointment', 'Reschedule', 'Generate invoice',
  'Print receipt', 'No records', 'No upcoming', 'Subtotal', 'Discount', 'Status',
  'Upcoming', 'Completed', 'Cancelled', 'Scheduled', 'Pending', 'Paid', 'Unpaid',
  'Active', 'Inactive', 'Receptionist', 'Billing', 'Role', 'Gender', 'Backup',
  'Restore', 'Validate', 'Download', 'Export', 'Filter', 'Previous', 'Next', 'Showing',
  'results', 'Actions', 'Details', 'Overview', 'Welcome back', 'Forgot password',
  'Email address', 'Remember me'
];

function visibleText(html) {
  return String(html || '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-zA-Z#0-9]+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sameSiteLinks(html) {
  const links = [];
  const pattern = /<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi;
  let match;
  while ((match = pattern.exec(String(html || '')))) {
    const href = match[1].replace(/&amp;/g, '&').trim();
    if (!href || href.startsWith('#') || href.startsWith('//')) continue;
    if (!href.startsWith('/')) continue;
    const pathOnly = href.split('#')[0];
    if (!pathOnly || pathOnly === '/') continue;
    links.push(pathOnly);
  }
  return links;
}

function isCrawlableArabicPath(urlPath) {
  if (!urlPath.startsWith('/') || urlPath.startsWith('//')) return false;
  if (urlPath.startsWith('/language/') || urlPath.startsWith('/api/') || urlPath.startsWith('/auth/')) return false;
  if (/\.(css|js|mjs|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|eot|pdf|csv)(\?|$)/i.test(urlPath)) return false;
  if (/\/(download|attachment)(\/|\?|$)/i.test(urlPath)) return false;
  return true;
}

function findEnglishUiText(html) {
  const text = visibleText(html)
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ');
  const hits = [];
  for (const term of ENGLISH_UI_TERMS) {
    const pattern = new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    const match = pattern.exec(text);
    if (!match) continue;
    const start = Math.max(0, match.index - 50);
    const excerpt = text.slice(start, match.index + term.length + 70);
    // Demo user names, free-text appointment reasons, QA notes and the literal
    // RESTORE confirmation word are data, not untranslated interface copy.
    if (/\bQA Test Receptionist\b|\bQA booking B for billing\b|\bQA billing note\b|\bRESTORE\b|\b(?:Admin|Doctor|Reception|Billing|Patient)@123\b/.test(excerpt)) continue;
    hits.push({ term, excerpt });
  }
  return hits;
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
    let body;
    if (values instanceof FormData || values instanceof URLSearchParams) {
      body = values;
    } else {
      body = new URLSearchParams();
      Object.entries(values || {}).forEach(([key, value]) => {
        if (Array.isArray(value)) value.forEach(item => body.append(key, item == null ? '' : item));
        else body.append(key, value == null ? '' : value);
      });
    }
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
        DISABLE_SCHEDULERS: '1',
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
      serverStderr += chunk.toString();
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

  await record('Login throttle blocks after 5 failed attempts', async () => {
    const throttled = new Client('throttle', `nobody.${Date.now()}@nabd.clinic`, 'WrongPass123');
    const page = await throttled.get('/auth/login');
    const token = parseCsrf(page.text);
    let last;
    for (let attempt = 1; attempt <= 6; attempt += 1) {
      last = await throttled.post('/auth/login', {
        email: throttled.email,
        password: throttled.password,
        _csrf: token
      });
      if (attempt <= 5) assertStatus(last, 401, `failed login ${attempt}`);
    }
    assertStatus(last, 429, '6th failed login');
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

  let registrationClient;
  await record('Public patient registration creates linked user and patient records', async () => {
    registrationClient = new Client('self-register');
    const page = await registrationClient.get('/auth/register');
    assertStatus(page, 200, 'registration page');
    const token = parseCsrf(page.text);
    const stamp = Date.now();
    const nationalId = `9${String(stamp).padStart(13, '0')}`.slice(0, 14);
    const email = `qa.self.${stamp}@example.com`;
    const response = await registrationClient.post('/auth/register', {
      _csrf: token,
      full_name: 'QA Self Registered Patient',
      email,
      phone: `+2011${String(stamp).slice(-8)}`,
      date_of_birth: '1998-04-12',
      gender: 'Female',
      national_id: nationalId,
      address: 'QA self registration address',
      password: 'Patient@123',
      confirmPassword: 'Patient@123',
      terms: 'on'
    });
    assertStatus(response, 302, 'public registration');
    assert(response.location.startsWith('/auth/login'), `Registration redirected to ${response.location}`);
    const user = one('SELECT * FROM Users WHERE email = ?', [email]);
    assert(user && user.role === 'patient', 'Self-registered user was not created');
    const patientRow = one('SELECT * FROM Patients WHERE user_id = ?', [user.user_id]);
    assert(patientRow && patientRow.national_id === nationalId, 'Self-registered patient was not linked');
    assert(patientRow.registration_source === 'self', 'Registration source was not recorded');
    registrationClient.email = email;
    registrationClient.password = 'Patient@123';
    await registrationClient.login();
    assertStatus(await registrationClient.get('/patient'), 200, 'self-registered patient dashboard');
  });

  await record('Password reset uses a hashed single-use token and can be completed', async () => {
    const email = registrationClient.email;
    const userBefore = one('SELECT * FROM Users WHERE email = ?', [email]);
    const guest = new Client('reset guest');
    const page = await guest.get('/auth/forgot-password');
    const token = parseCsrf(page.text);
    const response = await guest.post('/auth/forgot-password', { _csrf: token, email });
    assertStatus(response, 200, 'forgot password response');
    assertIncludes(response.text, 'Development demo', 'demo reset link label');
    const match = response.text.match(/\/auth\/reset-password\/([a-f0-9]{64})/);
    assert(match, 'Demo reset link was not rendered');
    const rawToken = match[1];
    const crypto = require('crypto');
    const digest = crypto.createHash('sha256').update(rawToken).digest('hex');
    const userAfter = one('SELECT * FROM Users WHERE user_id = ?', [userBefore.user_id]);
    assert(userAfter.reset_token === digest, 'Reset token was not stored as a SHA-256 digest');
    assert(userAfter.reset_token !== rawToken, 'Raw reset token was stored in the database');
    const resetPage = await guest.get(`/auth/reset-password/${rawToken}`);
    assertStatus(resetPage, 200, 'reset password page');
    const resetToken = parseCsrf(resetPage.text);
    const completed = await guest.post('/auth/reset-password', {
      _csrf: resetToken,
      token: rawToken,
      password: 'NewPatient@123',
      confirmPassword: 'NewPatient@123'
    });
    assertStatus(completed, 302, 'complete password reset');
    const consumed = one('SELECT * FROM Users WHERE user_id = ?', [userBefore.user_id]);
    assert(!consumed.reset_token && consumed.reset_token_used_at, 'Reset token was not consumed');
    const reused = await guest.get(`/auth/reset-password/${rawToken}`);
    assertStatus(reused, 400, 'reusing a consumed reset token');
    const relogin = new Client('reset login', email, 'NewPatient@123');
    await relogin.login();
    assertStatus(await relogin.get('/patient'), 200, 'login with reset password');
  });

  await record('Invoice line items, tax and an insurance claim are calculated from the database', async () => {
    const slots = await findSlots(receptionist, 1, 18, 1);
    const receptionToken = await receptionist.token();
    const booked = await receptionist.post('/appointments', {
      _csrf: receptionToken,
      patient_id: '1',
      doctor_id: '1',
      appointment_date: slots.date,
      appointment_time: slots.slots[0],
      reason: 'QA tax and claim appointment'
    });
    const taxAppointmentId = idFromLocation(booked, '/appointments', 'tax appointment booking');
    const doctorToken = await doctor.token();
    const completed = await doctor.post(`/doctor/appointments/${taxAppointmentId}/complete`, { _csrf: doctorToken });
    assertStatus(completed, 302, 'complete tax appointment');

    const billingToken = await billing.token();
    const generated = await billing.post('/billing/invoices', {
      _csrf: billingToken,
      appointment_id: String(taxAppointmentId),
      discount_amount: '0',
      insurance_id: '1',
      tax_rate: '10',
      item_description: ['Procedure fee', 'Medication'],
      item_quantity: ['2', '1'],
      item_unit_price: ['100', '50'],
      item_tax_rate: ['10', '0']
    });
    const taxInvoiceId = idFromLocation(generated, '/billing/invoices', 'invoice with line items');
    const invoice = one('SELECT * FROM Invoices WHERE invoice_id = ?', [taxInvoiceId]);
    assert(Number(invoice.subtotal) === 250, `Subtotal was ${invoice.subtotal}, expected 250`);
    assert(Number(invoice.tax_amount) === 25, `Tax was ${invoice.tax_amount}, expected 25`);
    assert(Number(invoice.total_amount) === 275, `Total was ${invoice.total_amount}, expected 275`);
    assert(Number(invoice.insurance_amount) === 220, `Insurance was ${invoice.insurance_amount}, expected 220`);
    assert(Number(invoice.payable_amount) === 55, `Payable was ${invoice.payable_amount}, expected 55`);
    const items = all('SELECT * FROM InvoiceItems WHERE invoice_id = ? ORDER BY item_id', [taxInvoiceId]);
    assert(items.length === 2, `Expected 2 invoice items, found ${items.length}`);
    const claim = one('SELECT * FROM InsuranceClaims WHERE invoice_id = ?', [taxInvoiceId]);
    assert(claim && Number(claim.amount) === 220, 'Insurance claim was not created with the covered amount');
    assert(claim.status === 'Submitted', `Claim status was ${claim.status}`);

    const invoicePage = await billing.get(`/billing/invoices/${taxInvoiceId}`);
    assertIncludes(invoicePage.text, invoice.invoice_number, 'invoice detail number');
    assertIncludes(invoicePage.text, claim.claim_number, 'invoice claim number');
    assertIncludes(invoicePage.text, 'Procedure fee', 'invoice line item');

    const claimsPage = await billing.get('/billing/claims');
    assertStatus(claimsPage, 200, 'claims list');
    assertIncludes(claimsPage.text, claim.claim_number, 'claims list claim');
    const updatedClaim = await billing.post(`/billing/claims/${claim.claim_id}/status`, {
      _csrf: billingToken,
      status: 'Approved',
      notes: 'QA claim approval'
    });
    assertStatus(updatedClaim, 302, 'update claim status');
    const approved = one('SELECT * FROM InsuranceClaims WHERE claim_id = ?', [claim.claim_id]);
    assert(approved.status === 'Approved', `Claim status after update was ${approved.status}`);
  });

  await record('Receipt CSV download contains totals and payment rows', async () => {
    const response = await billing.get(`/billing/invoices/${invoiceId}/receipt.csv`);
    assertStatus(response, 200, 'receipt CSV');
    assert(String(response.headers.get('content-type') || '').includes('text/csv'), 'Receipt CSV content type is wrong');
    assertIncludes(response.text, invoiceRow.invoice_number, 'CSV invoice number');
    assertIncludes(response.text, 'Subtotal', 'CSV subtotal row');
    assertIncludes(response.text, 'Payment date', 'CSV payment header');
  });

  await record('Administrator manages branches with an audited creation', async () => {
    const token = await admin.token();
    const page = await admin.get('/admin/branches');
    assertStatus(page, 200, 'branches page');
    const code = `QA${String(Date.now()).slice(-6)}`;
    const created = await admin.post('/admin/branches', {
      _csrf: token,
      name: 'QA Test Branch',
      code,
      address: 'QA branch address',
      phone: '+20255550000',
      email: 'qa.branch@nabd.clinic',
      is_active: '1'
    });
    assertStatus(created, 302, 'create branch');
    const branch = one('SELECT * FROM Branches WHERE code = ?', [code]);
    assert(branch && branch.name === 'QA Test Branch', 'Branch was not stored');
    const audit = one(
      "SELECT * FROM ActivityLogs WHERE action = 'BRANCH_CREATED' AND entity_id = ? ORDER BY log_id DESC LIMIT 1",
      [branch.branch_id]
    );
    assert(audit, 'Branch creation was not written to the activity log');
  });

  await record('Reports render for their allowed roles and export CSV', async () => {
    const rolePages = [
      [admin, '/reports'],
      [billing, '/reports/revenue'],
      [receptionist, '/reports/appointments'],
      [doctor, '/reports/doctors']
    ];
    for (const [client, reportPath] of rolePages) {
      assertStatus(await client.get(reportPath), 200, `${client.label} ${reportPath}`);
    }
    const csv = await billing.get('/reports/revenue.csv');
    assertStatus(csv, 200, 'revenue CSV');
    assert(String(csv.headers.get('content-type') || '').includes('text/csv'), 'Revenue CSV content type is wrong');
    const forbidden = await patient.get('/reports/appointments');
    assertStatus(forbidden, 403, 'patient report access');
  });

  await record('Arabic language switch sets RTL and persists in the session', async () => {
    const guest = new Client('arabic guest');
    const switched = await guest.get('/language/ar');
    assertStatus(switched, 302, 'language switch');
    const login = await guest.get('/auth/login');
    assertStatus(login, 200, 'Arabic login page');
    assertIncludes(login.text, 'dir="rtl"', 'RTL direction');
    assertIncludes(login.text, 'تسجيل الدخول', 'Arabic sign-in label');
    await guest.get('/language/en');
    const english = await guest.get('/auth/login');
    assertIncludes(english.text, 'dir="ltr"', 'LTR direction after switching back');
  });

  await record('All five roles render Arabic RTL pages without missing catalog phrases', async () => {
    const rolePages = [
      [admin, ['/admin', '/admin/users', '/admin/activity', '/admin/branches', '/admin/backups', '/reports', '/reports/print']],
      [receptionist, ['/receptionist', '/patients', '/appointments', '/appointments/new', '/reports/appointments']],
      [doctor, ['/doctor', '/doctor/appointments', '/doctor/schedule', '/doctor/patients', '/doctor/records', '/reports/doctors']],
      [billing, ['/billing', '/billing/invoices', '/billing/invoices/generate', '/billing/claims', '/billing/payments', '/reports/revenue']],
      [patient, ['/patient', '/patient/appointments', '/patient/appointments/book', '/patient/records', '/patient/invoices', '/patient/notifications', '/profile']]
    ];

    const englishUiHits = [];
    for (const [client, pages] of rolePages) {
      const switched = await client.get('/language/ar');
      assertStatus(switched, 302, `${client.label} Arabic switch`);
      for (const pagePath of pages) {
        const page = await client.get(pagePath);
        assertStatus(page, 200, `${client.label} Arabic ${pagePath}`);
        assertIncludes(page.text, 'dir="rtl"', `${client.label} ${pagePath} RTL`);
        assertIncludes(page.text, 'lang="ar-EG"', `${client.label} ${pagePath} Arabic lang`);
        assertIncludes(page.text, 'window.NABD_I18N', `${client.label} ${pagePath} client i18n payload`);
        assertIncludes(page.text, '"numberLocale":"ar-EG-u-nu-latn"', `${client.label} ${pagePath} Arabic number locale`);
        assertIncludes(page.text, 'bootstrap.rtl.min.css', `${client.label} ${pagePath} RTL Bootstrap`);
        if (pagePath === '/admin/users') {
          fs.writeFileSync(path.join(tmpDir, 'ar-admin-users.html'), page.text, 'utf8');
          assert(/<bdi>[^<]*@[^<]*<\/bdi>/.test(page.text), 'Arabic users page should isolate email addresses');
          assert(/<bdi>[^<]*\+?[\d][^<]*<\/bdi>/.test(page.text), 'Arabic users page should isolate phone numbers');
        }
        for (const hit of findEnglishUiText(page.text)) {
          englishUiHits.push({ role: client.label, page: pagePath, ...hit });
        }
      }
      await client.get('/language/en');
    }
    fs.writeFileSync(
      path.join(tmpDir, 'arabic-english-ui-hits.json'),
      JSON.stringify(englishUiHits, null, 2),
      'utf8'
    );
    if (englishUiHits.length) {
      console.log(`      Arabic pages still contain ${englishUiHits.length} known English UI term(s); see tests/.tmp/arabic-english-ui-hits.json`);
    }

    const warnings = serverStderr
      .split(/\r?\n/)
      .filter(line => line.includes('[i18n] Missing Arabic phrase'));
    assert(warnings.length === 0, `Missing Arabic phrase warnings:\n${warnings.join('\n')}`);
    serverStderr = '';
  });

  await record('Every linked Arabic page renders RTL without missing catalog phrases', async () => {
    serverStderr = '';
    const crawlReport = {};
    const englishUiHits = [];
    for (const client of [admin, receptionist, doctor, billing, patient]) {
      assertStatus(await client.get('/language/ar'), 302, `${client.label} crawl Arabic switch`);
      const queue = ['/'];
      const seen = new Set();
      const visited = [];
      while (queue.length && visited.length < 300) {
        const pagePath = queue.shift();
        if (seen.has(pagePath)) continue;
        seen.add(pagePath);
        if (!isCrawlableArabicPath(pagePath)) continue;
        const page = await client.get(pagePath);
        if ([301, 302, 303, 307, 308].includes(page.status)) {
          const location = page.location || '';
          if (location.startsWith('/') && isCrawlableArabicPath(location) && !seen.has(location)) {
            queue.push(location);
          }
          continue;
        }
        // Some shared patient views expose links to modules the current role
        // cannot open. Authorization is outside this localization audit.
        if (page.status === 403 || page.status === 404) continue;
        if (page.status >= 500) {
          const safeName = pagePath.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
          fs.writeFileSync(path.join(tmpDir, `crawl-error-${client.label.replace(/[^a-z0-9]+/gi, '-')}-${safeName}.html`), page.text, 'utf8');
          fs.writeFileSync(path.join(tmpDir, 'crawl-error-server.log'), serverStderr, 'utf8');
        }
        assert(page.status === 200, `${client.label} Arabic crawl ${pagePath} expected 200, got ${page.status}`);
        visited.push(pagePath);
        assertIncludes(page.text, 'dir="rtl"', `${client.label} ${pagePath} crawl RTL`);
        assertIncludes(page.text, 'lang="ar-EG"', `${client.label} ${pagePath} crawl Arabic lang`);
        assertIncludes(page.text, 'window.NABD_I18N', `${client.label} ${pagePath} crawl client payload`);
        for (const hit of findEnglishUiText(page.text)) {
          englishUiHits.push({ role: client.label, page: pagePath, ...hit });
        }
        for (const href of sameSiteLinks(page.text)) {
          if (!seen.has(href)) queue.push(href);
        }
      }
      crawlReport[client.label] = visited;
      assert(visited.length > 0, `${client.label} Arabic crawl visited no pages`);
      await client.get('/language/en');
    }
    fs.writeFileSync(
      path.join(tmpDir, 'arabic-crawl-report.json'),
      JSON.stringify(crawlReport, null, 2),
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDir, 'arabic-crawl-english-ui-hits.json'),
      JSON.stringify(englishUiHits, null, 2),
      'utf8'
    );
    assert(englishUiHits.length === 0, `Arabic crawl found English UI copy: ${JSON.stringify(englishUiHits.slice(0, 3))}`);
    const warnings = serverStderr
      .split(/\r?\n/)
      .filter(line => line.includes('[i18n] Missing Arabic phrase'));
    assert(warnings.length === 0, `Arabic crawl missing phrases:\n${warnings.join('\n')}`);
    serverStderr = '';
  });

  await record('Arabic public, authentication and error pages render RTL', async () => {
    serverStderr = '';
    const guest = new Client('Arabic public guest');
    assertStatus(await guest.get('/language/ar'), 302, 'Arabic public language switch');
    const pages = [
      ['/', 200],
      ['/doctors', 200],
      ['/auth/login', 200],
      ['/auth/register', 200],
      ['/auth/forgot-password', 200],
      ['/auth/reset-password/not-a-real-token', 400],
      ['/this-page-does-not-exist', 404]
    ];
    const hits = [];
    for (const [pagePath, expectedStatus] of pages) {
      const page = await guest.get(pagePath);
      assertStatus(page, expectedStatus, `Arabic public ${pagePath}`);
      assertIncludes(page.text, 'dir="rtl"', `Arabic public ${pagePath} RTL`);
      assertIncludes(page.text, 'lang="ar-EG"', `Arabic public ${pagePath} Arabic lang`);
      assertIncludes(page.text, 'window.NABD_I18N', `Arabic public ${pagePath} client payload`);
      for (const hit of findEnglishUiText(page.text)) hits.push({ page: pagePath, ...hit });
    }
    assert(hits.length === 0, `Arabic public English UI copy: ${JSON.stringify(hits.slice(0, 3))}`);
    const warnings = serverStderr
      .split(/\r?\n/)
      .filter(line => line.includes('[i18n] Missing Arabic phrase'));
    assert(warnings.length === 0, `Arabic public missing phrases:\n${warnings.join('\n')}`);
    serverStderr = '';
  });

  await record('Arabic authorization error page renders RTL', async () => {
    serverStderr = '';
    assertStatus(await patient.get('/language/ar'), 302, 'Arabic forbidden page language switch');
    const page = await patient.get('/admin');
    assertStatus(page, 403, 'Arabic forbidden page');
    assertIncludes(page.text, 'dir="rtl"', 'Arabic forbidden page RTL');
    assertIncludes(page.text, 'lang="ar-EG"', 'Arabic forbidden page Arabic lang');
    assertIncludes(page.text, 'window.NABD_I18N', 'Arabic forbidden page client payload');
    const hits = findEnglishUiText(page.text);
    assert(hits.length === 0, `Arabic forbidden page English UI copy: ${JSON.stringify(hits.slice(0, 3))}`);
    const warnings = serverStderr
      .split(/\r?\n/)
      .filter(line => line.includes('[i18n] Missing Arabic phrase'));
    assert(warnings.length === 0, `Arabic forbidden page missing phrases:\n${warnings.join('\n')}`);
    await patient.get('/language/en');
    serverStderr = '';
  });

  await record('All five roles render English LTR pages', async () => {
    for (const client of [admin, receptionist, doctor, billing, patient]) {
      await client.get('/language/en');
    }
    const rolePages = [
      [admin, ['/admin', '/admin/users', '/admin/activity', '/reports', '/reports/print']],
      [receptionist, ['/receptionist', '/patients', '/appointments']],
      [doctor, ['/doctor', '/doctor/appointments', '/doctor/schedule', '/reports/doctors']],
      [billing, ['/billing', '/billing/invoices', '/billing/payments', '/reports/revenue']],
      [patient, ['/patient', '/patient/appointments', '/patient/records', '/patient/invoices', '/profile']]
    ];
    for (const [client, pages] of rolePages) {
      for (const pagePath of pages) {
        const page = await client.get(pagePath);
        assertStatus(page, 200, `${client.label} English ${pagePath}`);
        assertIncludes(page.text, 'dir="ltr"', `${client.label} ${pagePath} LTR`);
        assertIncludes(page.text, 'lang="en-GB"', `${client.label} ${pagePath} English lang`);
        assertIncludes(page.text, '"lang":"en"', `${client.label} ${pagePath} client English language`);
        assertIncludes(page.text, '"numberLocale":"en-GB"', `${client.label} ${pagePath} English number locale`);
        assertIncludes(page.text, 'bootstrap.min.css', `${client.label} ${pagePath} LTR Bootstrap`);
      }
    }
  });

  await record('Arabic language choice survives refresh, login and logout', async () => {
    const guest = new Client('arabic persistence guest');
    assertStatus(await guest.get('/language/ar'), 302, 'persistence language switch');

    const firstLogin = await guest.get('/auth/login');
    assertStatus(firstLogin, 200, 'persistence login page');
    assertIncludes(firstLogin.text, 'dir="rtl"', 'persistence initial RTL');
    assertIncludes(firstLogin.text, 'تسجيل الدخول', 'persistence Arabic sign-in');

    const refreshedLogin = await guest.get('/auth/login');
    assertIncludes(refreshedLogin.text, 'dir="rtl"', 'persistence refresh RTL');

    guest.email = 'sarah.ahmed@example.com';
    guest.password = 'Patient@123';
    const token = parseCsrf(refreshedLogin.text);
    assert(token, 'persistence login CSRF token');
    const login = await guest.post('/auth/login', {
      email: guest.email,
      password: guest.password,
      _csrf: token
    });
    assertStatus(login, 302, 'persistence patient login');

    const dashboard = await guest.get('/patient');
    assertStatus(dashboard, 200, 'persistence patient dashboard');
    assertIncludes(dashboard.text, 'dir="rtl"', 'persistence dashboard RTL');
    assertIncludes(dashboard.text, 'lang="ar-EG"', 'persistence dashboard lang');
    assertIncludes(dashboard.text, '"lang":"ar"', 'persistence client language');
    assert(/[\u0600-\u06FF]/.test(dashboard.text), 'persistence dashboard has Arabic text');

    const refreshedDashboard = await guest.get('/patient');
    assertIncludes(refreshedDashboard.text, 'dir="rtl"', 'persistence dashboard refresh RTL');

    const profile = await guest.get('/profile');
    const logoutToken = parseCsrf(profile.text);
    assert(logoutToken, 'persistence logout CSRF token');
    assertStatus(await guest.post('/auth/logout', { _csrf: logoutToken }), 302, 'persistence logout');

    const afterLogout = await guest.get('/auth/login?logout=1');
    assertStatus(afterLogout, 200, 'persistence login page after logout');
    assertIncludes(afterLogout.text, 'dir="rtl"', 'persistence logout keeps RTL');
    assertIncludes(afterLogout.text, 'تسجيل الدخول', 'persistence logout keeps Arabic');
    await guest.get('/language/en');
  });

  await record('Arabic form validation and flash messages are translated', async () => {
    const englishToken = await admin.token();
    assertStatus(await admin.get('/language/ar'), 302, 'validation Arabic switch');
    const form = await admin.get('/admin/users/new');
    assertStatus(form, 200, 'Arabic user form');
    const formToken = parseCsrf(form.text);
    const invalid = await admin.post('/admin/users', {
      _csrf: formToken,
      full_name: '',
      email: '',
      role: 'receptionist',
      password: '',
      confirmPassword: ''
    });
    assertStatus(invalid, 422, 'Arabic invalid user form');
    assertIncludes(invalid.text, 'dir="rtl"', 'Arabic validation RTL');
    assertIncludes(invalid.text, 'أدخل الاسم الكامل.', 'Arabic full-name error');
    assertIncludes(invalid.text, 'هذا الحقل مطلوب.', 'Arabic required-field error');

    const invalidGuest = new Client('arabic invalid login');
    assertStatus(await invalidGuest.get('/language/ar'), 302, 'Arabic invalid-login switch');
    const loginPage = await invalidGuest.get('/auth/login');
    assertStatus(loginPage, 200, 'Arabic login page');
    const loginToken = parseCsrf(loginPage.text);
    const badLogin = await invalidGuest.post('/auth/login', {
      _csrf: loginToken,
      email: 'wrong.user@example.com',
      password: 'WrongPass123'
    });
    assertStatus(badLogin, 401, 'Arabic invalid login');
    assertIncludes(badLogin.text, 'البريد الإلكتروني أو كلمة المرور غير صحيحة. يرجى المحاولة مرة أخرى.', 'Arabic sign-in error');
    assertIncludes(badLogin.text, 'dir="rtl"', 'Arabic sign-in error RTL');

    await admin.get('/language/en');
    // Keep the original CSRF token valid for later tests that use the same client.
    if (englishToken) admin.csrf = englishToken;
  });

  await record('Locale-aware formatting keeps Latin digits and Arabic month and currency labels', async () => {
    const arabicDate = formatDate('2026-12-21', 'ar');
    assertIncludes(arabicDate, 'ديسمبر', 'Arabic month name');
    assert(/\d/.test(arabicDate), 'Arabic date should keep Latin digits');
    const arabicNumber = formatNumber(1234.5, 'ar');
    assertIncludes(arabicNumber, '1,234.5', 'Arabic number formatting');
    const arabicMoney = formatCurrency(1234.5, 'ar');
    assertIncludes(arabicMoney, '1,234.50', 'Arabic currency amount');
    assertIncludes(arabicMoney, 'EGP', 'Arabic currency code');
    assertIncludes(formatDate('2026-12-21', 'en'), 'Dec', 'English month name');
    assertIncludes(formatNumber(1234.5, 'en'), '1,234.5', 'English number formatting');
  });

  await record('Arabic backend patterns translate dynamic validation and notification messages', async () => {
    const tr = phraseTranslator('ar');
    const cases = [
      ['Monday: enter valid start and end times.', 'الاثنين: أدخل أوقات بدء وانتهاء صالحة.'],
      ['Tuesday: the working window must be at least 30 minutes.', 'الثلاثاء: يجب أن تكون فترة العمل 30 دقيقة على الأقل.'],
      ['Prescription 1: medication is required.', 'الوصفة 1: الدواء مطلوب.'],
      ['Backup failed integrity validation: checksum mismatch', 'فشل التحقق من سلامة النسخة الاحتياطية'],
      ['The invoice already has payments of 100.00. The new payable amount cannot be lower.', 'الفاتورة لديها مدفوعات بقيمة'],
      ['Invalid Email recipient address.', 'عنوان البريد الإلكتروني للمستلم غير صالح.'],
      ['Email gateway unavailable (simulated failure).', 'بوابة البريد الإلكتروني غير متاحة (فشل محاكى).'],
      ['Claim CLM-2026-0001 marked Approved', 'تم تعليم المطالبة'],
      ['Created Receptionist account for QA Test Receptionist', 'تم إنشاء حساب'],
      ['Reception registered patient Nada Samir', 'سجّل الاستقبال المريض'],
      ['Cash payment of EGP 100.00 received', 'تم استلام دفعة نقدًا'],
      ['Completed visit for Sarah Ahmed', 'تم إكمال زيارة'],
      ['Invoice INV generated for a completed visit', 'تم إنشاء الفاتورة'],
      ['Password reset requested; email status: not_configured.', 'حالة البريد الإلكتروني: غير مهيأ'],
      ['Hello Ahmed Fathy, your appointment with Dr. Nour Salem is confirmed. — NABD Clinic', 'تم تأكيد موعدك']
    ];
    for (const [source, expected] of cases) {
      const translated = tr(source);
      assertIncludes(translated, expected, `Arabic pattern ${source}`);
    }
    assert(tr('Monday: enter valid start and end times.').includes('الاثنين'), 'Arabic day name is missing');
    assert(phraseTranslator('en')('Monday: enter valid start and end times.') === 'Monday: enter valid start and end times.', 'English pattern output changed');
  });

  await record('Administrator can create and validate a database backup', async () => {
    const token = await admin.token();
    const created = await admin.post('/admin/backups', { _csrf: token, notes: 'QA automated backup' });
    assertStatus(created, 302, 'create backup');
    const backup = one('SELECT * FROM Backups ORDER BY backup_id DESC LIMIT 1');
    assert(backup && backup.filename, 'Backup record was not created');
    assert(backup.integrity_status === 'ok', `Backup integrity status was ${backup.integrity_status}`);
    assert(/^[a-f0-9]{64}$/.test(String(backup.checksum_sha256 || '')), 'Backup checksum is missing');
    const validated = await admin.post(`/admin/backups/${backup.backup_id}/validate`, { _csrf: token });
    assertStatus(validated, 302, 'validate backup');
    const downloaded = await admin.get(`/admin/backups/${backup.backup_id}/download`);
    assertStatus(downloaded, 200, 'download backup');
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
