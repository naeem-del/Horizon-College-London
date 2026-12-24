// Stops scripts that create test data or wipe tables from ever running against the live Supabase project.
// The live project is recognised by its project ID (the part before .supabase.co in its URL).
const LIVE_PROJECT_REF = 'ocmmmovekqetjzorzqum';

const isLive = () => process.env.NODE_ENV === 'production'
  || [process.env.DATABASE_URL, process.env.SUPABASE_URL].some(v => String(v || '').includes(LIVE_PROJECT_REF));

function refuseLive(what) {
  if (!isLive()) return;
  console.error(`Stopped: .env points at the LIVE database, and ${what} must only run on the dev project.`);
  console.error('Put the horizon-dev keys in .env (DATABASE_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) and try again.');
  process.exit(1);
}

module.exports = { isLive, refuseLive, LIVE_PROJECT_REF };
