const { getDatabase } = require('../config/db');
const { DAYS, SLOT_MINUTES } = require('../config/constants');
const { timeToMinutes, minutesToTime, dayName } = require('../utils/helpers');

class DoctorSchedule {
  static db() {
    return getDatabase();
  }

  static findByDoctor(doctorId) {
    const rows = DoctorSchedule.db().prepare(
      'SELECT * FROM DoctorSchedules WHERE doctor_id = ? ORDER BY schedule_id'
    ).all(doctorId);
    const byDay = new Map(rows.map(row => [row.day_of_week, row]));
    return DAYS.map(day => ({
      schedule_id: byDay.get(day)?.schedule_id || null,
      doctor_id: doctorId,
      day_of_week: day,
      start_time: byDay.get(day)?.start_time || '09:00',
      end_time: byDay.get(day)?.end_time || '17:00',
      is_available: byDay.get(day) ? byDay.get(day).is_available : 0,
      exists: Boolean(byDay.get(day))
    }));
  }

  static findByDoctorAndDay(doctorId, day) {
    return DoctorSchedule.db().prepare(
      'SELECT * FROM DoctorSchedules WHERE doctor_id = ? AND day_of_week = ?'
    ).get(doctorId, day) || null;
  }

  static upsert({ doctor_id, day_of_week, start_time, end_time, is_available = 1, branch_id = 1 }) {
    DoctorSchedule.db().prepare(
      `INSERT INTO DoctorSchedules (doctor_id, day_of_week, start_time, end_time, is_available, branch_id)
       VALUES (@doctor_id, @day_of_week, @start_time, @end_time, @is_available, @branch_id)
       ON CONFLICT(doctor_id, day_of_week) DO UPDATE SET
         start_time = excluded.start_time,
         end_time = excluded.end_time,
         is_available = excluded.is_available,
         branch_id = excluded.branch_id,
         updated_at = CURRENT_TIMESTAMP`
    ).run({
      doctor_id,
      day_of_week,
      start_time,
      end_time,
      is_available: is_available ? 1 : 0,
      branch_id: branch_id || 1
    });
  }

  static saveWeek(doctorId, dayRows, branchId = 1) {
    const db = DoctorSchedule.db();
    const tx = db.transaction(() => {
      for (const day of DAYS) {
        const row = dayRows[day];
        if (!row) continue;
        if (!row.is_available) {
          const existing = DoctorSchedule.findByDoctorAndDay(doctorId, day);
          if (existing) {
            db.prepare('UPDATE DoctorSchedules SET is_available = 0, updated_at = CURRENT_TIMESTAMP WHERE schedule_id = ?')
              .run(existing.schedule_id);
          }
          continue;
        }
        DoctorSchedule.upsert({
          doctor_id: doctorId,
          day_of_week: day,
          start_time: row.start_time,
          end_time: row.end_time,
          is_available: 1,
          branch_id: branchId
        });
      }
    });
    tx();
  }

  static workingHours(doctorId, dateISO) {
    const schedule = DoctorSchedule.findByDoctorAndDay(doctorId, dayName(dateISO));
    if (!schedule || !schedule.is_available) return null;
    return schedule;
  }

  static isWorking(doctorId, dateISO) {
    const schedule = DoctorSchedule.workingHours(doctorId, dateISO);
    if (!schedule) return false;
    return schedule.is_available === 1;
  }

  /** Generate all 30-minute slots for a doctor on a date (schedule-aware). */
  static slotsForDate(doctorId, dateISO) {
    const schedule = DoctorSchedule.workingHours(doctorId, dateISO);
    if (!schedule) return [];
    const start = timeToMinutes(schedule.start_time);
    const end = timeToMinutes(schedule.end_time);
    if (start == null || end == null || end <= start) return [];
    const slots = [];
    for (let minute = start; minute + SLOT_MINUTES <= end; minute += SLOT_MINUTES) {
      slots.push(minutesToTime(minute));
    }
    return slots;
  }

  static countWorkingDays(doctorId) {
    return DoctorSchedule.db().prepare(
      'SELECT COUNT(*) AS c FROM DoctorSchedules WHERE doctor_id = ? AND is_available = 1'
    ).get(doctorId).c;
  }
}

module.exports = DoctorSchedule;
