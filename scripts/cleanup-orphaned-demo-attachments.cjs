/* Remove only orphaned objects from the old demo Lead attachment bucket. */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { createClient } = require('@supabase/supabase-js');

function env(name) {
  const line = fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split(/\r?\n/)
    .find(v => v.startsWith(`${name}=`));
  if (!line) throw new Error(`${name} is missing`);
  return line.slice(name.length + 1).trim().replace(/^['"]|['"]$/g, '');
}
async function main() {
  const db = new Client({ connectionString: env('DATABASE_URL'), ssl: { rejectUnauthorized: false } });
  await db.connect();
  try {
    const { rows } = await db.query(`SELECT o.name FROM storage.objects o
      WHERE o.bucket_id='lead-attachments'
      AND NOT EXISTS (SELECT 1 FROM public.leads l WHERE o.name LIKE l.id::text || '/%')
      AND NOT EXISTS (SELECT 1 FROM public.lead_pending_attachments p WHERE o.name LIKE p.lead_id::text || '/%')`);
    if (rows.length > 20) throw new Error('Too many orphan candidates; review manually.');
    if (!rows.length) return console.log('No orphaned Lead objects remain.');
    const storage = createClient(env('NEXT_PUBLIC_SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } }).storage.from('lead-attachments');
    const names = rows.map(row => row.name);
    const { error } = await storage.remove(names);
    if (error) throw error;
    const check = await db.query(`SELECT count(*)::int n FROM storage.objects WHERE bucket_id='lead-attachments' AND name=ANY($1::text[])`, [names]);
    if (check.rows[0].n) throw new Error('Storage still contains orphaned objects after removal.');
    console.log(`Removed ${names.length} orphaned objects from private Lead storage.`);
  } finally { await db.end(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
