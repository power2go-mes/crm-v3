/* Read-only verification of the MCP aggregate under representative delegated roles. */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const line = fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split(/\r?\n/).find(v => v.startsWith('DATABASE_URL='));
if (!line) throw new Error('DATABASE_URL is missing');
const connectionString = line.slice('DATABASE_URL='.length).trim().replace(/^['"]|['"]$/g, '');

async function run() {
  const db = new Client({ connectionString, ssl: { rejectUnauthorized: false } });
  await db.connect();
  try {
    const { rows } = await db.query(`SELECT DISTINCT ON (r.role_id) r.role_id,r.user_id FROM public.user_roles r
      JOIN public.user_profiles p ON p.id=r.user_id WHERE p.is_active=true
      AND r.role_id IN ('SUPER_ADMIN','HEAD_OF_SALES','RSM','SSM','ASM','BDO') ORDER BY r.role_id,r.user_id`);
    if (rows.length !== 6) throw new Error('The six-role matrix is incomplete');
    for (const row of rows) {
      await db.query('BEGIN READ ONLY');
      try {
        await db.query('SET LOCAL ROLE authenticated');
        await db.query("SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true)", [row.user_id]);
        const result = await db.query('SELECT public.get_dashboard_summary_stats() AS metrics');
        const metrics = result.rows[0]?.metrics;
        if (!metrics || !Number.isFinite(Number(metrics.totalLeadsInScope))) throw new Error('Invalid aggregate result');
        const fields = await db.query(`SELECT count(*)::int AS readable_fields FROM public.crm_field_definitions
          WHERE module='leads' AND public.crm_shared_field_access(id,false)`);
        console.log(`${row.role_id}: leads=${metrics.totalLeadsInScope}, active opportunities=${metrics.activeOpportunities}, readable Lead fields=${fields.rows[0].readable_fields}`);
      } finally { await db.query('ROLLBACK'); }
    }
    const grants = await db.query(`SELECT has_function_privilege('anon','public.get_dashboard_summary_stats()','EXECUTE') AS anon_allowed`);
    if (grants.rows[0].anon_allowed) throw new Error('Anonymous execution grant found');
    console.log('Anonymous execution: denied');
  } finally { await db.end(); }
}
run().catch(e => { console.error(e.message); process.exitCode = 1; });
