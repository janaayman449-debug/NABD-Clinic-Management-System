'use strict';

const path = require('path');
const backupService = require('../services/backupService');
const ActivityLog = require('../models/ActivityLog');
const asyncHandler = require('../utils/asyncHandler');
const { text } = require('../utils/validators');

exports.index = (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const result = backupService.listBackups({ page, limit: 20 });
  res.render('admin/backups', {
    pageTitle: 'Backups & recovery',
    activeNav: 'backups',
    backups: result.rows,
    pager: { page, pages: Math.max(1, Math.ceil(result.total / 20)), total: result.total },
    backupDir: backupService.backupDir(),
    provider: require('../services/emailAdapter').providerLabel(),
    errors: {}
  });
};

exports.create = asyncHandler(async (req, res) => {
  const backup = await backupService.createBackup({
    createdBy: req.user.user_id,
    type: 'manual',
    notes: text(req.body.notes) || 'Manual administrator backup'
  });
  ActivityLog.log({
    userId: req.user.user_id,
    action: 'BACKUP_CREATED',
    entityType: 'Backup',
    entityId: backup.backup_id,
    description: `Manual backup created (${backup.filename}).`,
    ip: req.ip
  });
  req.flash('success', `Backup created and validated: ${backup.filename}`);
  res.redirect('/admin/backups');
});

exports.download = (req, res) => {
  try {
    const { backup, filePath } = backupService.backupFilePath(req.params.id);
    ActivityLog.log({
      userId: req.user.user_id,
      action: 'BACKUP_DOWNLOADED',
      entityType: 'Backup',
      entityId: backup.backup_id,
      description: `Backup downloaded: ${backup.filename}.`,
      ip: req.ip
    });
    res.download(filePath, path.basename(filePath));
  } catch (error) {
    req.flash('error', error.message);
    res.redirect('/admin/backups');
  }
};

exports.validate = (req, res) => {
  try {
    const result = backupService.validateBackup(req.params.id);
    req.flash(result.integrity.ok ? 'success' : 'error',
      result.integrity.ok ? 'Backup integrity check passed.' : `Backup integrity check failed: ${result.integrity.result}`);
  } catch (error) {
    req.flash('error', error.message);
  }
  res.redirect('/admin/backups');
};

exports.restore = asyncHandler(async (req, res) => {
  try {
    if (req.body.confirmation !== 'RESTORE') {
      req.flash('error', 'Type RESTORE exactly to confirm. No data was changed.');
      return res.redirect('/admin/backups');
    }
    const result = await backupService.restoreBackup(req.params.id, {
      restoredBy: req.user.user_id,
      confirmation: req.body.confirmation
    });
    ActivityLog.log({
      userId: req.user.user_id,
      action: 'BACKUP_RESTORED',
      entityType: 'Backup',
      entityId: result.restored.backup_id,
      description: `Database restored from ${result.restored.filename}; safety backup #${result.preRestoreBackupId}.`,
      ip: req.ip
    });
    req.flash('success', `Database restored from ${result.restored.filename}. A pre-restore safety backup was created first.`);
    return res.redirect('/admin/backups');
  } catch (error) {
    req.flash('error', `Restore failed: ${error.message}`);
    return res.redirect('/admin/backups');
  }
});
