const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { UPLOAD_MAX_BYTES, UPLOAD_ALLOWED_MIME } = require('../config/constants');

const uploadRoot = path.join(__dirname, '..', 'storage', 'medical');
fs.mkdirSync(uploadRoot, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadRoot),
  filename: (req, file, cb) => {
    const extension = path.extname(file.originalname || '').toLowerCase().replace(/[^.a-z0-9]/g, '');
    const safeExtension = ['.pdf', '.jpg', '.jpeg', '.png'].includes(extension) ? extension : '';
    const unique = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
    cb(null, `record-${unique}${safeExtension}`);
  }
});

function fileFilter(req, file, cb) {
  if (UPLOAD_ALLOWED_MIME.includes(file.mimetype)) return cb(null, true);
  const error = new Error('Unsupported file type. Upload a PDF, JPG or PNG file.');
  error.code = 'INVALID_FILE_TYPE';
  return cb(error);
}

const uploadMedical = multer({
  storage,
  fileFilter,
  limits: { fileSize: UPLOAD_MAX_BYTES, files: 1 }
});

module.exports = { uploadMedical, uploadRoot };
