const multer = require('multer');

function notFoundHandler(req, res) {
  return res.status(404).render('errors/404', {
    pageTitle: 'Page not found',
    activeNav: '',
    requestedPath: req.originalUrl
  });
}

function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  console.error(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl}`, err);

  // Multer errors happen before the route body, so send the user back with a
  // friendly flash message instead of a stack trace.
  if (err instanceof multer.MulterError) {
    const message = err.code === 'LIMIT_FILE_SIZE'
      ? 'The attachment is too large. The maximum size is 5 MB.'
      : 'The file upload could not be completed. Please try again.';
    if (req.flash) req.flash('error', message);
    return res.redirect(req.get('referer') || '/');
  }

  if (err && err.code === 'INVALID_FILE_TYPE') {
    if (req.flash) req.flash('error', err.message);
    return res.redirect(req.get('referer') || '/');
  }

  return res.status(err.statusCode || 500).render('errors/500', {
    pageTitle: 'Something went wrong',
    activeNav: '',
    message: process.env.NODE_ENV === 'production'
      ? 'An unexpected error occurred. Please try again.'
      : (err.message || 'An unexpected error occurred.')
  });
}

module.exports = { notFoundHandler, errorHandler };
