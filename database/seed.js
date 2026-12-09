/**
 * Demo seed data for NABD Clinic.
 *
 * The seed only runs when the Users table is empty. It never removes or resets
 * existing clinic data, which protects any records created during a demo.
 */
const bcrypt = require('bcryptjs');
const { getDatabase } = require('../config/db');
const { toISODate, addDays, todayISO } = require('../utils/helpers');

const PASSWORDS = {
  admin: 'Admin@123',
  doctor: 'Doctor@123',
  receptionist: 'Reception@123',
  billing: 'Billing@123',
  patient: 'Patient@123'
};

function iso(offset) {
  return toISODate(addDays(new Date(), offset));
}

function seedIfEmpty() {
  if (process.env.SKIP_SEED === '1') return false;
  const db = getDatabase();
  const existing = db.prepare('SELECT COUNT(*) AS c FROM Users').get().c;
  if (existing > 0) return false;

  const seed = db.transaction(() => {
    const hash = password => bcrypt.hashSync(password, 10);

    const insertUser = db.prepare(
      `INSERT INTO Users (full_name, email, phone, password_hash, role, is_active, created_at)
       VALUES (@full_name, @email, @phone, @password_hash, @role, @is_active, @created_at)`
    );
    const insertPatient = db.prepare(
      `INSERT INTO Patients
       (user_id, full_name, date_of_birth, gender, contact_number, email, address,
        emergency_contact_name, emergency_contact_phone, date_registered, is_active)
       VALUES (@user_id, @full_name, @date_of_birth, @gender, @contact_number, @email, @address,
               @emergency_contact_name, @emergency_contact_phone, @date_registered, 1)`
    );
    const insertInsurance = db.prepare(
      `INSERT INTO Insurance
       (patient_id, provider_name, policy_number, member_id, coverage_type, coverage_percentage, expiry_date, is_active)
       VALUES (@patient_id, @provider_name, @policy_number, @member_id, @coverage_type, @coverage_percentage, @expiry_date, 1)`
    );
    const insertDoctor = db.prepare(
      `INSERT INTO Doctors
       (user_id, full_name, specialization, qualification, phone, email, consultation_fee, is_available, is_active)
       VALUES (@user_id, @full_name, @specialization, @qualification, @phone, @email, @consultation_fee, 1, 1)`
    );
    const insertSchedule = db.prepare(
      `INSERT INTO DoctorSchedules (doctor_id, day_of_week, start_time, end_time, is_available)
       VALUES (?, ?, ?, ?, 1)`
    );
    const insertAppointment = db.prepare(
      `INSERT INTO Appointments
       (patient_id, doctor_id, appointment_date, appointment_time, status, reason, created_by, created_at)
       VALUES (@patient_id, @doctor_id, @appointment_date, @appointment_time, @status, @reason, @created_by, @created_at)`
    );
    const insertRecord = db.prepare(
      `INSERT INTO MedicalRecords
       (patient_id, doctor_id, appointment_id, diagnosis, treatment_notes, created_at, updated_at)
       VALUES (@patient_id, @doctor_id, @appointment_id, @diagnosis, @treatment_notes, @created_at, @created_at)`
    );
    const insertPrescription = db.prepare(
      `INSERT INTO Prescriptions (record_id, medication, dosage, duration, instructions, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    const insertInvoice = db.prepare(
      `INSERT INTO Invoices
       (invoice_number, appointment_id, patient_id, doctor_id, insurance_id, total_amount,
        discount_amount, insurance_amount, payable_amount, status, notes, issue_date, created_at)
       VALUES (@invoice_number, @appointment_id, @patient_id, @doctor_id, @insurance_id, @total_amount,
               @discount_amount, @insurance_amount, @payable_amount, @status, @notes, @issue_date, @issue_date)`
    );
    const insertPayment = db.prepare(
      `INSERT INTO Payments
       (invoice_id, method, amount, payment_date, transaction_id, status, processed_by, notes)
       VALUES (@invoice_id, @method, @amount, @payment_date, @transaction_id, 'Completed', @processed_by, @notes)`
    );
    const insertNotification = db.prepare(
      `INSERT INTO Notifications
       (appointment_id, user_id, recipient_type, recipient_id, channel, recipient_address, message,
        status, retry_count, max_retries, sent_at, follow_up_required, error_message, created_at)
       VALUES (@appointment_id, @user_id, @recipient_type, @recipient_id, @channel, @recipient_address, @message,
               @status, @retry_count, @max_retries, @sent_at, @follow_up_required, @error_message, @created_at)`
    );
    const insertLog = db.prepare(
      `INSERT INTO ActivityLogs (user_id, action, entity_type, entity_id, description, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    const insertChange = db.prepare(
      `INSERT INTO RecordChangeRequests
       (record_id, requested_by, proposed_diagnosis, proposed_treatment_notes, status, created_at)
       VALUES (?, ?, ?, ?, 'Pending', ?)`
    );

    // ---------------- Users ----------------
    const adminId = insertUser.run({
      full_name: 'Basmala Mohamed',
      email: 'admin@nabd.clinic',
      phone: '+20 100 100 1000',
      password_hash: hash(PASSWORDS.admin),
      role: 'admin',
      is_active: 1,
      created_at: `${iso(-30)} 09:00:00`
    }).lastInsertRowid;

    const doctorUserIds = {};
    const doctorSeeds = [
      {
        key: 'hassan', name: 'Dr. Hassan Mostafa', email: 'dr.hassan@nabd.clinic',
        phone: '+20 100 200 3001', specialization: 'Cardiology',
        qualification: 'MD, FACC — Cairo University', fee: 500
      },
      {
        key: 'mona', name: 'Dr. Mona El-Sayed', email: 'dr.mona@nabd.clinic',
        phone: '+20 100 200 3002', specialization: 'Pediatrics',
        qualification: 'MD, Cairo University', fee: 350
      },
      {
        key: 'karim', name: 'Dr. Karim Adel', email: 'dr.karim@nabd.clinic',
        phone: '+20 100 200 3003', specialization: 'Orthopedics',
        qualification: 'MSc Orthopedic Surgery', fee: 450
      },
      {
        key: 'nour', name: 'Dr. Nour Salem', email: 'dr.nour@nabd.clinic',
        phone: '+20 100 200 3004', specialization: 'Dermatology',
        qualification: 'MD, Ain Shams University', fee: 300
      }
    ];
    doctorSeeds.forEach((doctor, index) => {
      doctorUserIds[doctor.key] = insertUser.run({
        full_name: doctor.name,
        email: doctor.email,
        phone: doctor.phone,
        password_hash: hash(PASSWORDS.doctor),
        role: 'doctor',
        is_active: 1,
        created_at: `${iso(-28 + index)} 10:00:00`
      }).lastInsertRowid;
    });

    const receptionId = insertUser.run({
      full_name: 'Habiba Karim',
      email: 'reception@nabd.clinic',
      phone: '+20 100 300 4001',
      password_hash: hash(PASSWORDS.receptionist),
      role: 'receptionist',
      is_active: 1,
      created_at: `${iso(-27)} 09:30:00`
    }).lastInsertRowid;

    const billingId = insertUser.run({
      full_name: 'Jana Ayman',
      email: 'billing@nabd.clinic',
      phone: '+20 100 400 5001',
      password_hash: hash(PASSWORDS.billing),
      role: 'billing',
      is_active: 1,
      created_at: `${iso(-27)} 09:45:00`
    }).lastInsertRowid;

    // An inactive account demonstrates account deactivation in the admin UI.
    insertUser.run({
      full_name: 'Samaa Ali',
      email: 'samaa.inactive@nabd.clinic',
      phone: '+20 100 500 6001',
      password_hash: hash('Inactive@123'),
      role: 'receptionist',
      is_active: 0,
      created_at: `${iso(-20)} 11:00:00`
    });

    // ---------------- Doctors ----------------
    const doctorIds = {};
    doctorSeeds.forEach(doctor => {
      doctorIds[doctor.key] = insertDoctor.run({
        user_id: doctorUserIds[doctor.key],
        full_name: doctor.name,
        specialization: doctor.specialization,
        qualification: doctor.qualification,
        phone: doctor.phone,
        email: doctor.email,
        consultation_fee: doctor.fee
      }).lastInsertRowid;
    });

    const workDays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    Object.values(doctorIds).forEach((doctorId, index) => {
      workDays.forEach((day, dayIndex) => {
        const weekend = day === 'Friday' || day === 'Saturday';
        const start = weekend ? '10:00' : (index % 2 === 0 ? '09:00' : '10:00');
        const end = weekend ? '14:00' : '17:00';
        insertSchedule.run(doctorId, day, start, end);
      });
    });

    // ---------------- Patients ----------------
    const patientSeeds = [
      {
        key: 'sarah', name: 'Sarah Ahmed', dob: '1991-04-12', gender: 'Female',
        phone: '+20 111 111 1111', email: 'sarah.ahmed@example.com',
        address: '12 Nile Street, Maadi, Cairo',
        emergencyName: 'Ahmed Hassan', emergencyPhone: '+20 111 111 1112',
        insurance: {
          provider: 'Misr Insurance', policy: 'MI-2026-00481', member: 'MI-77812',
          type: 'PPO', coverage: 80, expiry: iso(240)
        }
      },
      {
        key: 'omar', name: 'Omar Ali', dob: '1987-09-03', gender: 'Male',
        phone: '+20 122 222 2222', email: 'omar.ali@example.com',
        address: '8 El-Horreya Road, Heliopolis, Cairo',
        emergencyName: 'Mariam Ali', emergencyPhone: '+20 122 222 2223',
        insurance: null
      },
      {
        key: 'layla', name: 'Layla Mahmoud', dob: '1998-01-25', gender: 'Female',
        phone: '+20 133 333 3333', email: 'layla.mahmoud@example.com',
        address: '21 Gamaet El Dowal, Mohandessin, Giza',
        emergencyName: 'Mahmoud Fathy', emergencyPhone: '+20 133 333 3334',
        insurance: {
          provider: 'AXA Egypt', policy: 'AXA-2026-11209', member: 'AXA-99120',
          type: 'Gold', coverage: 60, expiry: iso(180)
        }
      },
      {
        key: 'youssef', name: 'Youssef Ibrahim', dob: '1979-11-19', gender: 'Male',
        phone: '+20 144 444 4444', email: 'youssef.ibrahim@example.com',
        address: '5 El Nasr Street, Nasr City, Cairo',
        emergencyName: 'Hana Ibrahim', emergencyPhone: '+20 144 444 4445',
        insurance: null
      },
      {
        key: 'mariam', name: 'Mariam Hassan', dob: '2001-06-08', gender: 'Female',
        phone: '+20 155 555 5555', email: 'mariam.hassan@example.com',
        address: '33 Syria Street, Mohandessin, Giza',
        emergencyName: 'Hassan Ali', emergencyPhone: '+20 155 555 5556',
        insurance: {
          provider: 'Misr Insurance', policy: 'MI-2026-00482', member: 'MI-77813',
          type: 'PPO', coverage: 70, expiry: iso(240)
        }
      },
      {
        key: 'ahmed', name: 'Ahmed Fathy', dob: '1965-02-14', gender: 'Male',
        phone: '+20 166 666 6666', email: null,
        address: '9 Tahrir Street, Dokki, Giza',
        emergencyName: 'Nadia Fathy', emergencyPhone: '+20 166 666 6667',
        insurance: null
      },
      {
        key: 'nada', name: 'Nada Samir', dob: '1995-08-30', gender: 'Female',
        phone: '+20 177 777 7777', email: 'nada.samir@example.com',
        address: '17 26th July Street, Zamalek, Cairo',
        emergencyName: 'Samir Adel', emergencyPhone: '+20 177 777 7778',
        insurance: null
      },
      {
        key: 'khaled', name: 'Khaled Adel', dob: '2015-03-11', gender: 'Male',
        phone: '+20 188 888 8888', email: 'khaled.parent@example.com',
        address: '4 Abbas El Akkad, Nasr City, Cairo',
        emergencyName: 'Adel Mostafa', emergencyPhone: '+20 188 888 8889',
        insurance: {
          provider: 'MetLife Egypt', policy: 'ML-2026-55671', member: 'ML-44320',
          type: 'Family', coverage: 50, expiry: iso(150)
        }
      }
    ];

    const patientIds = {};
    const patientUserIds = {};
    const insuranceIds = {};
    patientSeeds.forEach((patient, index) => {
      const userId = insertUser.run({
        full_name: patient.name,
        email: patient.email || `${patient.key}.patient@nabd.clinic`,
        phone: patient.phone,
        password_hash: hash(PASSWORDS.patient),
        role: 'patient',
        is_active: 1,
        created_at: `${iso(-24 + index)} 12:00:00`
      }).lastInsertRowid;
      patientUserIds[patient.key] = userId;
      patientIds[patient.key] = insertPatient.run({
        user_id: userId,
        full_name: patient.name,
        date_of_birth: patient.dob,
        gender: patient.gender,
        contact_number: patient.phone,
        email: patient.email,
        address: patient.address,
        emergency_contact_name: patient.emergencyName,
        emergency_contact_phone: patient.emergencyPhone,
        date_registered: `${iso(-24 + index)} 12:00:00`
      }).lastInsertRowid;
      if (patient.insurance) {
        insuranceIds[patient.key] = insertInsurance.run({
          patient_id: patientIds[patient.key],
          provider_name: patient.insurance.provider,
          policy_number: patient.insurance.policy,
          member_id: patient.insurance.member,
          coverage_type: patient.insurance.type,
          coverage_percentage: patient.insurance.coverage,
          expiry_date: patient.insurance.expiry
        }).lastInsertRowid;
      }
    });

    // ---------------- Appointments ----------------
    const appointmentSeeds = [
      // Today's schedule
      { key: 'todaySarah', patient: 'sarah', doctor: 'hassan', date: iso(0), time: '09:00', status: 'Scheduled', reason: 'Follow-up for blood pressure review' },
      { key: 'todayOmar', patient: 'omar', doctor: 'hassan', date: iso(0), time: '10:30', status: 'Scheduled', reason: 'Chest discomfort assessment' },
      { key: 'todayLayla', patient: 'layla', doctor: 'mona', date: iso(0), time: '11:00', status: 'Scheduled', reason: 'Recurring migraine' },
      { key: 'todayYoussef', patient: 'youssef', doctor: 'karim', date: iso(0), time: '14:00', status: 'Rescheduled', reason: 'Knee pain after exercise' },
      // Completed visits (billing can invoice)
      { key: 'completedSarah', patient: 'sarah', doctor: 'hassan', date: iso(-1), time: '09:30', status: 'Completed', reason: 'Hypertension follow-up' },
      { key: 'completedOmar', patient: 'omar', doctor: 'mona', date: iso(-3), time: '10:00', status: 'Completed', reason: 'Flu-like symptoms' },
      { key: 'completedLayla', patient: 'layla', doctor: 'karim', date: iso(-5), time: '15:00', status: 'Completed', reason: 'Wrist injury' },
      { key: 'completedMariam', patient: 'mariam', doctor: 'hassan', date: iso(-8), time: '11:30', status: 'Completed', reason: 'Palpitations' },
      { key: 'completedAhmed', patient: 'ahmed', doctor: 'nour', date: iso(-12), time: '13:00', status: 'Completed', reason: 'Skin rash' },
      // Cancelled (kept for history)
      { key: 'cancelledNada', patient: 'nada', doctor: 'nour', date: iso(-2), time: '12:00', status: 'Cancelled', reason: 'Acne consultation' },
      // Upcoming
      { key: 'upcomingKhaled', patient: 'khaled', doctor: 'mona', date: iso(1), time: '10:00', status: 'Scheduled', reason: 'Vaccination and growth check' },
      { key: 'upcomingSarah', patient: 'sarah', doctor: 'hassan', date: iso(2), time: '09:00', status: 'Scheduled', reason: 'Cardiology review' },
      { key: 'upcomingNada', patient: 'nada', doctor: 'nour', date: iso(3), time: '11:30', status: 'Scheduled', reason: 'Dermatology follow-up' },
      { key: 'upcomingYoussef', patient: 'youssef', doctor: 'karim', date: iso(5), time: '14:30', status: 'Scheduled', reason: 'Physiotherapy assessment' }
    ];

    const appointmentIds = {};
    appointmentSeeds.forEach((appointment, index) => {
      appointmentIds[appointment.key] = insertAppointment.run({
        patient_id: patientIds[appointment.patient],
        doctor_id: doctorIds[appointment.doctor],
        appointment_date: appointment.date,
        appointment_time: appointment.time,
        status: appointment.status,
        reason: appointment.reason,
        created_by: index % 2 === 0 ? receptionId : adminId,
        created_at: `${appointment.date} 08:00:00`
      }).lastInsertRowid;
    });

    // ---------------- Medical records & prescriptions ----------------
    const recordSeeds = [
      {
        key: 'sarahRecord', appointment: 'completedSarah', patient: 'sarah', doctor: 'hassan',
        diagnosis: 'Essential hypertension — controlled',
        notes: 'Blood pressure 128/82 mmHg. Continue current medication and low-salt diet. Review in 3 months.',
        created: `${iso(-1)} 10:05:00`,
        prescriptions: [
          { medication: 'Amlodipine', dosage: '5 mg once daily', duration: '90 days', instructions: 'Take in the morning.' }
        ]
      },
      {
        key: 'omarRecord', appointment: 'completedOmar', patient: 'omar', doctor: 'mona',
        diagnosis: 'Acute viral upper respiratory infection',
        notes: 'Temperature 38.1°C at presentation. Hydration, rest and symptomatic treatment advised.',
        created: `${iso(-3)} 10:25:00`,
        prescriptions: [
          { medication: 'Paracetamol', dosage: '500 mg every 6 hours as needed', duration: '5 days', instructions: 'Do not exceed 4 g per day.' },
          { medication: 'Saline nasal spray', dosage: '2 sprays per nostril twice daily', duration: '7 days', instructions: '' }
        ]
      },
      {
        key: 'laylaRecord', appointment: 'completedLayla', patient: 'layla', doctor: 'karim',
        diagnosis: 'Distal radius fracture — undisplaced',
        notes: 'X-ray confirms a small undisplaced fracture. Short arm cast applied. Orthopedic review in 2 weeks.',
        created: `${iso(-5)} 15:35:00`,
        prescriptions: [
          { medication: 'Ibuprofen', dosage: '400 mg three times daily after food', duration: '7 days', instructions: 'Stop if stomach pain occurs.' }
        ]
      },
      {
        key: 'mariamRecord', appointment: 'completedMariam', patient: 'mariam', doctor: 'hassan',
        diagnosis: 'Sinus tachycardia — benign',
        notes: 'ECG showed sinus rhythm at 102 bpm. No acute ischaemic changes. Advised hydration and follow-up if symptoms persist.',
        created: `${iso(-8)} 12:10:00`,
        prescriptions: []
      },
      {
        key: 'ahmedRecord', appointment: 'completedAhmed', patient: 'ahmed', doctor: 'nour',
        diagnosis: 'Contact dermatitis',
        notes: 'Erythematous rash on both forearms after new detergent exposure. Topical steroid prescribed.',
        created: `${iso(-12)} 13:20:00`,
        prescriptions: [
          { medication: 'Hydrocortisone 1% cream', dosage: 'Apply thinly twice daily', duration: '10 days', instructions: 'Stop when the rash clears.' }
        ]
      }
    ];

    const recordIds = {};
    recordSeeds.forEach(record => {
      const recordId = insertRecord.run({
        patient_id: patientIds[record.patient],
        doctor_id: doctorIds[record.doctor],
        appointment_id: appointmentIds[record.appointment],
        diagnosis: record.diagnosis,
        treatment_notes: record.notes,
        created_at: record.created
      }).lastInsertRowid;
      recordIds[record.key] = recordId;
      record.prescriptions.forEach(prescription => {
        insertPrescription.run(
          recordId, prescription.medication, prescription.dosage, prescription.duration,
          prescription.instructions || null, record.created
        );
      });
    });

    // A pending edit to demonstrate the manager-approval workflow.
    insertChange.run(
      recordIds.sarahRecord,
      doctorUserIds.hassan,
      'Essential hypertension — controlled (updated)',
      'Blood pressure 126/80 mmHg. Continue Amlodipine 5 mg and low-salt diet. Add home BP diary. Review in 6 months.',
      `${iso(-1)} 16:00:00`
    );

    // ---------------- Invoices & payments ----------------
    const invoiceSeeds = [
      {
        key: 'sarahInvoice', appointment: 'completedSarah', patient: 'sarah', doctor: 'hassan',
        insurance: 'sarah', discount: 0, total: 500, insuranceAmount: 400, payable: 100,
        status: 'Paid', payments: [
          { method: 'Cash', amount: 100, date: `${iso(-1)} 10:30:00` }
        ]
      },
      {
        key: 'omarInvoice', appointment: 'completedOmar', patient: 'omar', doctor: 'mona',
        insurance: null, discount: 0, total: 350, insuranceAmount: 0, payable: 350,
        status: 'Partially Paid', payments: [
          { method: 'Card', amount: 100, date: `${iso(-3)} 11:00:00`, transaction: 'CARD-2026-1001' }
        ]
      },
      {
        key: 'laylaInvoice', appointment: 'completedLayla', patient: 'layla', doctor: 'karim',
        insurance: 'layla', discount: 50, total: 450, insuranceAmount: 240, payable: 160,
        status: 'Pending', payments: []
      },
      {
        key: 'mariamInvoice', appointment: 'completedMariam', patient: 'mariam', doctor: 'hassan',
        insurance: 'mariam', discount: 0, total: 500, insuranceAmount: 350, payable: 150,
        status: 'Paid', payments: [
          { method: 'Insurance', amount: 150, date: `${iso(-8)} 12:40:00`, transaction: 'INSURE-2026-2001' }
        ]
      },
      {
        key: 'ahmedInvoice', appointment: 'completedAhmed', patient: 'ahmed', doctor: 'nour',
        insurance: null, discount: 0, total: 300, insuranceAmount: 0, payable: 300,
        status: 'Pending', payments: []
      }
    ];

    const invoiceIds = {};
    invoiceSeeds.forEach((invoice, index) => {
      const invoiceId = insertInvoice.run({
        invoice_number: `INV-${new Date().getFullYear()}-${String(index + 1).padStart(4, '0')}`,
        appointment_id: appointmentIds[invoice.appointment],
        patient_id: patientIds[invoice.patient],
        doctor_id: doctorIds[invoice.doctor],
        insurance_id: invoice.insurance ? insuranceIds[invoice.insurance] : null,
        total_amount: invoice.total,
        discount_amount: invoice.discount,
        insurance_amount: invoice.insuranceAmount,
        payable_amount: invoice.payable,
        status: invoice.status,
        notes: invoice.insurance ? 'Insurance coverage applied.' : null,
        issue_date: `${iso(-1)} 12:00:00`
      }).lastInsertRowid;
      invoiceIds[invoice.key] = invoiceId;
      invoice.payments.forEach(payment => {
        insertPayment.run({
          invoice_id: invoiceId,
          method: payment.method,
          amount: payment.amount,
          payment_date: payment.date,
          transaction_id: payment.transaction || `CASH-2026-${invoiceId}${payment.amount}`,
          processed_by: billingId,
          notes: null
        });
      });
    });

    // ---------------- Notifications ----------------
    insertNotification.run({
      appointment_id: appointmentIds.upcomingKhaled,
      user_id: patientUserIds.khaled,
      recipient_type: 'patient',
      recipient_id: patientIds.khaled,
      channel: 'sms',
      recipient_address: patientSeeds.find(p => p.key === 'khaled').phone,
      message: `Hello Khaled Adel, your appointment with Dr. Mona El-Sayed is confirmed for ${iso(1)} at 10:00 AM. Please arrive 10 minutes early. — NABD Clinic`,
      status: 'sent',
      retry_count: 1,
      max_retries: 3,
      sent_at: `${iso(-1)} 09:00:00`,
      follow_up_required: 0,
      error_message: null,
      created_at: `${iso(-1)} 09:00:00`
    });
    insertNotification.run({
      appointment_id: appointmentIds.todayOmar,
      user_id: patientUserIds.omar,
      recipient_type: 'patient',
      recipient_id: patientIds.omar,
      channel: 'email',
      recipient_address: patientSeeds.find(p => p.key === 'omar').email,
      message: `Hello Omar Ali, your appointment with Dr. Hassan Mostafa is confirmed for ${iso(0)} at 10:30 AM. Please arrive 10 minutes early. — NABD Clinic`,
      status: 'sent',
      retry_count: 1,
      max_retries: 3,
      sent_at: `${iso(-1)} 09:05:00`,
      follow_up_required: 0,
      error_message: null,
      created_at: `${iso(-1)} 09:05:00`
    });
    insertNotification.run({
      appointment_id: appointmentIds.completedAhmed,
      user_id: patientUserIds.ahmed,
      recipient_type: 'patient',
      recipient_id: patientIds.ahmed,
      channel: 'email',
      recipient_address: null,
      message: 'Hello Ahmed Fathy, your appointment with Dr. Nour Salem is confirmed. — NABD Clinic',
      status: 'failed',
      retry_count: 3,
      max_retries: 3,
      sent_at: null,
      follow_up_required: 1,
      error_message: 'No email address or SMS contact could be used after 3 attempts.',
      created_at: `${iso(-12)} 09:00:00`
    });

    // ---------------- Audit trail for the admin dashboard ----------------
    [
      [adminId, 'LOGIN', 'User', adminId, 'Administrator signed in', `${iso(-1)} 08:30:00`],
      [receptionId, 'PATIENT_REGISTERED', 'Patient', patientIds.nada, 'Reception registered patient Nada Samir', `${iso(-4)} 10:15:00`],
      [receptionId, 'APPOINTMENT_BOOKED', 'Appointment', appointmentIds.upcomingSarah, 'Appointment booked for Sarah Ahmed', `${iso(-1)} 09:00:00`],
      [doctorUserIds.hassan, 'RECORD_CREATED', 'MedicalRecord', recordIds.sarahRecord, 'Medical record created for Sarah Ahmed', `${iso(-1)} 10:05:00`],
      [doctorUserIds.hassan, 'RECORD_CHANGE_REQUESTED', 'MedicalRecord', recordIds.sarahRecord, 'Edit submitted for administrator approval', `${iso(-1)} 16:00:00`],
      [billingId, 'PAYMENT_RECEIVED', 'Invoice', invoiceIds.sarahInvoice, 'Cash payment of EGP 100.00 received', `${iso(-1)} 10:30:00`],
      [billingId, 'PAYMENT_RECEIVED', 'Invoice', invoiceIds.omarInvoice, 'Card payment of EGP 100.00 received', `${iso(-3)} 11:00:00`],
      [adminId, 'INVOICE_GENERATED', 'Invoice', invoiceIds.laylaInvoice, 'Invoice INV generated for a completed visit', `${iso(-1)} 12:00:00`]
    ].forEach(log => insertLog.run(...log));
  });

  seed();
  console.log('NABD demo data seeded successfully.');
  return true;
}

module.exports = { seedIfEmpty, PASSWORDS };

if (require.main === module) {
  seedIfEmpty();
}
