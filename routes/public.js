const router = require('express').Router();
const { db } = require('../db');
const { flash } = require('../middleware');
const { sendMail } = require('../mailer');
const spam = require('../spam-guard');

router.use((req, res, next) => { res.locals.formToken = spam.formToken; next(); });
const TOO_MANY = 'You’ve sent several messages in the last few minutes. Please wait 15 minutes and try again, or email us.';
const STALE = 'This page was open for a long time, so please check your details and send it again.';

const courseSelect = `SELECT c.*, ab.name AS body_name, ab.slug AS body_slug, ab.logo AS body_logo
  FROM courses c LEFT JOIN awarding_bodies ab ON ab.id = c.awarding_body_id`;

const bodiesWithCounts = () => db.all(`SELECT ab.*, (SELECT COUNT(*) FROM courses c WHERE c.awarding_body_id=ab.id AND c.published=1) AS course_count
  FROM awarding_bodies ab ORDER BY ab.name`);

router.get('/', async (req, res) => {
  const [featured, bodies, published] = await Promise.all([
    db.all(`${courseSelect} WHERE c.published=1 AND c.featured=1 ORDER BY c.created_at DESC LIMIT 6`),
    bodiesWithCounts(),
    db.get('SELECT COUNT(*) c FROM courses WHERE published=1'),
  ]);
  const counts = { courses: published.c, bodies: bodies.length };
  res.render('public/home', { title: 'Build skills. Gain qualifications.', featured, bodies, counts });
});

router.get('/courses', async (req, res) => {
  const { q = '', body = '', level = '' } = req.query;
  const where = ['c.published=1'];
  const params = {};
  if (q) { where.push('(c.title ILIKE @q OR c.summary ILIKE @q)'); params.q = `%${q}%`; }
  if (body) { where.push('ab.slug=@body'); params.body = body; }
  if (level) { where.push('c.level=@level'); params.level = level; }
  const [courses, bodies, levelRows] = await Promise.all([
    db.all(`${courseSelect} WHERE ${where.join(' AND ')} ORDER BY c.level NULLS FIRST, c.title`, params),
    db.all('SELECT name, slug FROM awarding_bodies ORDER BY name'),
    db.all("SELECT DISTINCT level FROM courses WHERE published=1 AND level IS NOT NULL AND level<>'' ORDER BY level"),
  ]);
  const levels = levelRows.map(r => r.level);
  res.render('public/courses', { title: 'Courses', courses, bodies, levels, filters: { q, body, level } });
});

router.get('/courses/:slug', async (req, res, next) => {
  const course = await db.get(`${courseSelect} WHERE c.slug=? AND c.published=1`, req.params.slug);
  if (!course) return next();
  const [modules, lessonCounts, enrolment, related] = await Promise.all([
    db.all('SELECT * FROM modules WHERE course_id=? ORDER BY position, id', course.id),
    db.all('SELECT m.id, COUNT(l.id) n FROM modules m LEFT JOIN lessons l ON l.module_id=m.id WHERE m.course_id=? GROUP BY m.id', course.id),
    req.user ? db.get('SELECT * FROM enrolments WHERE user_id=? AND course_id=?', req.user.id, course.id) : null,
    db.all(`${courseSelect} WHERE c.published=1 AND c.id<>? AND c.awarding_body_id IS NOT DISTINCT FROM ? LIMIT 3`, course.id, course.awarding_body_id),
  ]);
  const countMap = Object.fromEntries(lessonCounts.map(r => [r.id, r.n]));
  res.render('public/course', { title: course.title, course, modules, countMap, enrolment, related });
});

router.get('/awarding-bodies', async (req, res) => {
  const bodies = await bodiesWithCounts();
  res.render('public/bodies', { title: 'Awarding bodies', bodies });
});

router.get('/awarding-bodies/:slug', async (req, res, next) => {
  const body = await db.get('SELECT * FROM awarding_bodies WHERE slug=?', req.params.slug);
  if (!body) return next();
  const courses = await db.all(`${courseSelect} WHERE c.published=1 AND c.awarding_body_id=? ORDER BY c.level NULLS FIRST, c.title`, body.id);
  res.render('public/body', { title: body.name, body, courses });
});

// Enrolment form: name, date of birth, postcode, course (+ email and phone so the team can reply)
const enrolCourses = () => db.all('SELECT id, title, slug FROM courses WHERE published=1 ORDER BY title');
router.get('/enrol', async (req, res) => {
  const courses = await enrolCourses();
  const selected = courses.find(c => c.slug === req.query.course);
  res.render('public/enrol', { title: 'Enrol', courses, selectedId: selected ? selected.id : '', values: {}, errors: [] });
});

router.post('/enrol', async (req, res) => {
  const v = {
    name: (req.body.name || '').trim(), email: (req.body.email || '').trim(), phone: (req.body.phone || '').trim(),
    dob: req.body.dob || '', postcode: (req.body.postcode || '').trim().toUpperCase(),
    course_id: Number(req.body.course_id) || null, message: (req.body.message || '').trim(),
  };
  const errors = [];
  const verdict = spam.check(req.body, v.message);
  if (verdict === 'bot') return res.render('public/enrol-done', { title: 'Enrolment received', name: v.name, course: { title: 'your chosen course' } });
  if (verdict === 'stale') errors.push(STALE);
  if (!v.name) errors.push('Enter your full name.');
  if (v.name.length > 100 || v.email.length > 254 || v.phone.length > 30 || v.message.length > 5000) errors.push('One of your answers is too long.');
  if (!v.dob) errors.push('Enter your date of birth.');
  if (!/^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/.test(v.postcode)) errors.push('Enter a valid UK postcode, for example E1 6AN.');
  if (!v.email || !/^\S+@\S+\.\S+$/.test(v.email)) errors.push('Enter an email address so we can reply.');
  const course = v.course_id ? await db.get('SELECT id,title FROM courses WHERE id=?', v.course_id) : null;
  if (!course) errors.push('Choose the course you’re interested in.');
  if (!errors.length && await spam.tooMany(req.ip)) errors.push(TOO_MANY);

  if (errors.length) {
    const courses = await enrolCourses();
    return res.status(422).render('public/enrol', { title: 'Enrol', courses, selectedId: v.course_id, values: v, errors });
  }

  await db.run('INSERT INTO enquiries (name,email,phone,dob,postcode,course_id,message) VALUES (@name,@email,@phone,@dob,@postcode,@course_id,@message)', v);
  if (req.user) {
    await db.run("INSERT INTO enrolments (user_id,course_id,status) VALUES (?,?,'pending') ON CONFLICT DO NOTHING", req.user.id, course.id);
  }
  await sendMail({
    to: process.env.NOTIFY_EMAIL || 'info@horizoncollegelondon.com',
    replyTo: v.email,
    subject: `New enrolment enquiry: ${course.title}`,
    text: `Name: ${v.name}\nDate of birth: ${v.dob}\nPostcode: ${v.postcode}\nEmail: ${v.email}\nPhone: ${v.phone}\nCourse: ${course.title}\n\n${v.message}`,
  });
  res.render('public/enrol-done', { title: 'Enrolment received', name: v.name, course });
});

// Public certificate check (the QR code on each certificate opens this): only the name, course and date are shown
router.get('/verify', (req, res) => {
  const code = String(req.query.code || '').trim().toUpperCase();
  if (code) return res.redirect(`/verify/${encodeURIComponent(code)}`);
  res.render('public/verify', { title: 'Check a certificate', code: '', cert: null, searched: false });
});
router.get('/verify/:code', async (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase().slice(0, 40);
  const cert = /^HCL-\d{4}-[A-Z0-9]{6}$/.test(code)
    ? await db.get('SELECT code, learner_name, course_title, course_level, hours, completed_on, issued_at, revoked_at FROM certificates WHERE code=?', code)
    : null;
  res.set('X-Robots-Tag', 'noindex');
  res.render('public/verify', { title: 'Check a certificate', code, cert, searched: true, longDate: require('../certificates').longDate });
});

router.get('/contact', (req, res) => res.render('public/contact', { title: 'Contact' }));
router.post('/contact', async (req, res) => {
  const name = String(req.body.name || '').trim(), email = String(req.body.email || '').trim(), message = String(req.body.message || '').trim();
  const sent = () => { flash(req, 'success', 'Message sent. We’ll reply within one working day.'); res.redirect('/contact'); };
  const refuse = text => { flash(req, 'error', text); res.redirect('/contact'); };
  const verdict = spam.check(req.body, message);
  if (verdict === 'bot') return sent(); // look the same as a real send, so bots learn nothing
  if (verdict === 'stale') return refuse(STALE);
  if (!name || !email || !message) return refuse('Fill in your name, email and message.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return refuse('Enter a valid email address so we can reply.');
  if (name.length > 100 || message.length > 5000) return refuse('Keep your name under 100 characters and your message under 5,000.');
  if (await spam.tooMany(req.ip)) return refuse(TOO_MANY);
  await db.run('INSERT INTO enquiries (name,email,message) VALUES (?,?,?)', name, email, message);
  await sendMail({ to: process.env.NOTIFY_EMAIL || 'info@horizoncollegelondon.com', replyTo: email, subject: `Website message from ${name.replace(/\s+/g, ' ')}`, text: message });
  sent();
});

module.exports = router;
