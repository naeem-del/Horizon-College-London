// Spam protection for the public forms (contact and enrolment), without a captcha:
// - a hidden "website" field people never see but form-filling bots fill in (honeypot)
// - a signed timestamp in the form: bots that post without loading the page, or within seconds of loading it, are caught
// - at most a few messages per IP address every 15 minutes (counted in login_attempts, which the database clears itself)
// - messages stuffed with links
const crypto = require('crypto');
const { db } = require('./db');

const SECRET = process.env.SESSION_SECRET || 'dev-only-secret-change-me';
const MIN_MS = 3000, MAX_MS = 24 * 60 * 60 * 1000, PER_IP = 3;

const sign = t => crypto.createHmac('sha256', SECRET).update(`form:${t}`).digest('hex').slice(0, 32);
// Goes in a hidden form_token field when the form is shown
const formToken = () => { const t = Date.now(); return `${t}.${sign(t)}`; };

const links = text => (String(text || '').match(/https?:\/\/|www\./gi) || []).length;

// 'bot' (pretend it worked, store nothing), 'stale' (the page was open too long: ask them to send it again) or null
function check(body, ...fields) {
  if (body.website) return 'bot';
  const [t, sig] = String(body.form_token || '').split('.');
  if (!t || !sig || sig.length !== 32 || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(sign(t)))) return 'bot';
  const age = Date.now() - Number(t);
  if (age < MIN_MS) return 'bot';
  if (age > MAX_MS) return 'stale';
  if (fields.some(f => links(f) > 1) || links(body.name)) return 'bot';
  return null;
}

// Counts this submission against the sender's IP; true once they've sent more than PER_IP in 15 minutes
async function tooMany(ip) {
  const row = await db.get(`INSERT INTO login_attempts (key,count,first_at) VALUES (?,1,now())
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN login_attempts.first_at <= now() - interval '15 minutes' THEN 1 ELSE login_attempts.count + 1 END,
      first_at = CASE WHEN login_attempts.first_at <= now() - interval '15 minutes' THEN now() ELSE login_attempts.first_at END
    RETURNING count`, `form:${ip}`);
  return row.count > PER_IP;
}

module.exports = { formToken, check, tooMany };
