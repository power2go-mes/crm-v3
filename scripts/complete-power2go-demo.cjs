/* Populate Lead detail and communication surfaces after the core demo seed. */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
function env(name) {
  const line = fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split(/\r?\n/).find(v => v.startsWith(`${name}=`));
  if (!line) throw new Error(`${name} is missing`);
  return line.slice(name.length + 1).trim().replace(/^['"]|['"]$/g, '');
}
async function main() {
  const db = new Client({ connectionString: env('DATABASE_URL'), ssl: { rejectUnauthorized: false } });
  await db.connect();
  try {
    await db.query('BEGIN');
    const admin = (await db.query(`SELECT user_id FROM public.user_roles WHERE role_id='SUPER_ADMIN' LIMIT 1`)).rows[0]?.user_id;
    if (!admin) throw new Error('Test administrator is missing');
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true)", [admin]);
    const leads = (await db.query(`SELECT id,first_name,last_name,email,lead_owner_id FROM public.leads ORDER BY first_name,last_name LIMIT 8`)).rows;
    if (leads.length < 8) throw new Error('Core demo seed has not been applied');
    const notes = ['Backup runtime and essential loads', 'Site survey follow-up', 'Commercial tariff and peak usage', 'Portable power use case', 'Installer introduction', 'Battery placement and safety', 'Monitoring requirements', 'Proposal review'];
    for (let i = 0; i < leads.length; i++) {
      const lead = leads[i];
      await db.query(`INSERT INTO public.lead_notes(lead_id,title,body,created_by_id) VALUES($1,$2,$3,$4)`, [lead.id, notes[i], `<p>Demo discovery notes: confirm ${notes[i].toLowerCase()} with the prospect before preparing the Power2Go recommendation.</p>`, lead.lead_owner_id || admin]);
      await db.query(`INSERT INTO public.lead_activities(lead_id,activity_type,subject,description,status,priority,due_date,created_by_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [lead.id, i % 2 ? 'call' : 'task', `Follow up: ${notes[i]}`, 'Review requirements and agree on the next step.', 'not_started', i % 3 ? 'medium' : 'high', `2026-12-${String(10 + i).padStart(2, '0')}T11:00:00+05:00`, lead.lead_owner_id || admin]);
      await db.query(`INSERT INTO public.crm_emails(user_id,related_to_type,related_to_id,recipient_email,recipient_name,subject,body_html,status)
        VALUES($1,'lead',$2,$3,$4,$5,$6,'draft')`, [lead.lead_owner_id || admin, lead.id, lead.email, `${lead.first_name} ${lead.last_name}`, `Power2Go energy storage consultation`, `<p>Hello ${lead.first_name},</p><p>Thank you for your interest in Power2Go. This is a demonstration draft; please confirm the requirements before sending.</p>`]);
    }
    const owners = (await db.query(`SELECT p.id FROM public.user_profiles p JOIN public.user_roles r ON r.user_id=p.id WHERE p.is_active=true ORDER BY p.id LIMIT 8`)).rows;
    for (let i = 0; i < owners.length; i++) {
      await db.query(`INSERT INTO public.crm_notifications(user_id,sender_id,title,message,url,category,read)
        VALUES($1,$2,$3,$4,$5,$6,$7)`, [owners[i].id, admin, 'Upcoming Power2Go follow-up', 'A demonstration sales activity is scheduled this month.', '/activities', 'task', i % 2 === 0]);
    }
    await db.query('COMMIT');
    console.log('Added 8 Lead notes, 8 Lead activities, 8 unsent email drafts, and 8 notifications.');
  } catch (e) { await db.query('ROLLBACK').catch(() => {}); throw e; }
  finally { await db.end(); }
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
