# Fixes and changes: 16 December 2026

## 1. Server said "running" when it hadn't started

**Problem:** `npm run dev` printed "Horizon College site running on http://localhost:3000", then "Completed running 'server.js'", and the site was not reachable. Express 5 calls the `app.listen` callback when listening *fails* too (for example when port 3000 is still in use), and the callback printed the success message without checking for an error.

**Fix:** [server.js](server.js) now checks the error. If the port is busy, it prints `Port 3000 is already in use: stop the other server (or set PORT) and try again.` and exits with code 1. "Running" is only printed when the server is actually listening.

## 2. Adding SCORM packages to an existing course

**Problem:** A course with no modules gave no way to upload a SCORM package. The upload only appeared on the Add course page (new courses only) and on the lesson form, which needs a module first. A package uploaded earlier for *Equality, Diversity and Human Rights Awareness* was left in storage without being attached to any lesson, so that course showed "Your tutor is still adding content".

**Fix:** The course **Content** page now starts with an **Upload a SCORM package** box.

- Each unit in the package becomes a module, and each activity a lesson that plays it.
- If the course already has modules, the new ones are added after them.
- If the package is invalid, nothing is saved and the uploaded files are removed.
- Admins and tutors assigned to the course can use it.

Files: [routes/admin.js](routes/admin.js) (`POST /admin/courses/:id/scorm`), [views/admin/content.ejs](views/admin/content.ejs).

**Still to do:** Upload the Equality, Diversity and Human Rights Awareness package again through the new box. The unattached copy in storage can be removed with `npm run cleanup-uploads`.

**SCORM lessons now use the full width.** A SCORM package brings its own menu, so the learner lesson page no longer shows the course sidebar (title, progress bar, lesson list) for SCORM lessons. A "← course title" link at the top leads back to the course page. Other lessons keep the sidebar. The course page also drops the sidebar when every lesson on the course is SCORM; mixed courses keep it. Files: [views/portal/lesson.ejs](views/portal/lesson.ejs), [views/portal/course.ejs](views/portal/course.ejs), [public/css/site.css](public/css/site.css) (stylesheet version bumped to `v=21` so browsers load the change).

## 3. Spam through the Contact and Enrol forms

**Problem:** The Enquiries list was filling up with bot messages (crypto links, "Google search index" scams, account-selling adverts). The Contact form had no spam protection, no email check, no length limits and no rate limit. The Enrol form only had a honeypot field.

**Fix:** A new [spam-guard.js](spam-guard.js) is used by both forms in [routes/public.js](routes/public.js):

| Check | What it catches |
|---|---|
| Hidden "website" field (honeypot) | Bots that fill in every field |
| Signed timestamp in the form | Bots that post without loading the page, or within 3 seconds of loading it |
| Link check | Messages with 2 or more links, or a link in the name |
| Rate limit | More than 3 messages from one IP address in 15 minutes |
| Validation | Invalid email addresses; names over 100 characters; messages over 5,000 characters |

- When a bot is caught it still sees "Message sent", but nothing is saved and no email is sent, so it can't tell it was blocked.
- Real visitors get normal error messages. If they left the page open for over a day, they are asked to send the form again.
- The rate limit uses the existing `login_attempts` table, which the database already clears every 15 minutes, so no migration is needed.

**Admin cleanup:** Each row on **Admin → Enquiries** now has a **Delete** button (asks for confirmation). Files: [routes/admin.js](routes/admin.js), [views/admin/enquiries.ejs](views/admin/enquiries.ejs).

**Limitation:** Messages typed by people paid to fill in forms by hand can still get through. If they continue, the next step is Cloudflare Turnstile (a free captcha, which needs a site key).

## 4. Database security check (no changes needed)

The live Supabase database was checked against the Security Advisor's error-level rules:

- Row-level security is on for every table, so Supabase's public Data API can't read any data.
- There are no views or functions in the `public` schema.
- All three migrations (`0001`–`0003`) are applied.

## 5. Separate dev database with dummy data

**Problem:** Local development used the live Supabase project, so testing on a laptop changed the real site's data.

**Fix:** A second Supabase project, **horizon-dev**, now holds dummy data for testing. Local `.env` points at it; the live keys are only needed on the live server.

- `npm run setup:dev` builds (or rebuilds) the dev project in one go: the same migrations as live, the storage buckets, then dummy data. It wipes and refills the dev data each time; add `-- --keep` to leave it alone.
- Dummy data ([scripts/seed-demo.js](scripts/seed-demo.js)): an admin, 2 tutors, 10 learners, 5 courses (one unpublished), 2 batches with learner numbers, progress, evidence at every review stage, enquiries, policies and profile documents, with placeholder PDFs so downloads work.
- **Safety lock** ([scripts/env-guard.js](scripts/env-guard.js)): `setup:dev`, `seed:demo` and `seed` stop immediately if `.env` points at the live project.
- `npm run schema-snapshot` prints the schema, to compare two databases. Dev and live were compared after setup and are identical.
- `.gitignore` now ignores every `.env.*` file (except `.env.example`), so no keys are ever committed.

**Logins on dev:** `admin@test.local` (password from `ADMIN_PASSWORD` in the dev `.env`), `tutor@example.com` / `Tutor123!`, `student@example.com` / `Student123!`.

## 6. Certificates of completion

**What it does:** Courses can issue a branded certificate (A4 landscape PDF, navy and gold, with a certificate number and QR code) when a learner completes them.

- **Per-course setting** (Course details → *Certificate of completion*): switch on, signatory name and job title, hours shown (e.g. "3 CPD hours"). Off by default; meant for the college's own short courses, not regulated qualifications.
- **Automatic:** issued and emailed when everything set for the learner is done and every assignment is **accepted**: on the last lesson, on a SCORM package completing, or when an assessor accepts the last assignment.
- **Allot by staff:** "🎓 Issue certificate" under each enrolment on a learner's page (admins, and tutors on that course). Marks the enrolment completed.
- **Reissue / revoke** (admins): reissue picks up a corrected name or course details and revokes the old number; revoke takes an optional reason. Nothing is deleted.
- **Learners:** "Course complete" card on the course page and *My certificates* on the dashboard, each with **View certificate** and **Download PDF**.
- **Admin → Certificates:** every certificate, searchable by name, email, course or number; filter valid / revoked.
- **Public check:** `/verify/<number>` (the QR code opens it) shows valid or revoked with only name, course and date.
- **Privacy:** only the learner, admins and tutors on the course can view or download a certificate; anyone else gets "not found".

**Bug fixed on the way:** accepting a learner's last assignment never marked their course as completed (only ticking a lesson or finishing SCORM did). All three now use one completion check ([certificates.js](certificates.js) `completeIfDone`).

**Files:** migration [supabase/migrations/0004_certificates.sql](supabase/migrations/0004_certificates.sql) (new `certificates` table, four new `courses` columns); [certificates.js](certificates.js) (issuing, PDF drawing with `pdf-lib`, QR with `qrcode`); [routes/certificates.js](routes/certificates.js); views `certificates/view.ejs`, `public/verify.ejs`, `admin/certificates.ejs`, `partials/certificate-rows.ejs`; fonts and logo in `assets/certificate/` (Young Serif and Figtree, Open Font License); [vercel.json](vercel.json) now bundles `assets/`.

**Deploying:** run `npm run migrate` against the **live** database **before** merging, or the course page, dashboard and learner pages will error. The migration only adds things, so the current live code keeps working after it runs.

## How these were tested

- **Server start:** with port 3000 already in use, a second server printed the "port in use" message instead of claiming to run.
- **SCORM:** the Content page renders the new box, and the stored Equality package is read correctly (SCORM 1.2, 1 module, 1 lesson). A full browser upload has not been done yet.
- **Spam checks:** run against the local server. Requests with no token, a forged token, a too-fast send, a filled honeypot or 2 links all got the fake "Message sent" and saved nothing (the enquiry count stayed at 21). An invalid email showed the right error. The rate limit blocked the 4th message, tested inside a transaction that was rolled back.
