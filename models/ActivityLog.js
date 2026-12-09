const { getDatabase } = require('../config/db');

class ActivityLog {
  static db() {
    return getDatabase();
  }

  static log({ userId = null, action, entityType = null, entityId = null, description = null, ip = null }) {
    try {
      ActivityLog.db().prepare(
        `INSERT INTO ActivityLogs (user_id, action, entity_type, entity_id, description, ip_address)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(userId, action, entityType, entityId, description, ip);
    } catch (error) {
      // Audit logging must never break the user's request.
      console.error('Activity log error:', error.message);
    }
  }

  static recent(limit = 10) {
    return ActivityLog.db().prepare(
      `SELECT al.*, u.full_name AS user_name, u.role AS user_role
       FROM ActivityLogs al
       LEFT JOIN Users u ON u.user_id = al.user_id
       ORDER BY al.created_at DESC, al.log_id DESC LIMIT ?`
    ).all(limit);
  }

  static list({ page = 1, limit = 20 } = {}) {
    const total = ActivityLog.db().prepare('SELECT COUNT(*) AS c FROM ActivityLogs').get().c;
    const rows = ActivityLog.db().prepare(
      `SELECT al.*, u.full_name AS user_name, u.role AS user_role
       FROM ActivityLogs al LEFT JOIN Users u ON u.user_id = al.user_id
       ORDER BY al.created_at DESC, al.log_id DESC LIMIT ? OFFSET ?`
    ).all(limit, (page - 1) * limit);
    return { rows, total };
  }
}

module.exports = ActivityLog;
