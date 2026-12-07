/* One-time, explicit demo-data replacement. Never touches Auth, users, roles, or settings. */
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { Client } = require('pg');

const tables = [
  'crm_calendar_sync_links', 'crm_quote_revisions', 'crm_quote_line_items', 'crm_quotes',
  'crm_opportunity_line_items', 'crm_opportunity_loss_history', 'crm_price_book_entries',
  'crm_price_books', 'crm_products', 'opportunity_contact_roles', 'opportunity_team_members',
  'campaign_members', 'contact_account_relationships', 'lead_activities', 'lead_archives',
  'lead_history', 'lead_notes', 'lead_attachment_removal_intents', 'lead_pending_attachments',
  'crm_custom_values', 'crm_history_changes', 'crm_history_events', 'crm_workflow_logs',
  'crm_notifications', 'crm_emails', 'crm_recent_records', 'crm_recycle_bin', 'crm_merge_logs',
  'activities', 'leads', 'opportunities', 'contacts', 'accounts', 'campaigns',
];

const accountNames = [
  ['Crescent Textiles', 'customer_direct', 'Manufacturing', 'Karachi'],
  ['Saffron Cold Storage', 'prospect', 'Cold chain', 'Lahore'],
  ['Blue Ridge Hospitals', 'customer_direct', 'Healthcare', 'Islamabad'],
  ['Meridian Logistics', 'prospect', 'Logistics', 'Karachi'],
  ['Atlas Packaging Works', 'customer_channel', 'Manufacturing', 'Faisalabad'],
  ['Nexa Retail Group', 'prospect', 'Retail', 'Lahore'],
  ['Indus Tech Park', 'customer_direct', 'Commercial real estate', 'Karachi'],
  ['Aurora Solar Partners', 'installation_partner', 'Renewable energy', 'Islamabad'],
  ['Harbor Engineering', 'channel_partner_reseller', 'Engineering', 'Karachi'],
  ['Willow Education Trust', 'prospect', 'Education', 'Rawalpindi'],
  ['Pioneer Agri Foods', 'customer_direct', 'Agriculture', 'Multan'],
  ['Summit Data Services', 'technology_partner', 'Technology', 'Lahore'],
];
const people = [
  ['Ayesha', 'Malik'], ['Hamza', 'Qureshi'], ['Sana', 'Farooq'], ['Bilal', 'Ahmed'],
  ['Mariam', 'Raza'], ['Usman', 'Khan'], ['Hira', 'Siddiqui'], ['Danish', 'Iqbal'],
  ['Zainab', 'Ali'], ['Omar', 'Sheikh'], ['Noor', 'Fatima'], ['Rayan', 'Hussain'],
  ['Iqra', 'Javed'], ['Fahad', 'Mirza'], ['Nida', 'Saleem'], ['Adeel', 'Butt'],
  ['Mahnoor', 'Shah'], ['Tariq', 'Anwar'], ['Rabia', 'Naveed'], ['Saad', 'Khalid'],
  ['Anum', 'Yousaf'], ['Hassan', 'Bukhari'], ['Mehwish', 'Aslam'], ['Rehan', 'Akhtar'],
];
const products = [
  ['P2G LV Energy Vault 25', 'LV-25', 'Residential', '5 kWh capacity; 2.5 kW power; 5-year warranty.', 385000],
  ['P2G HV Energy Vault 75', 'HV-75', 'Commercial', '7.5 kWh capacity; 3.75 kW power; 5-year warranty.', 690000],
  ['P2G PULSE', 'PULSE-320', 'Portable', '1000 Wh capacity; 500 W power; 5-year warranty.', 148000],
  ['P2G Energy Monitoring System', 'SEM-PRO', 'Monitoring', 'Solar monitoring and real-time analytics; 5-year warranty.', 92000],
];
const campaigns = [
  ['Home Backup Discovery', 'social_media', 'in_progress'],
  ['Commercial Energy Resilience Webinar', 'webinar', 'in_progress'],
  ['Installer Partner Roadshow', 'event', 'planned'],
  ['Industrial Storage Outreach', 'email', 'planned'],
  ['Winter Backup Referral Program', 'referral', 'in_progress'],
];
const stages = ['prospecting', 'qualification', 'needs_analysis', 'proposal_quote', 'negotiation', 'closed_won', 'closed_lost'];
const leadStages = ['new', 'contacted', 'qualified', 'proposal', 'lost'];
const sources = ['web', 'phone_inquiry', 'partner_referral', 'email', 'other'];

function env(name) {
  const line = fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split(/\r?\n/)
    .find(v => v.startsWith(`${name}=`));
  if (!line) throw new Error(`${name} is missing`);
  return line.slice(name.length + 1).trim().replace(/^['"]|['"]$/g, '');
}
async function insert(client, table, data) {
  const keys = Object.keys(data);
  const values = keys.map(k => data[k]);
  const sql = `INSERT INTO public.${table} (${keys.map(k => `"${k}"`).join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`;
  return (await client.query(sql, values)).rows[0].id;
}
async function main() {
  if (!process.argv.includes('--apply')) throw new Error('Run with --apply only after reviewing the table list and demo content.');
  const client = new Client({ connectionString: env('DATABASE_URL'), ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    const userRows = (await client.query(`SELECT p.id,p.first_name,p.last_name,r.role_id
      FROM public.user_profiles p JOIN public.user_roles r ON r.user_id=p.id
      WHERE p.is_active=true ORDER BY CASE r.role_id WHEN 'SUPER_ADMIN' THEN 0 WHEN 'HEAD_OF_SALES' THEN 1 ELSE 2 END,p.id`)).rows;
    if (userRows.length < 6) throw new Error('Expected active test users and role assignments.');
    const before = {};
    const backup = {};
    for (const table of tables) {
      const rows = (await client.query(`SELECT * FROM public.${table}`)).rows;
      before[table] = rows.length;
      backup[table] = rows;
    }
    const backupDir = path.join(process.env.LOCALAPPDATA || process.env.TEMP, 'FINLONEXA', 'demo-backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const backupPath = path.join(backupDir, `business-data-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(backupPath, JSON.stringify({ created_at: new Date().toISOString(), tables: backup }), { mode: 0o600, flag: 'wx' });
    console.log(`Local rollback copy saved: ${backupPath}`);
    console.log(`Replacing ${Object.values(before).reduce((a, b) => a + b, 0)} rows across ${tables.length} business tables; preserving ${userRows.length} active role assignments.`);
    await client.query('BEGIN');
    await client.query("SELECT set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', 'authenticated', true)", [userRows[0].id]);
    const protectedBefore = (await client.query(`SELECT (SELECT count(*) FROM auth.users) auth_users,
      (SELECT count(*) FROM public.user_profiles) user_profiles,
      (SELECT count(*) FROM public.user_roles) user_roles,
      (SELECT count(*) FROM public.role_permissions) role_permissions`)).rows[0];
    await client.query(`TRUNCATE TABLE ${tables.map(t => `public.${t}`).join(', ')} CASCADE`);
    const owners = userRows.map(u => u.id);
    const admin = userRows[0].id;
    const productIds = [];
    for (const [name, sku, category, description, price] of products) {
      productIds.push(await insert(client, 'crm_products', { name, sku, category, description: `${description} Source: power2go.energy.`, type: 'product', unit_of_measure: 'unit', default_price: price, currency: 'PKR', is_active: true, created_by_id: admin }));
    }
    const bookId = await insert(client, 'crm_price_books', { name: 'Power2Go Demo Price Book', description: 'Illustrative PKR prices for demo use; not a public price list.', is_standard: true, is_active: true, currency: 'PKR', created_by_id: admin });
    for (let i = 0; i < products.length; i++) await insert(client, 'crm_price_book_entries', { price_book_id: bookId, product_id: productIds[i], unit_price: products[i][4], currency: 'PKR', is_active: true });
    const accountIds = [];
    for (let i = 0; i < accountNames.length; i++) {
      const [name, account_type, industry, city] = accountNames[i];
      accountIds.push(await insert(client, 'accounts', { name, account_type, industry, account_owner_id: owners[i % owners.length], website: `https://${name.toLowerCase().replace(/[^a-z0-9]+/g, '')}.example`, billing_address: `${city}, Pakistan`, shipping_address: `${city}, Pakistan`, no_of_employees: 40 + i * 35, annual_revenue: 12000000 + i * 3500000, account_source: ['Website', 'Referral', 'Partner'][i % 3] }));
    }
    const contactIds = [];
    for (let i = 0; i < people.length; i++) {
      const [first_name, last_name] = people[i];
      contactIds.push(await insert(client, 'contacts', { first_name, last_name, account_id: accountIds[i % accountIds.length], title: ['Operations Director', 'Facilities Manager', 'Procurement Lead', 'Energy Manager'][i % 4], email: `${first_name}.${last_name}.${i + 1}@example.com`.toLowerCase(), contact_owner_id: owners[i % owners.length], contact_source: sources[i % sources.length], is_primary: i < accountIds.length }));
    }
    const campaignIds = [];
    for (let i = 0; i < campaigns.length; i++) {
      const [campaign_name, campaign_type, status] = campaigns[i];
      campaignIds.push(await insert(client, 'campaigns', { campaign_name, campaign_type, status, campaign_owner_id: owners[i % owners.length], start_date: '2026-11-01', end_date: '2027-02-28', budget_cost: 150000 + i * 25000, expected_revenue: 1500000 + i * 400000, expected_response: 12 + i * 2, description: 'Power2Go demo campaign for energy storage solutions.' }));
    }
    const leadIds = [];
    for (let i = 0; i < 18; i++) {
      const [first_name, last_name] = people[(i + 5) % people.length];
      leadIds.push(await insert(client, 'leads', { first_name, last_name, title: `${first_name} ${last_name} — energy storage enquiry`, email: `lead.${first_name}.${last_name}.${i + 1}@example.com`.toLowerCase(), company_name: accountNames[i % accountNames.length][0], status: leadStages[i % leadStages.length], lead_source: ['website', 'referral', 'event', 'email', 'partner'][i % 5], industry: accountNames[i % accountNames.length][2], requirements: ['Home backup for frequent outages', 'Commercial peak shaving assessment', 'Portable power for field operations'][i % 3], city: accountNames[i % accountNames.length][3], country: 'Pakistan', lead_owner_id: owners[i % owners.length], created_by_id: admin, lead_score: 35 + (i * 7) % 60 }));
    }
    for (let i = 0; i < 15; i++) await insert(client, 'campaign_members', { campaign_id: campaignIds[i % campaignIds.length], member_type: i % 2 ? 'contact' : 'lead', contact_id: i % 2 ? contactIds[i] : null, lead_id: i % 2 ? null : leadIds[i], member_status: i % 3 ? 'sent' : 'responded', created_by_id: admin });
    const opportunityIds = [];
    for (let i = 0; i < 16; i++) {
      const p = products[i % products.length];
      const stage = stages[i % stages.length] === 'closed_lost' ? 'prospecting' : stages[i % stages.length];
      opportunityIds.push(await insert(client, 'opportunities', { name: `${accountNames[i % accountNames.length][0]} — ${p[0]}`, account_id: accountIds[i % accountIds.length], owner_id: owners[i % owners.length], stage, amount: p[4] * (i % 3 + 1), close_date: `2027-0${i % 5 + 1}-15`, probability: [10, 20, 40, 60, 80, 100, 0][i % stages.length], lead_source: ['website', 'referral', 'event', 'campaign', 'partner'][i % 5], primary_campaign_source_id: campaignIds[i % campaignIds.length], next_step: 'Schedule solution review', price_book_id: bookId, lost_reason: stage === 'closed_lost' ? 'budget' : null }));
    }
    for (const i of [6, 13]) await client.query(`UPDATE public.opportunities SET stage='closed_lost', lost_reason='budget', probability=0 WHERE id=$1`, [opportunityIds[i]]);
    await client.query(`UPDATE public.leads SET status='convert', is_convert=true,
      converted_account_id=$2, converted_contact_id=$3, converted_opportunity_id=$4
      WHERE id=$1`, [leadIds[0], accountIds[0], contactIds[0], opportunityIds[0]]);
    for (let i = 0; i < 12; i++) {
      const p = products[i % products.length];
      await insert(client, 'crm_opportunity_line_items', { opportunity_id: opportunityIds[i], product_id: productIds[i % products.length], product_name: p[0], product_sku: p[1], description: p[3], quantity: i % 3 + 1, unit_price: p[4], line_total: p[4] * (i % 3 + 1), sort_order: 0 });
    }
    for (let i = 0; i < 6; i++) {
      const p = products[i % products.length];
      const quoteId = await insert(client, 'crm_quotes', { opportunity_id: opportunityIds[i], account_id: accountIds[i], contact_id: contactIds[i], owner_id: owners[i % owners.length], subject: `${p[0]} proposal for ${accountNames[i][0]}`, status: ['Draft', 'Sent', 'Accepted'][i % 3], issue_date: '2026-12-07', valid_until: '2027-01-06', currency: 'PKR', subtotal: p[4], grand_total: p[4], customer_notes: 'Demonstration proposal. Prices are illustrative and require confirmation.' });
      await insert(client, 'crm_quote_line_items', { quote_id: quoteId, product_id: productIds[i % products.length], product_name: p[0], product_sku: p[1], description: p[3], quantity: 1, unit_price: p[4], line_total: p[4], sort_order: 0 });
    }
    const activityTypes = ['task', 'log_call', 'meeting', 'event'];
    for (let i = 0; i < 36; i++) {
      const activity_type = activityTypes[i % 4];
      const day = 8 + (i % 21);
      const start = `2026-12-${String(day).padStart(2, '0')}T${String(9 + i % 8).padStart(2, '0')}:00:00+05:00`;
      const end = `2026-12-${String(day).padStart(2, '0')}T${String(10 + i % 8).padStart(2, '0')}:00:00+05:00`;
      await insert(client, 'activities', { activity_type, subject: [`Review backup requirements with ${accountNames[i % accountNames.length][0]}`, `Follow up on ${products[i % 4][0]} proposal`, `Power2Go solution walkthrough`, `Energy storage discovery session`][i % 4], description: 'Demo CRM activity for Power2Go energy storage sales.', status: i % 5 === 0 ? 'completed' : 'not_started', priority: i % 6 === 0 ? 'high' : 'medium', start_time: start, end_time: end, due_date: start, location: activity_type === 'meeting' || activity_type === 'event' ? `${accountNames[i % accountNames.length][3]}, Pakistan` : null, related_to_type: 'account', related_to_id: accountIds[i % accountIds.length], assigned_to_id: owners[i % owners.length], created_by_id: admin });
    }
    const protectedAfter = (await client.query(`SELECT (SELECT count(*) FROM auth.users) auth_users,
      (SELECT count(*) FROM public.user_profiles) user_profiles,
      (SELECT count(*) FROM public.user_roles) user_roles,
      (SELECT count(*) FROM public.role_permissions) role_permissions`)).rows[0];
    if (JSON.stringify(protectedBefore) !== JSON.stringify(protectedAfter)) throw new Error('Protected identity/permission row count changed');
    await client.query('COMMIT');
    console.log('Committed demo data: 4 products, 1 price book, 12 accounts, 24 contacts, 5 campaigns, 18 leads, 16 opportunities, 6 quotes, 36 activities.');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { await client.end(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
