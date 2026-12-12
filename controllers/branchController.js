'use strict';

const Branch = require('../models/Branch');
const ActivityLog = require('../models/ActivityLog');
const asyncHandler = require('../utils/asyncHandler');
const { text, isEmail } = require('../utils/validators');

exports.index = (req, res) => {
  res.render('admin/branches', {
    pageTitle: 'Branches',
    activeNav: 'branches',
    branches: Branch.stats(),
    errors: {}
  });
};

exports.showCreate = (req, res) => {
  res.render('admin/branch-form', {
    pageTitle: 'New branch',
    activeNav: 'branches',
    mode: 'create',
    branch: { name: '', code: '', address: '', phone: '', email: '', is_active: 1 },
    errors: {}
  });
};

exports.create = asyncHandler(async (req, res) => {
  const form = {
    name: text(req.body.name),
    code: text(req.body.code).toUpperCase(),
    address: text(req.body.address),
    phone: text(req.body.phone),
    email: text(req.body.email).toLowerCase(),
    is_active: req.body.is_active ? 1 : 0
  };
  const errors = {};
  if (!form.name) errors.name = 'Branch name is required.';
  if (!form.code) errors.code = 'Branch code is required.';
  else if (!/^[A-Z0-9-]{2,20}$/.test(form.code)) errors.code = 'Use 2–20 letters, numbers or hyphens.';
  if (form.email && !isEmail(form.email)) errors.email = 'Enter a valid email address.';
  if (form.code && Branch.findByCode(form.code)) errors.code = 'This branch code is already in use.';
  if (Object.keys(errors).length) {
    return res.status(422).render('admin/branch-form', {
      pageTitle: 'New branch', activeNav: 'branches', mode: 'create', branch: form, errors
    });
  }
  const branch = Branch.create(form);
  ActivityLog.log({
    userId: req.user.user_id,
    action: 'BRANCH_CREATED',
    entityType: 'Branch',
    entityId: branch.branch_id,
    description: `Branch ${branch.name} (${branch.code}) created.`,
    ip: req.ip
  });
  req.flash('success', `Branch ${branch.name} was created.`);
  res.redirect('/admin/branches');
});

exports.showEdit = (req, res) => {
  const branch = Branch.findById(req.params.id);
  if (!branch) return res.status(404).render('errors/404', { pageTitle: 'Branch not found' });
  res.render('admin/branch-form', {
    pageTitle: 'Edit branch', activeNav: 'branches', mode: 'edit', branch, errors: {}
  });
};

exports.update = asyncHandler(async (req, res) => {
  const branch = Branch.findById(req.params.id);
  if (!branch) return res.status(404).render('errors/404', { pageTitle: 'Branch not found' });
  const form = {
    name: text(req.body.name),
    code: text(req.body.code).toUpperCase(),
    address: text(req.body.address),
    phone: text(req.body.phone),
    email: text(req.body.email).toLowerCase(),
    is_active: req.body.is_active ? 1 : 0
  };
  const errors = {};
  if (!form.name) errors.name = 'Branch name is required.';
  if (!form.code) errors.code = 'Branch code is required.';
  else if (!/^[A-Z0-9-]{2,20}$/.test(form.code)) errors.code = 'Use 2–20 letters, numbers or hyphens.';
  if (form.email && !isEmail(form.email)) errors.email = 'Enter a valid email address.';
  const existing = Branch.findByCode(form.code);
  if (existing && existing.branch_id !== branch.branch_id) errors.code = 'This branch code is already in use.';
  if (branch.branch_id === 1 && !form.is_active) errors.is_active = 'The default Main Branch cannot be deactivated.';
  if (Object.keys(errors).length) {
    return res.status(422).render('admin/branch-form', {
      pageTitle: 'Edit branch', activeNav: 'branches', mode: 'edit', branch: { ...branch, ...form }, errors
    });
  }
  Branch.update(branch.branch_id, form);
  ActivityLog.log({
    userId: req.user.user_id,
    action: 'BRANCH_UPDATED',
    entityType: 'Branch',
    entityId: branch.branch_id,
    description: `Branch ${form.name} updated.`,
    ip: req.ip
  });
  req.flash('success', 'Branch updated.');
  res.redirect('/admin/branches');
});
