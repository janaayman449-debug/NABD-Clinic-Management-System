const { getDatabase } = require('../config/db');

const BASE_SELECT = `
  SELECT cr.*,
         r.diagnosis AS current_diagnosis,
         r.treatment_notes AS current_treatment_notes,
         p.full_name AS patient_name,
         u.full_name AS requested_by_name,
         rv.full_name AS reviewed_by_name
  FROM RecordChangeRequests cr
  JOIN MedicalRecords r ON r.record_id = cr.record_id
  JOIN Patients p ON p.patient_id = r.patient_id
  JOIN Users u ON u.user_id = cr.requested_by
  LEFT JOIN Users rv ON rv.user_id = cr.reviewed_by
`;

class RecordChangeRequest {
  static db() {
    return getDatabase();
  }

  static create({ record_id, requested_by, proposed_diagnosis, proposed_treatment_notes }) {
    const db = RecordChangeRequest.db();
    const current = db.prepare(
      'SELECT diagnosis, treatment_notes FROM MedicalRecords WHERE record_id = ?'
    ).get(record_id);
    if (!current) return null;
    const info = db.prepare(
      `INSERT INTO RecordChangeRequests
       (record_id, requested_by, proposed_diagnosis, proposed_treatment_notes,
        previous_diagnosis, previous_treatment_notes, status)
       VALUES (?, ?, ?, ?, ?, ?, 'Pending')`
    ).run(
      record_id,
      requested_by,
      proposed_diagnosis,
      proposed_treatment_notes || null,
      current.diagnosis || null,
      current.treatment_notes || null
    );
    return RecordChangeRequest.findById(info.lastInsertRowid);
  }

  static findById(requestId) {
    return RecordChangeRequest.db().prepare(`${BASE_SELECT} WHERE cr.request_id = ?`).get(requestId) || null;
  }

  static pendingForRecord(recordId) {
    return RecordChangeRequest.db().prepare(
      "SELECT * FROM RecordChangeRequests WHERE record_id = ? AND status = 'Pending' ORDER BY created_at DESC"
    ).all(recordId);
  }

  static listForRecord(recordId) {
    return RecordChangeRequest.db().prepare(
      `${BASE_SELECT} WHERE cr.record_id = ? ORDER BY cr.created_at DESC`
    ).all(recordId);
  }

  static listPending({ limit = 50 } = {}) {
    return RecordChangeRequest.db().prepare(
      `${BASE_SELECT} WHERE cr.status = 'Pending' ORDER BY cr.created_at ASC LIMIT ?`
    ).all(limit);
  }

  static listAll({ status = '', page = 1, limit = 10 } = {}) {
    const params = {};
    let where = '';
    if (status) {
      where = 'WHERE cr.status = @status';
      params.status = status;
    }
    const total = RecordChangeRequest.db().prepare(
      `SELECT COUNT(*) AS c FROM RecordChangeRequests cr ${where}`
    ).get(params).c;
    const rows = RecordChangeRequest.db().prepare(
      `${BASE_SELECT} ${where} ORDER BY cr.created_at DESC
       LIMIT @limit OFFSET @offset`
    ).all({ ...params, limit, offset: (page - 1) * limit });
    return { rows, total };
  }

  static approve(requestId, reviewedBy, reviewNotes = null) {
    const db = RecordChangeRequest.db();
    const tx = db.transaction(() => {
      const request = db.prepare('SELECT * FROM RecordChangeRequests WHERE request_id = ?').get(requestId);
      if (!request || request.status !== 'Pending') return false;
      db.prepare(
        `UPDATE MedicalRecords SET diagnosis = ?, treatment_notes = ?, updated_at = CURRENT_TIMESTAMP
         WHERE record_id = ?`
      ).run(request.proposed_diagnosis, request.proposed_treatment_notes || null, request.record_id);
      db.prepare(
        `UPDATE RecordChangeRequests SET status = 'Approved', reviewed_by = ?, review_notes = ?,
         reviewed_at = CURRENT_TIMESTAMP WHERE request_id = ?`
      ).run(reviewedBy, reviewNotes || null, requestId);
      return true;
    });
    return tx();
  }

  static reject(requestId, reviewedBy, reviewNotes = null) {
    RecordChangeRequest.db().prepare(
      `UPDATE RecordChangeRequests SET status = 'Rejected', reviewed_by = ?, review_notes = ?,
       reviewed_at = CURRENT_TIMESTAMP WHERE request_id = ? AND status = 'Pending'`
    ).run(reviewedBy, reviewNotes || null, requestId);
  }

  static countPending() {
    return RecordChangeRequest.db().prepare(
      "SELECT COUNT(*) AS c FROM RecordChangeRequests WHERE status = 'Pending'"
    ).get().c;
  }
}

module.exports = RecordChangeRequest;
