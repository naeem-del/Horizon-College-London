// Certificates of completion: issuing (automatically when a learner finishes a course that has certificates switched
// on, or by staff), revoking, who may see one, and drawing the PDF. A certificate stores its own copy of the name and
// course details, so the PDF is drawn from the database each time: nothing is kept in storage.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { PDFDocument, rgb } = require('pdf-lib');
const fontkit = require('@pdf-lib/fontkit');
const QRCode = require('qrcode');
const { db } = require('./db');
const learning = require('./learning');
const { sendMail } = require('./mailer');

const SITE = (process.env.SITE_URL || 'http://localhost:3000').replace(/\/$/, '');
const verifyUrl = code => `${SITE}/verify/${code}`;
const viewUrl = code => `${SITE}/certificates/${code}`;
const longDate = d => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' });
const fullName = u => [u.first_name, u.last_name].filter(Boolean).join(' ').trim() || u.name;

// HCL-2026-7F3K9Q: letters and digits that can't be mistaken for each other (no 0/O, 1/I/L)
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const newCode = () => `HCL-${new Date().getFullYear()}-${Array.from(crypto.randomBytes(6), b => ALPHABET[b % ALPHABET.length]).join('')}`;

const valid = (userId, courseId) => db.get('SELECT * FROM certificates WHERE user_id=? AND course_id=? AND revoked_at IS NULL', userId, courseId);

// Issues a certificate (or returns the valid one already there): { cert, created }, or null if the user or course is gone.
// The learner is emailed a link when a new one is issued.
async function issue(userId, courseId, { by = null } = {}) {
  const existing = await valid(userId, courseId);
  if (existing) return { cert: existing, created: false };
  const [u, c] = await Promise.all([
    db.get('SELECT id, name, first_name, last_name, email FROM users WHERE id=?', userId),
    db.get('SELECT * FROM courses WHERE id=?', courseId),
  ]);
  if (!u || !c) return null;
  let cert = null;
  for (let attempt = 0; attempt < 5 && !cert; attempt++) {
    try {
      cert = await db.get(`INSERT INTO certificates (code,user_id,course_id,learner_name,course_title,course_level,hours,signatory,signatory_title,issued_by)
        VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT (user_id, course_id) WHERE revoked_at IS NULL DO NOTHING RETURNING *`,
      newCode(), u.id, c.id, fullName(u), c.title, c.level || null, c.certificate_hours || null, c.certificate_signatory || null, c.certificate_signatory_title || null, by);
      if (!cert) return { cert: await valid(userId, courseId), created: false }; // issued by someone else a moment ago
    } catch (err) {
      if (!db.isUnique(err)) throw err; // a code collision: try another code
    }
  }
  if (!cert) throw new Error('Could not create a unique certificate number. Please try again.');
  if (u.email) {
    await sendMail({
      to: u.email,
      subject: `Your certificate: ${c.title}`,
      text: `Hello ${u.first_name || u.name},\n\nCongratulations on completing ${c.title}. Your certificate is ready to view and download.\n\n${viewUrl(cert.code)}\n\nCertificate number: ${cert.code}\nAnyone can check it at ${verifyUrl(cert.code)}`,
    });
  }
  return { cert, created: true };
}

// A learner has finished a course when everything set for them is done and every assignment has been accepted.
// Then their enrolment is marked completed and, if the course gives certificates, one is issued.
async function completeIfDone(userId, courseId) {
  const enrolment = await db.get('SELECT status FROM enrolments WHERE user_id=? AND course_id=?', userId, courseId);
  if (!enrolment || !['active', 'completed'].includes(enrolment.status)) return null;
  const lessons = await learning.visibleLessons(userId, courseId);
  const finished = lessons.length > 0 && lessons.every(l => l.done && (l.kind !== 'assignment' || l.sub_status === 'accepted'));
  if (!finished) return null;
  await db.run("UPDATE enrolments SET status='completed' WHERE user_id=? AND course_id=? AND status='active'", userId, courseId);
  const course = await db.get('SELECT certificate_enabled FROM courses WHERE id=?', courseId);
  return course && course.certificate_enabled ? issue(userId, courseId) : null;
}

const revoke = (id, reason) => db.get("UPDATE certificates SET revoked_at=now(), revoke_reason=? WHERE id=? AND revoked_at IS NULL RETURNING *", String(reason || '').trim() || null, id);

// The learner it belongs to, admins, and tutors on the course may open a certificate
async function canSee(user, cert) {
  if (!user || !cert) return false;
  if (user.id === cert.user_id || user.role === 'admin') return true;
  return user.role === 'tutor' && !!(await db.get('SELECT 1 FROM course_staff WHERE course_id=? AND user_id=?', cert.course_id, user.id));
}

const qrSvg = code => QRCode.toString(verifyUrl(code), { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#14213D', light: '#FFFFFF' } });

// ---------- PDF ----------
const ASSETS = path.join(__dirname, 'assets', 'certificate');
const read = f => fs.readFileSync(path.join(ASSETS, f));
let files; // fonts and logo, read once per server instance
const hex = h => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
const C = { navy: hex('#14213D'), navy2: hex('#22335C'), gold: hex('#F2A93B'), goldDeep: hex('#C9821A'), dawn: hex('#FDF1DC'), dawnSoft: hex('#FEF7EC'), ink: hex('#1B2233'), slate: hex('#5A6478'), white: rgb(1, 1, 1) };
const MM = 72 / 25.4;
const W = 297 * MM, H = 210 * MM;

async function pdf(cert) {
  files = files || { serif: read('YoungSerif-Regular.ttf'), regular: read('Figtree-Regular.ttf'), semibold: read('Figtree-SemiBold.ttf'), bold: read('Figtree-Bold.ttf'), logo: read('logo.png') };
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(`Certificate: ${cert.course_title}`); doc.setAuthor('Horizon College London'); doc.setSubject(`Certificate ${cert.code}`);
  const [serif, regular, semibold, bold] = await Promise.all([files.serif, files.regular, files.semibold, files.bold].map(f => doc.embedFont(f, { subset: true })));
  const logo = await doc.embedPng(files.logo);
  const page = doc.addPage([W, H]);
  const y = mmFromTop => H - mmFromTop * MM; // positions are measured from the top, like the design

  // Text helpers: letter spacing, centring and shrinking to fit
  const widthOf = (s, font, size, spacing = 0) => font.widthOfTextAtSize(s, size) + spacing * Math.max(0, s.length - 1);
  const draw = (s, { font, size, color, x, top, align = 'center', spacing = 0 }) => {
    const w = widthOf(s, font, size, spacing);
    let cx = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
    if (!spacing) return page.drawText(s, { x: cx, y: y(top), size, font, color });
    for (const ch of s) { page.drawText(ch, { x: cx, y: y(top), size, font, color }); cx += font.widthOfTextAtSize(ch, size) + spacing; }
  };
  const fit = (s, font, size, maxW, min) => { while (size > min && widthOf(s, font, size) > maxW) size -= 0.5; return size; };
  // Draws "a · b · c" pieces of different weights centred on one line
  const drawRun = (pieces, size, top) => {
    const total = pieces.reduce((w, p) => w + p.font.widthOfTextAtSize(p.text, size), 0);
    let x = W / 2 - total / 2;
    for (const p of pieces) { page.drawText(p.text, { x, y: y(top), size, font: p.font, color: p.color }); x += p.font.widthOfTextAtSize(p.text, size); }
  };

  // Rising sun on the horizon (only the part above the line shows)
  const cx = W / 2, horizon = 150;
  page.drawCircle({ x: cx, y: y(horizon), size: 80 * MM, color: C.dawnSoft });
  page.drawCircle({ x: cx, y: y(horizon), size: 72 * MM, color: C.dawn });
  page.drawRectangle({ x: 0, y: 0, width: W, height: (210 - horizon) * MM, color: C.white }); // hides the half below the line
  const segs = 60;
  for (let i = 0; i < segs; i++) { // the line fades out at both ends
    const seg = (W - 48 * MM) / segs, edge = Math.min(i, segs - 1 - i);
    page.drawRectangle({ x: 24 * MM + i * seg, y: y(horizon) - 0.3 * MM, width: seg + 0.2, height: 0.6 * MM, color: C.gold, opacity: Math.min(1, (edge + 1) / 9) });
  }

  // Frame: navy border, thin gold line inside it, gold corners
  page.drawRectangle({ x: 10.1 * MM, y: 10.1 * MM, width: W - 20.2 * MM, height: H - 20.2 * MM, borderColor: C.navy, borderWidth: 2.2 * MM });
  page.drawRectangle({ x: 14.05 * MM, y: 14.05 * MM, width: W - 28.1 * MM, height: H - 28.1 * MM, borderColor: C.gold, borderWidth: 0.5 * MM });
  const arm = 16 * MM, t = 1.2 * MM, o = 15 * MM;
  for (const [x, yy, dx, dy] of [[o, H - o, 1, -1], [W - o, H - o, -1, -1], [o, o, 1, 1], [W - o, o, -1, 1]]) {
    page.drawRectangle({ x: dx > 0 ? x : x - arm, y: dy < 0 ? yy - t : yy, width: arm, height: t, color: C.gold });
    page.drawRectangle({ x: dx > 0 ? x : x - t, y: dy < 0 ? yy - arm : yy, width: t, height: arm, color: C.gold });
  }

  // College name and logo
  const brandSize = 7.4 * MM, brandW = serif.widthOfTextAtSize('Horizon College', brandSize), logoS = 19 * MM, gap = 4 * MM;
  const bx = cx - (logoS + gap + brandW) / 2;
  page.drawImage(logo, { x: bx, y: y(23 + 19), width: logoS, height: logoS });
  draw('Horizon College', { font: serif, size: brandSize, color: C.navy, x: bx + logoS + gap, top: 32.5, align: 'left' });
  draw('LONDON', { font: regular, size: 3.3 * MM, color: C.slate, x: bx + logoS + gap, top: 37, align: 'left', spacing: 0.25 * 3.3 * MM });

  draw('Certificate of Completion', { font: serif, size: 13 * MM, color: C.navy, x: cx, top: 63 });
  draw('THIS IS TO CERTIFY THAT', { font: bold, size: 3.6 * MM, color: C.goldDeep, x: cx, top: 74, spacing: 0.42 * 3.6 * MM });

  // Learner's name, underlined in gold
  const nameSize = fit(cert.learner_name, serif, 15 * MM, 210 * MM, 8 * MM);
  draw(cert.learner_name, { font: serif, size: nameSize, color: C.navy, x: cx, top: 99 });
  const lineW = Math.max(120 * MM, serif.widthOfTextAtSize(cert.learner_name, nameSize) + 24 * MM);
  page.drawRectangle({ x: cx - lineW / 2, y: y(105), width: lineW, height: 0.4 * MM, color: C.gold, opacity: 0.8 });

  draw('has successfully completed the course', { font: regular, size: 4.4 * MM, color: C.slate, x: cx, top: 114 });

  // Course title: one line, or two balanced lines for long titles
  let titleSize = 8 * MM, lines = [cert.course_title];
  if (widthOf(cert.course_title, serif, titleSize) > 225 * MM) {
    const words = cert.course_title.split(' ');
    let best = null;
    for (let i = 1; i < words.length; i++) {
      const pair = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
      const widest = Math.max(...pair.map(s => widthOf(s, serif, titleSize)));
      if (!best || widest < best.widest) best = { pair, widest };
    }
    lines = best ? best.pair : lines;
    titleSize = fit(lines.reduce((a, b) => (widthOf(a, serif, titleSize) > widthOf(b, serif, titleSize) ? a : b)), serif, 6.6 * MM, 225 * MM, 4.5 * MM);
  }
  const titleTop = lines.length === 1 ? 126 : 123;
  lines.forEach((s, i) => draw(s, { font: serif, size: titleSize, color: C.navy2, x: cx, top: titleTop + i * 7.2 }));

  // Level · hours · date
  const metaSize = 4 * MM, sep = { text: '  ·  ', font: regular, color: C.slate };
  const meta = [];
  if (cert.course_level) meta.push({ text: cert.course_level, font: regular, color: C.slate }, sep);
  if (cert.hours) meta.push({ text: cert.hours, font: semibold, color: C.ink }, sep);
  meta.push({ text: 'Completed on ', font: regular, color: C.slate }, { text: longDate(cert.completed_on), font: semibold, color: C.ink });
  drawRun(meta, metaSize, lines.length === 1 ? 134 : 138);

  // Signature (left)
  const left = 30 * MM;
  if (cert.signatory) draw(cert.signatory, { font: serif, size: fit(cert.signatory, serif, 6.2 * MM, 80 * MM, 3.5 * MM), color: C.navy2, x: left, top: 173, align: 'left' });
  page.drawRectangle({ x: left, y: y(176.5), width: 80 * MM, height: 0.4 * MM, color: C.navy });
  draw(cert.signatory || 'Horizon College London', { font: semibold, size: 3.9 * MM, color: C.ink, x: left, top: 181.5, align: 'left' });
  draw(cert.signatory_title || 'Authorised signatory', { font: regular, size: 3.6 * MM, color: C.ink, x: left, top: 186.5, align: 'left' });

  // Seal (centre)
  const sealY = y(172.5);
  page.drawCircle({ x: cx, y: sealY, size: 16.8 * MM, color: C.gold });
  page.drawCircle({ x: cx, y: sealY, size: 16.2 * MM, color: C.white });
  page.drawCircle({ x: cx, y: sealY, size: 15 * MM, color: C.navy });
  draw('HCL', { font: serif, size: 5.6 * MM, color: C.white, x: cx, top: 171 });
  draw('VERIFIED', { font: bold, size: 2.6 * MM, color: C.gold, x: cx, top: 176, spacing: 0.14 * 2.6 * MM });
  draw('CERTIFICATE', { font: bold, size: 2.6 * MM, color: C.gold, x: cx, top: 179.6, spacing: 0.14 * 2.6 * MM });

  // Certificate number and a QR code to the check page (right)
  const qr = QRCode.create(verifyUrl(cert.code), { errorCorrectionLevel: 'M' });
  const n = qr.modules.size, box = 22 * MM, pad = 1.6 * MM, cell = (box - 2 * pad) / n;
  const qx = W - 30 * MM - box, qTop = 166;
  page.drawRectangle({ x: qx, y: y(qTop + 22), width: box, height: box, color: C.white, borderColor: C.navy, borderWidth: 0.35 * MM });
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (qr.modules.get(r, c)) page.drawRectangle({ x: qx + pad + c * cell, y: y(qTop) - pad - (r + 1) * cell, width: cell + 0.05, height: cell + 0.05, color: C.navy });
  }
  const tx = qx - 4 * MM;
  draw('Certificate no.', { font: regular, size: 3.3 * MM, color: C.slate, x: tx, top: 178, align: 'right' });
  draw(cert.code, { font: bold, size: 3.9 * MM, color: C.ink, x: tx, top: 183, align: 'right', spacing: 0.04 * 3.9 * MM });
  draw(`Verify at ${SITE.replace(/^https?:\/\//, '')}/verify`, { font: regular, size: 3.3 * MM, color: C.slate, x: tx, top: 187.5, align: 'right' });

  return Buffer.from(await doc.save());
}

module.exports = { issue, completeIfDone, revoke, canSee, pdf, qrSvg, longDate, verifyUrl, viewUrl };
