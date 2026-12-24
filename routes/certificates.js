// Viewing and downloading a certificate: the learner it belongs to, admins and tutors on the course.
// Anyone else is told it doesn't exist; the public check is /verify/:code (routes/public.js).
const router = require('express').Router();
const { db } = require('../db');
const { requireLogin } = require('../middleware');
const certificates = require('../certificates');

router.use(requireLogin);

async function load(req, res, next) {
  const cert = await db.get('SELECT * FROM certificates WHERE code=?', String(req.params.code || '').toUpperCase());
  if (!(await certificates.canSee(req.user, cert))) return next('route');
  req.cert = cert;
  next();
}

router.get('/:code', load, async (req, res) => {
  const cert = req.cert;
  const course = cert.course_id ? await db.get('SELECT slug FROM courses WHERE id=?', cert.course_id) : null;
  res.render('certificates/view', {
    cert, course, qr: await certificates.qrSvg(cert.code), completed: certificates.longDate(cert.completed_on),
    verifyHost: certificates.verifyUrl('').replace(/^https?:\/\//, '').replace(/\/$/, ''),
    back: req.user.role === 'student' ? (course ? `/portal/courses/${course.slug}` : '/portal') : `/admin/students/${cert.user_id}`,
  });
});

router.get('/:code/download', load, async (req, res) => {
  const file = await certificates.pdf(req.cert);
  const name = `${req.cert.learner_name} - ${req.cert.course_title}`.replace(/[^\w\- ]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 100) || 'certificate';
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `${req.query.inline ? 'inline' : 'attachment'}; filename="${name}.pdf"`,
    'Cache-Control': 'private, no-store',
  });
  res.send(file);
});

module.exports = router;
