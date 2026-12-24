require('dotenv').config({ quiet: true });
const express = require('express');
const session = require('express-session');
const path = require('path');
const DbSessionStore = require('./session-store');
const { locals, csrf } = require('./middleware');

const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.set('trust proxy', 1);
Object.assign(app.locals, require('./helpers'));
app.locals.siteName = process.env.SITE_NAME || 'Horizon College London';
// Kinds of personal document a profile can hold (documents.js)
app.locals.docTypes = require('./documents').TYPES;
// Upload size limit in MB for a form field, for help text such as "up to 50 MB"
const { UPLOADS, FILE_LIMIT_MB } = require('./storage');
app.locals.uploadMB = purpose => Math.round(UPLOADS[purpose].max / (1024 * 1024));
// Largest single file storage accepts (a SCORM package's files are checked against it while unzipping)
app.locals.storageFileMB = FILE_LIMIT_MB;

app.use(express.static(path.join(__dirname, 'public'), { maxAge: '7d' }));
// Uploaded files live in Supabase Storage (storage.js): public ones are linked directly, while evidence and policies
// are only handed out as short-lived links after a permission check in routes/portal.js and routes/admin.js
// SCORM package files, played inside lessons: signed addresses, so no session or database work per file
app.use('/scorm-content', require('./routes/scorm-content'));

app.use(express.urlencoded({ extended: false, limit: '2mb' }));
app.use(session({
  store: new DbSessionStore(),
  secret: process.env.SESSION_SECRET || 'dev-only-secret-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 1000 * 60 * 60 * 24 * 7 },
}));
// Store the session before redirecting. express-session otherwise sends the redirect while its save to the database
// is still in flight, so the browser's next request can arrive first and lose the login or the flash message.
app.use((req, res, next) => {
  const redirect = res.redirect.bind(res);
  res.redirect = (...args) => (req.session ? req.session.save(err => (err ? next(err) : redirect(...args))) : redirect(...args));
  next();
});
app.use(locals);
// Every form carries a CSRF token (files are uploaded straight to storage, so there are no multipart forms)
app.use(csrf);

app.use('/', require('./routes/public'));
app.use('/', require('./routes/auth'));
app.use('/portal', require('./routes/portal'));
app.use('/admin', require('./routes/admin'));
app.use('/certificates', require('./routes/certificates'));

// The page layout needs these; set safe defaults in case the request failed before `locals` ran
// (for example when the database can't be reached while loading the session)
function pageDefaults(req, res) {
  for (const [key, value] of Object.entries({ user: null, flash: null, csrf: '', path: req.path })) {
    if (res.locals[key] === undefined) res.locals[key] = value;
  }
}
app.use((req, res) => { pageDefaults(req, res); res.status(404).render('public/error', { title: 'Page not found', message: 'We couldn’t find that page. It may have moved — try the course list.' }); });
app.use((err, req, res, next) => {
  console.error(err);
  // The page already went out (e.g. saving the session failed afterwards): sending another would crash the server
  if (res.headersSent) return;
  pageDefaults(req, res);
  res.status(500).render('public/error', { title: 'Something went wrong', message: 'The server hit an error. Please try again in a moment.' });
});

module.exports = app;

// Run directly (npm start / npm run dev): listen on a port. On Vercel, api/index.js hands each request to the app.
if (require.main === module) {
  const port = process.env.PORT || 3000;
  // Express 5 calls this with an error if listening fails (e.g. the port is still in use).
  app.listen(port, err => {
    if (err) {
      console.error(err.code === 'EADDRINUSE'
        ? `Port ${port} is already in use: stop the other server (or set PORT) and try again.`
        : `Could not start the server: ${err.message}`);
      process.exitCode = 1;
      return;
    }
    console.log(`Horizon College site running on http://localhost:${port}`);
  });
}
