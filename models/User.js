const crypto = require('crypto');
const { getDatabase } = require('../config/db');

const SAFE_COLUMNS = `user_id, full_name, email, phone, role, is_active, language, branch_id, last_login, created_at, updated_at`;

function hashResetToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

class User {
  static db() {
    return getDatabase();
  }

  static findById(userId, includePassword = false) {
    const columns = includePassword
      ? 'user_id, full_name, email, phone, password_hash, role, is_active, language, branch_id, last_login, reset_token, reset_expires, reset_token_used_at, created_at, updated_at'
      : SAFE_COLUMNS;
    return User.db().prepare(`SELECT ${columns} FROM Users WHERE user_id = ?`).get(userId) || null;
  }

  static findByEmail(email, includePassword = true) {
    const columns = includePassword
      ? 'user_id, full_name, email, phone, password_hash, role, is_active, language, branch_id, last_login, reset_token, reset_expires, reset_token_used_at, created_at, updated_at'
      : SAFE_COLUMNS;
    return User.db()
      .prepare(`SELECT ${columns} FROM Users WHERE email = ? COLLATE NOCASE`)
      .get(String(email || '').trim()) || null;
  }

  static emailExists(email, excludeUserId = null) {
    const row = excludeUserId
      ? User.db().prepare('SELECT user_id FROM Users WHERE email = ? COLLATE NOCASE AND user_id <> ?').get(email, excludeUserId)
      : User.db().prepare('SELECT user_id FROM Users WHERE email = ? COLLATE NOCASE').get(email);
    return Boolean(row);
  }

  static create({ full_name, email, phone = null, password_hash, role = 'patient', is_active = 1, language = 'en', branch_id = null }) {
    const info = User.db().prepare(
      `INSERT INTO Users (full_name, email, phone, password_hash, role, is_active, language, branch_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(full_name, email, phone, password_hash, role, is_active ? 1 : 0, language || 'en', branch_id);
    return User.findById(info.lastInsertRowid);
  }

  static list({ search = '', role = '', status = '', page = 1, limit = 10, sort = 'newest' } = {}) {
    const where = [];
    const params = {};
    if (search) {
      where.push('(full_name LIKE @search OR email LIKE @search OR IFNULL(phone,\'\') LIKE @search)');
      params.search = `%${search}%`;
    }
    if (role) {
      where.push('role = @role');
      params.role = role;
    }
    if (status === 'active') where.push('is_active = 1');
    if (status === 'inactive') where.push('is_active = 0');
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const orderMap = {
      newest: 'created_at DESC, user_id DESC',
      oldest: 'created_at ASC, user_id ASC',
      name: 'full_name COLLATE NOCASE ASC',
      role: 'role ASC, full_name COLLATE NOCASE ASC'
    };
    const order = orderMap[sort] || orderMap.newest;
    const total = User.db().prepare(`SELECT COUNT(*) AS c FROM Users ${whereSql}`).get(params).c;
    const rows = User.db().prepare(
      `SELECT ${SAFE_COLUMNS} FROM Users ${whereSql} ORDER BY ${order} LIMIT @limit OFFSET @offset`
    ).all({ ...params, limit, offset: (page - 1) * limit });
    return { rows, total };
  }

  static update(userId, fields) {
    const allowed = ['full_name', 'email', 'phone', 'role', 'is_active', 'language', 'branch_id'];
    const entries = Object.entries(fields).filter(([key]) => allowed.includes(key));
    if (!entries.length) return User.findById(userId);
    const assignments = entries.map(([key]) => `${key} = @${key}`).join(', ');
    User.db().prepare(
      `UPDATE Users SET ${assignments}, updated_at = CURRENT_TIMESTAMP WHERE user_id = @user_id`
    ).run({ ...Object.fromEntries(entries), user_id: userId });
    return User.findById(userId);
  }

  static updatePassword(userId, passwordHash) {
    User.db().prepare(
      `UPDATE Users SET password_hash = ?, reset_token = NULL, reset_expires = NULL,
       reset_token_used_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?`
    ).run(passwordHash, userId);
  }

  static setLanguage(userId, language) {
    User.db().prepare(
      'UPDATE Users SET language = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?'
    ).run(language === 'ar' ? 'ar' : 'en', userId);
  }

  static setActive(userId, active) {
    User.db().prepare('UPDATE Users SET is_active = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?')
      .run(active ? 1 : 0, userId);
  }

  static setRole(userId, role) {
    User.db().prepare('UPDATE Users SET role = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?')
      .run(role, userId);
  }

  static touchLastLogin(userId) {
    User.db().prepare('UPDATE Users SET last_login = CURRENT_TIMESTAMP WHERE user_id = ?').run(userId);
  }

  static setResetToken(userId, token, expires) {
    // Only a SHA-256 digest is stored. The raw token is returned to the caller
    // and sent through the configured email adapter, never persisted.
    User.db().prepare(
      `UPDATE Users SET reset_token = ?, reset_expires = ?, reset_token_used_at = NULL,
       updated_at = CURRENT_TIMESTAMP WHERE user_id = ?`
    ).run(hashResetToken(token), expires, userId);
  }

  static findByResetToken(token) {
    const digest = hashResetToken(token);
    return User.db().prepare(
      `SELECT * FROM Users
       WHERE reset_token = ? AND reset_expires > CURRENT_TIMESTAMP
         AND reset_token_used_at IS NULL`
    ).get(digest) || null;
  }

  static consumeResetToken(userId) {
    User.db().prepare(
      `UPDATE Users SET reset_token = NULL, reset_expires = NULL,
       reset_token_used_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE user_id = ?`
    ).run(userId);
  }

  static count() {
    return User.db().prepare('SELECT COUNT(*) AS c FROM Users').get().c;
  }

  static countByRole(role) {
    return User.db().prepare('SELECT COUNT(*) AS c FROM Users WHERE role = ? AND is_active = 1').get(role).c;
  }

  static activeAdmins(excludeUserId = null) {
    const sql = excludeUserId
      ? "SELECT COUNT(*) AS c FROM Users WHERE role = 'admin' AND is_active = 1 AND user_id <> ?"
      : "SELECT COUNT(*) AS c FROM Users WHERE role = 'admin' AND is_active = 1";
    return excludeUserId
      ? User.db().prepare(sql).get(excludeUserId).c
      : User.db().prepare(sql).get().c;
  }

  static all() {
    return User.db().prepare(`SELECT ${SAFE_COLUMNS} FROM Users ORDER BY full_name COLLATE NOCASE`).all();
  }
}

module.exports = User;
