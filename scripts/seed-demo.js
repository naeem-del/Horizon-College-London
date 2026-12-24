// Fills the DEV database with realistic dummy data for testing: staff, learners, courses with modules, lessons and
// assignments, batches with learner numbers, progress, evidence at every review stage, enquiries, policies and
// profile documents. Placeholder PDFs are uploaded to dev storage so every download link works.
//
//   npm run seed:demo            fills an empty database (does nothing if accounts already exist)
//   npm run seed:demo -- --reset empties every table first, then fills it again
//
// It refuses to run against the live project (see scripts/env-guard.js).
require('dotenv').config({ quiet: true });
require('./env-guard').refuseLive('the demo data script');
const bcrypt = require('bcryptjs');
const { db, slugify } = require('../db');
const { client: storage } = require('../storage');

const reset = process.argv.includes('--reset');
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@test.local';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'DevAdmin123!';
const STAFF_PASSWORD = 'Tutor123!', LEARNER_PASSWORD = 'Student123!';

const daysFromNow = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const daysAgo = n => new Date(Date.now() - n * 86400000).toISOString();

// A one-page PDF with a line of text, used for every placeholder file
function pdf(text) {
  const stream = `BT /F1 18 Tf 72 720 Td (${text.replace(/[()\\]/g, '')}) Tj ET`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let body = '%PDF-1.4\n';
  const offsets = objs.map((o, i) => { const at = body.length; body += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = body.length;
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  return Buffer.from(`${body}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}
async function upload(folder, name, text) {
  const { error } = await storage.storage.from('private').upload(`${folder}/${name}`, pdf(text), { contentType: 'application/pdf', upsert: true });
  if (error) throw new Error(`Uploading ${folder}/${name} to dev storage failed: ${error.message}. Run npm run setup-storage first.`);
  return name;
}

const courses = [
  { title: 'Level 4 NVQ Diploma in Business Administration', level: 'Level 4', type: 'NVQ Diploma', duration: '9–12 months', mode: 'Online, work-based', featured: 1,
    summary: 'For experienced administrators who manage processes, people or projects in a business setting.',
    modules: [
      ['Getting started', [['Welcome and how your NVQ works', 'lesson'], ['Your learning agreement', 'assignment']]],
      ['Manage business processes', [['Understanding business processes', 'lesson'], ['Evidence: process improvement', 'assignment']]],
      ['Communicate in a business environment', [['Writing for different audiences', 'lesson'], ['Evidence: business communication', 'assignment']]],
    ] },
  { title: 'Level 3 Award in Education and Training', level: 'Level 3', type: 'Award', duration: '6–8 weeks', mode: 'Online', featured: 1,
    summary: 'The entry qualification for anyone who wants to teach or train adults.',
    modules: [
      ['Roles and responsibilities', [['The role of a teacher', 'lesson'], ['Legislation and codes of practice', 'lesson'], ['Assignment 1: roles and boundaries', 'assignment']]],
      ['Inclusive teaching', [['Planning inclusive sessions', 'lesson'], ['Assignment 2: session plan', 'assignment']]],
    ] },
  { title: 'Fire Safety Awareness', level: 'Level 2', type: 'Short course', duration: '1 day', mode: 'Online, self-paced', featured: 1,
    summary: 'Understand fire hazards, prevention and what to do if a fire breaks out at work.',
    modules: [['Fire safety basics', [['How fires start and spread', 'lesson'], ['Fire prevention at work', 'lesson'], ['Evacuation procedures', 'lesson']]]] },
  { title: 'Level 5 Diploma in Management and Leadership', level: 'Level 5', type: 'Diploma', duration: '12 months', mode: 'Online', featured: 0,
    summary: 'For managers who want a recognised qualification in leading people and managing change.', modules: [] },
  { title: 'Draft: Level 2 Certificate in Customer Service', level: 'Level 2', type: 'Certificate', duration: '3 months', mode: 'Online', featured: 0, published: 0,
    summary: 'An unpublished course, to test how drafts are hidden from the website.', modules: [['Unit 1', [['Introduction', 'lesson']]]] },
];

const learners = [
  ['Demo Student', 'student@example.com'], ['Amira Patel', 'amira.patel@example.com'], ['Ben Okafor', 'ben.okafor@example.com'],
  ['Chloe Martin', 'chloe.martin@example.com'], ['Daniel Novak', 'daniel.novak@example.com'], ['Ella Wright', 'ella.wright@example.com'],
  ['Farhan Ali', 'farhan.ali@example.com'], ['Grace Liu', 'grace.liu@example.com'], ['Harry Evans', 'harry.evans@example.com'],
  ['Isla Thompson', 'isla.thompson@example.com'],
];

(async () => {
  if (reset) {
    const tables = (await db.all("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename<>'schema_migrations'")).map(r => `public.${r.tablename}`);
    await db.run(`TRUNCATE ${tables.join(', ')} RESTART IDENTITY CASCADE`);
    console.log(`Emptied ${tables.length} tables.`);
  } else if ((await db.get('SELECT COUNT(*) c FROM users')).c > 0) {
    console.log('The dev database already has accounts, so nothing was added. Use npm run seed:demo -- --reset to start again.');
    return;
  }

  console.log('Uploading placeholder files to dev storage...');
  const evidenceFile = await upload('evidence', 'demo-evidence.pdf', 'Demo evidence - dummy file for testing');
  const policyFile = await upload('policies', 'demo-policy.pdf', 'Demo policy - dummy file for testing');
  const documentFile = await upload('documents', 'demo-document.pdf', 'Demo profile document - dummy file for testing');

  const staffHash = bcrypt.hashSync(STAFF_PASSWORD, 10), learnerHash = bcrypt.hashSync(LEARNER_PASSWORD, 10);
  await db.tx(async t => {
    const user = async (name, email, role, hash, extra = {}) => (await t.get(`INSERT INTO users (name,first_name,last_name,email,password_hash,role,phone,dob,postcode)
      VALUES (?,?,?,?,?,?,?,?,?) RETURNING id`, name, name.split(' ')[0], name.split(' ').slice(1).join(' '), email, hash, role,
      extra.phone || null, extra.dob || null, extra.postcode || null)).id;

    const admin = await user('Site Admin', ADMIN_EMAIL, 'admin', bcrypt.hashSync(ADMIN_PASSWORD, 10));
    const tutors = [await user('Tara Tutor', 'tutor@example.com', 'tutor', staffHash), await user('Sam Assessor', 'assessor@example.com', 'tutor', staffHash)];
    const students = [];
    for (const [i, [name, email]] of learners.entries()) {
      students.push(await user(name, email, 'student', learnerHash, { phone: `07700 900${String(100 + i)}`, dob: `199${i % 10}-0${(i % 9) + 1}-1${i % 9}`, postcode: ['E1 6AN', 'N1 9GU', 'SE1 7PB', 'W2 1JB', 'E17 5DR'][i % 5] }));
    }

    const focus = (await t.get('INSERT INTO awarding_bodies (name,slug,website,description) VALUES (?,?,?,?) RETURNING id', 'Focus Awards', 'focus-awards',
      'https://www.focusawards.org.uk', 'An Ofqual-regulated awarding organisation offering vocational qualifications on the RQF.')).id;
    const demoBody = (await t.get('INSERT INTO awarding_bodies (name,slug,website,description) VALUES (?,?,?,?) RETURNING id', 'Demo Awarding Body', 'demo-awarding-body',
      'https://example.com', 'A made-up awarding body for testing.')).id;

    // Courses, modules and lessons; assignments get a deadline and marks
    const made = [];
    for (const [ci, c] of courses.entries()) {
      const courseId = (await t.get(`INSERT INTO courses (title,slug,awarding_body_id,level,qualification_type,duration,study_mode,price,summary,description,
          entry_requirements,assessment,published,featured,sequential) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
        c.title, slugify(c.title), ci === 2 ? demoBody : focus, c.level, c.type, c.duration, c.mode, ci === 2 ? 49 : 0, c.summary,
        `${c.summary}\n\nThis is dummy course text for testing.`, 'No formal entry requirements (dummy text).', 'Portfolio of evidence (dummy text).',
        c.published === 0 ? 0 : 1, c.featured, ci === 0 ? 1 : 0)).id;
      const lessons = [];
      for (const [mi, [mTitle, items]] of c.modules.entries()) {
        const moduleId = (await t.get('INSERT INTO modules (course_id,title,position) VALUES (?,?,?) RETURNING id', courseId, mTitle, mi + 1)).id;
        for (const [li, [title, kind]] of items.entries()) {
          const task = kind === 'assignment';
          const id = (await t.get(`INSERT INTO lessons (module_id,title,kind,content,position,due_date,total_marks,video_url) VALUES (?,?,?,?,?,?,?,?) RETURNING id`,
            moduleId, title, kind, task ? 'Upload your evidence for this task with a short reflective account (dummy text).' : `Dummy lesson content for “${title}”.\n\nA second paragraph of dummy text.`,
            li + 1, task ? daysFromNow(7 * (mi + 1) - 10) : null, task ? 100 : null, !task && li === 0 && mi === 0 ? 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' : null)).id;
          lessons.push({ id, kind });
        }
      }
      made.push({ id: courseId, lessons });
    }
    const [nvq, aet, fire] = made;

    // Staff on courses
    for (const [courseId, tutor] of [[nvq.id, tutors[0]], [nvq.id, tutors[1]], [aet.id, tutors[0]], [fire.id, tutors[1]]])
      await t.run('INSERT INTO course_staff (course_id,user_id) VALUES (?,?)', courseId, tutor);

    // Two batches on the NVQ, with learner numbers issued in order
    const batch = async (name, code, start) => (await t.get('INSERT INTO batches (course_id,name,code,capacity,start_date,end_date,next_number) VALUES (?,?,?,?,?,?,1) RETURNING id',
      nvq.id, name, code, 12, start, daysFromNow(300))).id;
    const batchA = await batch('January cohort', 'NVQ4-JAN', daysFromNow(-30)), batchB = await batch('March cohort', 'NVQ4-MAR', daysFromNow(30));
    const enrol = async (userId, courseId, status, batchId = null, code = null) => {
      let number = null;
      if (batchId) {
        const b = await t.get('UPDATE batches SET next_number=next_number+1 WHERE id=? RETURNING next_number - 1 AS n', batchId);
        number = `${code}-${String(b.n).padStart(3, '0')}`;
      }
      await t.run('INSERT INTO enrolments (user_id,course_id,status,batch_id,learner_number) VALUES (?,?,?,?,?)', userId, courseId, status, batchId, number);
    };
    for (const [i, s] of students.entries()) {
      if (i < 4) await enrol(s, nvq.id, 'active', batchA, 'NVQ4-JAN');
      else if (i < 6) await enrol(s, nvq.id, 'active', batchB, 'NVQ4-MAR');
      else if (i === 6) await enrol(s, nvq.id, 'pending');
    }
    for (const s of students.slice(0, 3)) await enrol(s, aet.id, 'active');
    await enrol(students[7], aet.id, 'completed');
    for (const s of [students[0], students[8], students[9]]) await enrol(s, fire.id, 'active');

    // Assignment set only for the January batch, and one only for two chosen learners (with an extension)
    const nvqTasks = nvq.lessons.filter(l => l.kind === 'assignment');
    await t.run("UPDATE lessons SET assign_to='batches' WHERE id=?", nvqTasks[2].id);
    await t.run('INSERT INTO assignment_batches (lesson_id,batch_id,due_date) VALUES (?,?,?)', nvqTasks[2].id, batchA, daysFromNow(21));
    const aetTasks = aet.lessons.filter(l => l.kind === 'assignment');
    await t.run("UPDATE lessons SET assign_to='selected' WHERE id=?", aetTasks[1].id);
    await t.run('INSERT INTO assignment_learners (lesson_id,user_id,due_date) VALUES (?,?,?),(?,?,?)', aetTasks[1].id, students[0], daysFromNow(14), aetTasks[1].id, students[1], null);

    // Progress: the demo student is part-way through the NVQ; others at different points
    // One at a time: a transaction's queries share one connection
    const done = async (userId, lessonIds) => { for (const id of lessonIds) await t.run('INSERT INTO lesson_progress (user_id,lesson_id,completed_at) VALUES (?,?,?)', userId, id, daysAgo(5)); };
    const nvqLessons = nvq.lessons.filter(l => l.kind === 'lesson').map(l => l.id);
    await done(students[0], nvqLessons.slice(0, 2));
    await done(students[1], nvqLessons);
    await done(students[2], nvqLessons.slice(0, 1));
    await done(students[8], fire.lessons.map(l => l.id));
    await done(students[0], fire.lessons.map(l => l.id));

    // Certificates: switched on for Fire Safety. The demo learner and Harry have finished it; Harry's first
    // certificate was reissued (so one revoked, one valid). Ella can be given one with "Issue certificate".
    await t.run(`UPDATE courses SET certificate_enabled=1, certificate_signatory='Naeem Ahmed', certificate_signatory_title='Centre Manager, Horizon College London',
      certificate_hours='3 CPD hours' WHERE id=?`, fire.id);
    await t.run("UPDATE enrolments SET status='completed' WHERE course_id=? AND user_id IN (?,?)", fire.id, students[0], students[8]);
    const certificate = (code, userId, name, extra = {}) => t.run(`INSERT INTO certificates (code,user_id,course_id,learner_name,course_title,course_level,hours,signatory,signatory_title,
        completed_on,issued_at,issued_by,revoked_at,revoke_reason) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      code, userId, fire.id, name, 'Fire Safety Awareness', 'Level 2', '3 CPD hours', 'Naeem Ahmed', 'Centre Manager, Horizon College London',
      daysAgo(extra.ago || 5).slice(0, 10), daysAgo(extra.ago || 5), extra.by || null, extra.revoked ? daysAgo(3) : null, extra.revoked || null);
    await certificate('HCL-2026-DEMO01', students[0], 'Demo Student');
    await certificate('HCL-2026-DEMO02', students[8], 'Hary Evans', { ago: 6, revoked: 'Replaced by a reissued certificate (name spelling corrected)' });
    await certificate('HCL-2026-DEMO03', students[8], 'Harry Evans', { ago: 3, by: admin });

    // Evidence at every review stage
    const submit = (userId, lessonId, status, extra = {}) => t.run(`INSERT INTO submissions (user_id,lesson_id,file,original_name,note,status,feedback,mark,marked_by,marked_at,created_at,reviewed_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, userId, lessonId, evidenceFile, extra.name || 'my-evidence.pdf', extra.note || 'Please find my evidence attached (dummy).',
      status, extra.feedback || null, extra.mark ?? null, extra.mark != null || status !== 'submitted' ? tutors[0] : null,
      status !== 'submitted' ? daysAgo(2) : null, daysAgo(extra.ago || 3), status !== 'submitted' ? daysAgo(2) : null);
    await submit(students[0], nvqTasks[0].id, 'accepted', { mark: 78, feedback: 'Well evidenced. Good reflection on your role (dummy feedback).', name: 'learning-agreement.pdf', ago: 10 });
    await submit(students[0], nvqTasks[1].id, 'submitted', { name: 'process-map.pdf', ago: 1 });
    await submit(students[1], nvqTasks[0].id, 'resubmit', { feedback: 'Please add your signature and date on page 2 (dummy feedback).', name: 'agreement-unsigned.pdf' });
    await submit(students[2], nvqTasks[0].id, 'submitted', { name: 'agreement.pdf', ago: 2 });
    await submit(students[1], aetTasks[0].id, 'accepted', { mark: 64, feedback: 'Meets the criteria (dummy feedback).' });

    // Website enquiries in each state
    const enquiry = (name, email, courseId, message, status, extra = {}) => t.run('INSERT INTO enquiries (name,email,phone,dob,postcode,course_id,message,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      name, email, extra.phone || null, extra.dob || null, extra.postcode || null, courseId, message, status, daysAgo(extra.ago || 1));
    await enquiry('Jordan Reed', 'jordan.reed@example.com', fire.id, 'I would like to book Fire Safety for my team of 6.', 'new', { phone: '07700 900500', dob: '1988-04-12', postcode: 'E14 5AB' });
    await enquiry('Priya Shah', 'priya.shah@example.com', nvq.id, '', 'new', { dob: '1992-11-03', postcode: 'N7 8JL', ago: 2 });
    await enquiry('Tom Baker', 'tom.baker@example.com', null, 'Do you offer evening classes?', 'contacted', { ago: 5 });
    await enquiry('Lucy Grant', 'lucy.grant@example.com', aet.id, 'Is there a payment plan?', 'closed', { ago: 12 });
    await enquiry('Isla Thompson', 'isla.thompson@example.com', fire.id, '', 'enrolled', { dob: '1999-02-10', postcode: 'E17 5DR', ago: 20 });

    // Policies and profile documents (placeholder PDFs)
    for (const [title, audience] of [['Safeguarding Policy', 'all'], ['Staff Code of Conduct', 'staff'], ['Learner Complaints Procedure', 'learners']])
      await t.run('INSERT INTO policies (title,description,file,original_name,audience) VALUES (?,?,?,?,?)', title, `${title} (dummy document for testing).`, policyFile, `${slugify(title)}.pdf`, audience);
    await t.run('INSERT INTO user_documents (user_id,kind,title,file,original_name,uploaded_by) VALUES (?,?,?,?,?,?),(?,?,?,?,?,?),(?,?,?,?,?,?)',
      students[0], 'id', 'Passport', documentFile, 'passport.pdf', students[0],
      students[0], 'address', 'Utility bill', documentFile, 'utility-bill.pdf', admin,
      tutors[0], 'dbs', 'DBS certificate', documentFile, 'dbs.pdf', admin);
  });

  console.log('\nDemo data added to the DEV database:');
  console.log('  5 courses (one unpublished), 2 batches, 10 learners, 2 tutors, evidence at every stage, 5 enquiries, 3 policies,');
  console.log('  certificates on Fire Safety Awareness (2 valid, 1 revoked).');
  console.log(`\n  Admin:    ${ADMIN_EMAIL} / ${process.env.ADMIN_PASSWORD ? '(ADMIN_PASSWORD in .env)' : ADMIN_PASSWORD}`);
  console.log(`  Tutors:   tutor@example.com, assessor@example.com / ${STAFF_PASSWORD}`);
  console.log(`  Learners: student@example.com (and 9 more @example.com) / ${LEARNER_PASSWORD}`);
})()
  .catch(err => { console.error(err.message); process.exitCode = 1; })
  .finally(() => db.pool.end());
