// Prints a plain-text description of the database schema (tables, columns, indexes, constraints, row security,
// cron jobs, extensions) so two databases can be compared: node scripts/schema-snapshot.js > live.txt
// Read-only: it changes nothing.
require('dotenv').config({ quiet: true });
const { db } = require('../db');

(async () => {
  const out = [];
  for (const r of await db.all(`SELECT table_name, column_name, data_type, is_nullable, column_default, is_identity
      FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name, column_name`))
    out.push(`column ${r.table_name}.${r.column_name} ${r.data_type} null=${r.is_nullable} default=${r.column_default || ''} identity=${r.is_identity}`);
  for (const r of await db.all(`SELECT tablename, indexdef FROM pg_indexes WHERE schemaname='public' ORDER BY tablename, indexdef`))
    out.push(`index ${r.indexdef}`);
  for (const r of await db.all(`SELECT conrelid::regclass::text t, pg_get_constraintdef(oid) def FROM pg_constraint
      WHERE connamespace='public'::regnamespace ORDER BY 1, 2`))
    out.push(`constraint ${r.t} ${r.def}`);
  for (const r of await db.all(`SELECT relname, relrowsecurity FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' ORDER BY 1`))
    out.push(`rls ${r.relname} ${r.relrowsecurity}`);
  for (const r of await db.all(`SELECT schemaname, viewname FROM pg_views WHERE schemaname='public' ORDER BY 2`)) out.push(`view ${r.viewname}`);
  for (const r of await db.all(`SELECT p.proname FROM pg_proc p WHERE p.pronamespace='public'::regnamespace ORDER BY 1`)) out.push(`function ${r.proname}`);
  for (const r of await db.all(`SELECT extname FROM pg_extension ORDER BY 1`)) out.push(`extension ${r.extname}`);
  try { for (const r of await db.all(`SELECT jobname, schedule, command FROM cron.job ORDER BY 1`)) out.push(`cron ${r.jobname} ${r.schedule} ${r.command.replace(/\s+/g, ' ').trim()}`); }
  catch { out.push('cron (not available)'); }
  for (const r of await db.all(`SELECT name FROM schema_migrations ORDER BY 1`)) out.push(`migration ${r.name}`);
  console.log(out.join('\n'));
})().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(() => db.pool.end());
