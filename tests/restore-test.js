'use strict';

/**
 * Isolated backup/restore drill.
 *
 * Runs against a throwaway SQLite database under tests/.tmp/restore only.
 * It never reads or writes database/clinic.db. The drill proves that:
 *   - an online backup is created with a valid SHA-256 checksum;
 *   - a mutation is rolled back by a restore;
 *   - a pre-restore safety backup is created automatically;
 *   - restore requires the exact confirmation phrase.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const tmpRoot = path.join(__dirname, '.tmp', 'restore');
const dbPath = path.join(tmpRoot, 'restore-clinic.db');

function cleanup() {
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) { /* ignore */ }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  cleanup();
  fs.mkdirSync(tmpRoot, { recursive: true });

  process.env.DB_PATH = dbPath;
  process.env.BACKUP_DIR = path.join(tmpRoot, 'backups');
  process.env.NODE_ENV = 'test';
  process.env.DISABLE_SCHEDULERS = '1';

  const { getDatabase, closeDatabase } = require('../config/db');
  const { seedIfEmpty } = require('../database/seed');
  const backupService = require('../services/backupService');

  seedIfEmpty();
  let db = getDatabase();
  const before = db.prepare('SELECT COUNT(*) AS c FROM Patients').get().c;
  assert(before > 0, 'Seed data did not create patients');
  const target = db.prepare('SELECT patient_id, full_name FROM Patients ORDER BY patient_id LIMIT 1').get();

  const backup = await backupService.createBackup({ type: 'manual', notes: 'Restore drill baseline' });
  assert(backup.backup_id, 'Backup record was not created');
  assert(backup.integrity_status === 'ok', `Backup integrity was ${backup.integrity_status}`);
  assert(fs.existsSync(backup.file_path), 'Backup file does not exist');
  const digest = crypto.createHash('sha256').update(fs.readFileSync(backup.file_path)).digest('hex');
  assert(digest === backup.checksum_sha256, 'Backup checksum does not match the file');

  db.prepare('UPDATE Patients SET full_name = ? WHERE patient_id = ?')
    .run('MUTATED BEFORE RESTORE', target.patient_id);
  const mutated = db.prepare('SELECT full_name FROM Patients WHERE patient_id = ?').get(target.patient_id);
  assert(mutated.full_name === 'MUTATED BEFORE RESTORE', 'Mutation was not applied');

  let rejected = false;
  try {
    await backupService.restoreBackup(backup.backup_id, { confirmation: 'yes' });
  } catch (error) {
    rejected = /RESTORE/.test(error.message);
  }
  assert(rejected, 'Restore without the exact confirmation was not rejected');

  const result = await backupService.restoreBackup(backup.backup_id, { confirmation: 'RESTORE' });
  assert(result.preRestoreBackupId, 'No pre-restore safety backup was created');
  db = getDatabase();
  const restored = db.prepare('SELECT full_name FROM Patients WHERE patient_id = ?').get(target.patient_id);
  assert(restored.full_name === target.full_name, 'Restore did not roll back the mutation');
  const after = db.prepare('SELECT COUNT(*) AS c FROM Patients').get().c;
  assert(after === before, `Patient count changed after restore: ${before} -> ${after}`);
  const safety = db.prepare('SELECT * FROM Backups WHERE backup_id = ?').get(result.preRestoreBackupId);
  assert(safety && safety.backup_type === 'pre-restore', 'Safety backup record is missing');
  assert(fs.existsSync(safety.file_path), 'Safety backup file is missing');
  const restoredRecord = db.prepare('SELECT * FROM Backups WHERE backup_id = ?').get(result.restored.backup_id);
  assert(restoredRecord && restoredRecord.restored_at, 'Restored backup metadata was not recreated');

  closeDatabase();
  console.log(`PASS  Isolated restore drill (${before} patients preserved, checksum ${backup.checksum_sha256.slice(0, 12)}…)`);
  cleanup();
}

(async () => {
  try {
    await main();
    process.exitCode = 0;
  } catch (error) {
    console.error('FAIL  Isolated restore drill');
    console.error(error.stack || error.message);
    cleanup();
    process.exitCode = 1;
  }
})();
