/**
 * NABD Clinic Management System
 * config/db.js
 *
 * DESIGN PATTERN — SINGLETON
 * The whole application shares one better-sqlite3 Database instance.  Creating a
 * new connection per request would waste file handles and break WAL behaviour.
 * `getDatabase()` lazily creates (and caches) the connection.
 *
 * The schema is idempotent (CREATE TABLE IF NOT EXISTS), so running the app
 * against an existing Phase 1 database adds missing tables/indexes without
 * dropping any data.
 */
const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');
const { applyMigrations } = require('../database/migrations');

let db = null;

const projectRoot = path.join(__dirname, '..');

function resolveDatabasePath() {
  const configured = process.env.DB_PATH;
  if (!configured) {
    return path.join(projectRoot, 'database', 'clinic.db');
  }
  return path.isAbsolute(configured)
    ? configured
    : path.join(projectRoot, configured);
}

function applySchema(database) {
  const schemaPath = path.join(projectRoot, 'database', 'schema.sql');
  const schema = fs.readFileSync(schemaPath, 'utf8');
  database.exec(schema);
}

function getDatabase() {
  if (db) return db;

  const dbPath = resolveDatabasePath();
  const existed = fs.existsSync(dbPath);
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');

  applySchema(db);
  const migrationResult = applyMigrations(db, {
    projectRoot,
    dbPath,
    existingDatabase: existed
  });
  if (migrationResult.backup) {
    console.log(`Database migrated safely. Pre-migration backup: ${migrationResult.backup}`);
  }
  if (migrationResult.applied.length) {
    console.log(`Applied migrations: ${migrationResult.applied.join(', ')}`);
  }

  return db;
}

function closeDatabase() {
  if (db) {
    db.close();
    db = null;
  }
}

/** Used by integration tests to reset the singleton between runs. */
function reopenDatabase() {
  closeDatabase();
  return getDatabase();
}

module.exports = {
  getDatabase,
  closeDatabase,
  reopenDatabase,
  resolveDatabasePath,
  projectRoot
};
