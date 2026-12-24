// One command to set up (or rebuild) the DEV Supabase project: npm run setup:dev
//   1. checks .env points at the dev project, never live
//   2. creates the tables (the same migrations live has)
//   3. creates the storage buckets
//   4. fills the database with dummy data, replacing whatever test data was there
// Add --keep to leave existing data alone: npm run setup:dev -- --keep
require('dotenv').config({ quiet: true });
const { refuseLive } = require('./env-guard');
const { execFileSync } = require('child_process');
const path = require('path');

refuseLive('npm run setup:dev');
for (const key of ['DATABASE_URL', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) {
  if (!process.env[key]) { console.error(`${key} is missing from .env. Add the horizon-dev value and try again.`); process.exit(1); }
}

const run = (title, script, args = []) => {
  console.log(`\n== ${title} ==`);
  execFileSync(process.execPath, [path.join(__dirname, script), ...args], { stdio: 'inherit' });
};
try {
  console.log(`Setting up the dev project at ${process.env.SUPABASE_URL}`);
  run('1/3 Tables', 'migrate.js');
  run('2/3 Storage buckets', 'setup-storage.js');
  run('3/3 Dummy data', 'seed-demo.js', process.argv.includes('--keep') ? [] : ['--reset']);
  console.log('\nDev project ready. Start the site with: npm run dev');
} catch {
  console.error('\nSetup stopped: see the error above.');
  process.exit(1);
}
