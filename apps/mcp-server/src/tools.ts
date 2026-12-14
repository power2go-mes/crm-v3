import { AuthenticatedUserContext } from './auth';
import {
  requirePermission,
  createPendingConfirmation,
  consumeConfirmationToken,
  maskSensitiveFields,
  checkRateLimit,
  recordAudit,
} from './guardrails';

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: any;
  handler: (args: any, ctx: AuthenticatedUserContext) => Promise<any>;
}

const deletableEntities: Record<string, { table: string; permission: string }> = {
  lead: { table: 'leads', permission: 'leads.delete' },
  opportunity: { table: 'opportunities', permission: 'opportunities.delete' },
  contact: { table: 'contacts', permission: 'contacts.delete' },
  account: { table: 'accounts', permission: 'accounts.delete' },
  task: { table: 'activities', permission: 'tasks.delete' },
  product: { table: 'crm_products', permission: 'products.delete' },
  quote: { table: 'crm_quotes', permission: 'quotes.delete' },
  report: { table: 'crm_custom_reports', permission: 'reports.manage' },
  campaign: { table: 'campaigns', permission: 'campaigns.delete' },
  call: { table: 'activities', permission: 'calls.delete' },
  meeting: { table: 'activities', permission: 'meetings.delete' },
};

function getDeletableEntity(entityType: string) {
  const entity = deletableEntities[entityType];
  if (!entity) throw new Error(`Unsupported entity type: ${entityType}`);
  return entity;
}

export function boundedLimit(value: unknown, fallback: number, maximum: number): number {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > maximum) {
    throw new Error(`Limit must be an integer between 1 and ${maximum}`);
  }
  return value;
}

export function safeSearchTerm(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Search query must be text');
  const query = value.trim();
  if (!query || query.length > 100 || /[(),%_\\]/u.test(query)) {
    throw new Error('Search query is empty, too long, or contains unsupported filter characters');
  }
  return query;
}

function requiredUuid(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error(`${label} must be a UUID`);
  }
  return value;
}

export async function getDeniedLeadFields(ctx: AuthenticatedUserContext): Promise<Set<string>> {
  const { data: definitions, error } = await ctx.supabase
    .from('crm_field_definitions').select('id,key').eq('module', 'leads');
  if (error || !definitions) throw new Error('Lead field visibility could not be verified');
  const checks = await Promise.all(definitions.map(async (definition: { id: string; key: string }) => {
    const result = await ctx.supabase.rpc('crm_shared_field_access', { fid: definition.id, writing: false });
    if (result.error) throw new Error('Lead field visibility could not be verified');
    return { key: definition.key, allowed: result.data === true };
  }));
  return new Set(checks.filter(check => !check.allowed).map(check => check.key));
}

export async function maskConfiguredLeadFields<T extends Record<string, unknown>>(
  records: T[], ctx: AuthenticatedUserContext, hidden?: Set<string>
): Promise<T[]> {
  if (!records.length) return records;
  const denied = hidden ?? await getDeniedLeadFields(ctx);
  return records.map(record => {
    const masked = { ...record };
    for (const key of denied) delete masked[key];
    return masked;
  });
}

export const ALLOWED_LEAD_STATUSES = ['new', 'contacted', 'qualified', 'proposal', 'lost', 'convert'] as const;
export type AllowedLeadStatus = typeof ALLOWED_LEAD_STATUSES[number];

export const ALLOWED_OPPORTUNITY_STAGES = [
  'prospecting',
  'qualification',
  'needs_analysis',
  'proposal_quote',
  'negotiation',
  'closed_won',
  'closed_lost',
] as const;
export type AllowedOpportunityStage = typeof ALLOWED_OPPORTUNITY_STAGES[number];

async function assertAccessibleAssignee(ctx: AuthenticatedUserContext, targetUserId: string) {
  if (targetUserId === ctx.userId) return;

  const { data: accessible, error } = await ctx.supabase.rpc('get_accessible_user_ids', {
    p_acting_user_id: ctx.userId,
  });
  if (error || !accessible) {
    throw new Error('Access Denied: Unable to verify organizational assignment hierarchy.');
  }

  const allowedIds = new Set(accessible.map((r: any) => r.accessible_user_id));
  if (!allowedIds.has(targetUserId)) {
    throw new Error('Access Denied: Target assignee is outside your authorized organizational hierarchy.');
  }
}

export const crmTools: ToolDefinition[] = [
  // 1. IDENTITY & CAPABILITY TOOLS
  {
    name: 'crm_list_calendar_connections',
    description: 'List the authenticated user’s calendar synchronization connections.',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args, ctx) => { requirePermission(ctx, 'calendar.sync'); const { data, error } = await ctx.supabase.from('crm_calendar_connections').select('id,provider,calendar_id,calendar_name,sync_status,sync_direction,last_synced_at,error_message,created_at,updated_at').eq('user_id', ctx.userId); if (error) throw new Error(`Calendar connections could not be loaded: ${error.message}`); return data || []; },
  },
  {
    name: 'crm_save_calendar_connection',
    description: 'Configure a calendar synchronization connection. This stores configuration only; provider OAuth and actual sync remain server-side.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, provider: { type: 'string', enum: ['google_calendar', 'microsoft_outlook'] }, calendarId: { type: 'string' }, calendarName: { type: 'string' }, syncDirection: { type: 'string', enum: ['both', 'crm_to_external', 'external_to_crm'] }, syncStatus: { type: 'string', enum: ['unconfigured', 'connected', 'syncing', 'error', 'disabled'] } }, required: ['provider'] },
    handler: async (args, ctx) => { requirePermission(ctx, 'calendar.sync'); const row = { user_id: ctx.userId, provider: args.provider, calendar_id: args.calendarId || null, calendar_name: args.calendarName || null, sync_direction: args.syncDirection || 'both', sync_status: args.syncStatus || 'unconfigured', updated_at: new Date().toISOString() }; const query = args.id ? ctx.supabase.from('crm_calendar_connections').update(row).eq('id', requiredUuid(args.id, 'id')).eq('user_id', ctx.userId) : ctx.supabase.from('crm_calendar_connections').upsert(row, { onConflict: 'user_id,provider' }); const { data, error } = await query.select('id,provider,calendar_id,calendar_name,sync_status,sync_direction,last_synced_at,error_message,updated_at').single(); if (error || !data) throw new Error(`Calendar connection save failed: ${error?.message || 'not saved'}`); return data; },
  },
  {
    name: 'crm_list_calendar_links',
    description: 'List CRM activities linked to external calendar events for an owned connection.',
    inputSchema: { type: 'object', properties: { connectionId: { type: 'string' }, limit: { type: 'number' } }, required: ['connectionId'] },
    handler: async (args, ctx) => { requirePermission(ctx, 'calendar.sync'); const limit = boundedLimit(args.limit, 100, 200); const id = requiredUuid(args.connectionId, 'connectionId'); const { data, error } = await ctx.supabase.from('crm_calendar_sync_links').select('id,connection_id,activity_id,external_event_id,last_sync_hash,synced_at').eq('connection_id', id).limit(limit); if (error) throw new Error(`Calendar links could not be loaded: ${error.message}`); return data || []; },
  },
  {
    name: 'crm_list_duplicate_rules',
    description: 'List configured duplicate-detection rules.',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args, ctx) => { requirePermission(ctx, 'data_quality.manage'); const { data, error } = await ctx.supabase.from('crm_duplicate_rules').select('id,entity_type,rule_name,match_fields,threshold,is_active,created_at').order('entity_type').order('rule_name'); if (error) throw new Error(`Duplicate rules could not be loaded: ${error.message}`); return data || []; },
  },
  {
    name: 'crm_find_duplicate_accounts',
    description: 'Find possible duplicate accounts using name, phone, or website signals.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' }, phone: { type: 'string' }, website: { type: 'string' }, excludeId: { type: 'string' } } },
    handler: async (args, ctx) => { requirePermission(ctx, 'data_quality.manage'); const { data, error } = await ctx.supabase.rpc('find_duplicate_accounts', { p_name: args.name || null, p_phone: args.phone || null, p_website: args.website || null, p_exclude_id: args.excludeId ? requiredUuid(args.excludeId, 'excludeId') : null }); if (error) throw new Error(`Account duplicate scan failed: ${error.message}`); return data || []; },
  },
  {
    name: 'crm_find_duplicate_contacts',
    description: 'Find possible duplicate contacts using email, phone, or name signals.',
    inputSchema: { type: 'object', properties: { email: { type: 'string' }, phone: { type: 'string' }, firstName: { type: 'string' }, lastName: { type: 'string' }, excludeId: { type: 'string' } } },
    handler: async (args, ctx) => { requirePermission(ctx, 'data_quality.manage'); const { data, error } = await ctx.supabase.rpc('find_duplicate_contacts', { p_email: args.email || null, p_phone: args.phone || null, p_first_name: args.firstName || null, p_last_name: args.lastName || null, p_exclude_id: args.excludeId ? requiredUuid(args.excludeId, 'excludeId') : null }); if (error) throw new Error(`Contact duplicate scan failed: ${error.message}`); return data || []; },
  },
  {
    name: 'crm_get_export_download_urls',
    description: 'Return short-lived signed download URLs for completed owned lead-export CSV parts.',
    inputSchema: { type: 'object', properties: { jobId: { type: 'string' }, expiresInSeconds: { type: 'number' } }, required: ['jobId'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'exports.view'); requirePermission(ctx, 'leads.view'); requirePermission(ctx, 'leads.export');
      const id = requiredUuid(args.jobId, 'jobId'); const expires = boundedLimit(args.expiresInSeconds, 300, 900);
      const { data: job, error } = await ctx.supabase.from('crm_export_jobs').select('id,user_id,status,part_count').eq('id', id).eq('user_id', ctx.userId).single();
      if (error || !job) throw new Error(`Export job unavailable: ${error?.message || 'not found'}`);
      if (job.status !== 'completed') throw new Error(`Export is not ready for download; current status is ${job.status}`);
      const urls: Array<{ part: number; url: string }> = [];
      for (let part = 0; part < job.part_count; part += 1) { const path = `${ctx.userId}/${id}/parts/${String(part).padStart(6, '0')}.csv`; const { data, error: urlError } = await ctx.supabase.storage.from('crm-export-jobs').createSignedUrl(path, expires); if (urlError || !data?.signedUrl) throw new Error(`Export part ${part} could not be signed`); urls.push({ part, url: data.signedUrl }); }
      return { jobId: id, expiresInSeconds: expires, parts: urls };
    },
  },
  {
    name: 'crm_create_lead_export_job',
    description: 'Create a resumable background lead export job using authorized columns.',
    inputSchema: { type: 'object', properties: { columns: { type: 'array', items: { type: 'string', enum: ['title', 'first_name', 'last_name', 'email', 'phone', 'company_name', 'status', 'lead_source', 'industry', 'annual_revenue', 'no_of_employees', 'country', 'state', 'city', 'zip_code', 'fax', 'requirements'] }, minItems: 1, maxItems: 50 }, timeZone: { type: 'string', maxLength: 100 } }, required: ['columns'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'exports.view'); requirePermission(ctx, 'leads.view'); requirePermission(ctx, 'leads.export');
      if (!Array.isArray(args.columns) || args.columns.length < 1 || new Set(args.columns).size !== args.columns.length) throw new Error('columns must be a unique non-empty list');
      const timeZone = args.timeZone || 'UTC'; try { new Intl.DateTimeFormat('en-GB', { timeZone }).format(); } catch { throw new Error('timeZone must be a valid IANA timezone'); }
      const { data, error } = await ctx.supabase.from('crm_export_jobs').insert({ module: 'leads', columns: args.columns, time_zone: timeZone }).select('id,status,created_at').single();
      if (error || !data) throw new Error(`Export job could not be created: ${error?.message || 'not created'}`);
      return data;
    },
  },
  {
    name: 'crm_get_export_job',
    description: 'Get detailed status and storage path metadata for an owned lead export job.',
    inputSchema: { type: 'object', properties: { jobId: { type: 'string' } }, required: ['jobId'] },
    handler: async (args, ctx) => { requirePermission(ctx, 'exports.view'); requirePermission(ctx, 'leads.view'); requirePermission(ctx, 'leads.export'); const id = requiredUuid(args.jobId, 'jobId'); const { data, error } = await ctx.supabase.from('crm_export_jobs').select('id,user_id,module,columns,time_zone,status,processed_rows,part_count,output_bytes,storage_path,error_message,created_at,completed_at').eq('id', id).eq('user_id', ctx.userId).single(); if (error || !data) throw new Error(`Export job unavailable: ${error?.message || 'not found'}`); return data; },
  },
  {
    name: 'crm_get_mcp_version',
    description: 'Return MCP protocol and catalog version information.',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args, ctx) => { requirePermission(ctx, 'settings.view'); return { service: 'FINLONEXA CRM MCP', version: '3.2.0', protocolVersion: '2025-03-26', authenticatedUser: ctx.userId }; },
  },
  {
    name: 'crm_health_check',
    description: 'Check authenticated MCP-to-CRM database connectivity and permission evaluation.',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args, ctx) => { requirePermission(ctx, 'settings.view'); const started = Date.now(); const { data, error } = await ctx.supabase.rpc('has_effective_permission', { p_user_id: ctx.userId, p_permission_id: 'settings.view' }); if (error) throw new Error(`CRM health check failed: ${error.message}`); return { status: 'healthy', databaseAuth: data === true, latencyMs: Date.now() - started, userId: ctx.userId }; },
  },
  {
    name: 'crm_get_import_job',
    description: 'Inspect the authenticated user’s lead-import job status and result.',
    inputSchema: { type: 'object', properties: { jobId: { type: 'string' } }, required: ['jobId'] },
    handler: async (args, ctx) => { requirePermission(ctx, 'imports.view'); const id = requiredUuid(args.jobId, 'jobId'); const { data, error } = await ctx.supabase.from('crm_import_jobs').select('id,module,import_name,filename,status,result,configuration,created_at,completed_at').eq('id', id).single(); if (error || !data) throw new Error(`Import job unavailable: ${error?.message || 'not found'}`); return data; },
  },
  {
    name: 'crm_delete_price_book_entry',
    description: 'Delete a price-book entry after explicit confirmation.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, confirmed: { type: 'boolean' } }, required: ['id', 'confirmed'] },
    handler: async (args, ctx) => { requirePermission(ctx, 'price_books.manage'); if (args.confirmed !== true) return { confirmationRequired: true }; const id = requiredUuid(args.id, 'id'); const { data, error } = await ctx.supabase.from('crm_price_book_entries').delete().eq('id', id).select('id').single(); if (error || !data) throw new Error(`Price-book entry deletion failed: ${error?.message || 'entry unavailable'}`); return { deleted: true, id }; },
  },
  {
    name: 'crm_delete_email_draft',
    description: 'Delete an email draft owned by the authenticated user after explicit confirmation.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, confirmed: { type: 'boolean' } }, required: ['id', 'confirmed'] },
    handler: async (args, ctx) => { requirePermission(ctx, 'email.manage'); if (args.confirmed !== true) return { confirmationRequired: true }; const id = requiredUuid(args.id, 'id'); const { data, error } = await ctx.supabase.from('crm_emails').delete().eq('id', id).eq('user_id', ctx.userId).eq('status', 'draft').select('id').single(); if (error || !data) throw new Error(`Email draft deletion failed: ${error?.message || 'draft unavailable'}`); return { deleted: true, id }; },
  },
  {
    name: 'crm_get_holiday_schema',
    description: 'Return the exact holiday definition structure required by crm_save_holiday.',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args, ctx) => { requirePermission(ctx, 'holidays.view'); return { requiredFields: ['name', 'start_date', 'end_date', 'all_users', 'is_recurring', 'frequency', 'recurs_every_weeks', 'weekly_days', 'monthly_repeat_type', 'monthly_day_of_month', 'monthly_interval', 'monthly_day_of_week', 'monthly_week_of_month', 'yearly_repeat_type', 'yearly_week_of_month', 'yearly_day_of_month', 'yearly_day_of_week', 'yearly_month'], dateFormat: 'ISO-8601 timestamp with timezone, for example 2099-12-14T00:00:00Z', userIds: 'Use [] when all_users=true; otherwise provide accessible user UUIDs.', example: { name: 'MCP test holiday', start_date: '2099-12-14T00:00:00Z', end_date: '2099-12-14T23:59:59Z', all_users: true, is_recurring: false, frequency: null, recurs_every_weeks: null, weekly_days: [], monthly_repeat_type: null, monthly_day_of_month: null, monthly_interval: null, monthly_day_of_week: null, monthly_week_of_month: null, yearly_repeat_type: null, yearly_week_of_month: null, yearly_day_of_month: null, yearly_day_of_week: null, yearly_month: null }, limits: { maxUsers: 200 } }; },
  },
  {
    name: 'crm_get_shift_schema',
    description: 'Return the exact shift definition structure required by crm_save_shift.',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args, ctx) => {
      requirePermission(ctx, 'business_hours.view');
      const block = { days: ['mon', 'tue', 'wed', 'thu', 'fri'], mode: 'same', per_day: { mon: { start: '09:00', end: '17:00' }, tue: { start: '09:00', end: '17:00' }, wed: { start: '09:00', end: '17:00' }, thu: { start: '09:00', end: '17:00' }, fri: { start: '09:00', end: '17:00' }, sat: { start: null, end: null }, sun: { start: null, end: null } } };
      return { requiredFields: ['name', 'time_zone', 'is_active', 'main', 'break1', 'break2'], timeZone: 'IANA timezone, for example Asia/Karachi', main: block, breaks: 'break1 and break2 use the same block shape; use mode none for an unused break.', example: { name: 'MCP test shift', time_zone: 'Asia/Karachi', is_active: false, main: block, break1: block, break2: { ...block, mode: 'none' } } };
    },
  },
  {
    name: 'crm_get_import_mapping_schema',
    description: 'Return the allowed lead-import target fields, match fields, and mapping format before preparing an import.',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args, ctx) => {
      requirePermission(ctx, 'imports.view');
      return {
        module: 'leads',
        mappingFormat: 'Object whose keys are CRM target fields and values are zero-based source CSV column indexes.',
        targetFields: ['title', 'first_name', 'last_name', 'email', 'phone', 'company_name', 'status', 'lead_source', 'industry', 'no_of_employees', 'annual_revenue', 'country', 'state', 'city', 'zip_code', 'fax', 'requirements'],
        matchFields: ['email', 'phone', 'first_name', 'last_name', 'company_name'],
        modes: { create: 'Create rows only; match must be empty.', update: 'Update matching rows; at least one match field is required.', both: 'Update matches and create unmatched rows; at least one match field is required.' },
        limits: { maxCsvBytes: 2097152, maxRows: 1000, maxColumns: 50, maxBatchRows: 250 },
        example: { first_name: 0, last_name: 1, email: 2, company_name: 3 },
      };
    },
  },
  {
    name: 'crm_list_sales_quotas',
    description: 'List sales quotas and targets visible under CRM permissions.',
    inputSchema: { type: 'object', properties: { periodType: { type: 'string', enum: ['monthly', 'quarterly', 'yearly'] }, periodStart: { type: 'string' }, limit: { type: 'number' } } },
    handler: async (args, ctx) => { requirePermission(ctx, 'sales_targets.view'); const limit = boundedLimit(args.limit, 100, 200); let query = ctx.supabase.from('crm_sales_quotas').select('*').order('period_start', { ascending: false }).limit(limit); if (args.periodType) query = query.eq('period_type', args.periodType); if (args.periodStart) query = query.eq('period_start', args.periodStart); const { data, error } = await query; if (error) throw new Error(`Sales quotas could not be loaded: ${error.message}`); return data || []; },
  },
  {
    name: 'crm_save_sales_quota',
    description: 'Create or update a sales quota for an accessible CRM user and period.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, userId: { type: 'string' }, periodType: { type: 'string', enum: ['monthly', 'quarterly', 'yearly'] }, periodStart: { type: 'string' }, periodEnd: { type: 'string' }, targetAmount: { type: 'number' }, currency: { type: 'string' } }, required: ['userId', 'periodType', 'periodStart', 'periodEnd', 'targetAmount'] },
    handler: async (args, ctx) => { requirePermission(ctx, 'sales_targets.manage'); const userId = requiredUuid(args.userId, 'userId'); await assertAccessibleAssignee(ctx, userId); const amount = Number(args.targetAmount); if (!Number.isFinite(amount) || amount < 0 || typeof args.currency !== 'string' && args.currency !== undefined) throw new Error('Invalid sales quota values'); const row = { user_id: userId, period_type: args.periodType, period_start: args.periodStart, period_end: args.periodEnd, target_amount: amount, currency: args.currency || 'USD', created_by_id: ctx.userId, updated_at: new Date().toISOString() }; const query = args.id ? ctx.supabase.from('crm_sales_quotas').update(row).eq('id', requiredUuid(args.id, 'id')) : ctx.supabase.from('crm_sales_quotas').upsert(row, { onConflict: 'user_id,period_type,period_start' }); const { data, error } = await query.select('*').single(); if (error || !data) throw new Error(`Sales quota save failed: ${error?.message || 'not saved'}`); return data; },
  },
  {
    name: 'crm_delete_sales_quota',
    description: 'Delete a sales quota after explicit confirmation.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, confirmed: { type: 'boolean' } }, required: ['id', 'confirmed'] },
    handler: async (args, ctx) => { requirePermission(ctx, 'sales_targets.manage'); if (args.confirmed !== true) return { confirmationRequired: true }; const id = requiredUuid(args.id, 'id'); const { data, error } = await ctx.supabase.from('crm_sales_quotas').delete().eq('id', id).select('id').single(); if (error || !data) throw new Error(`Sales quota deletion failed: ${error?.message || 'quota unavailable'}`); return { deleted: true, id }; },
  },
  {
    name: 'crm_list_workflow_rules',
    description: 'List workflow automation rules visible to the authenticated user.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'automation.view'); const limit = boundedLimit(args.limit, 100, 100);
      const { data, error } = await ctx.supabase.from('crm_workflow_rules').select('*').order('priority').order('created_at', { ascending: false }).limit(limit);
      if (error) throw new Error(`Workflow rules could not be loaded: ${error.message}`); return data || [];
    },
  },
  {
    name: 'crm_save_workflow_rule',
    description: 'Create or update an automation workflow rule using validated trigger and bounded condition/action JSON.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, description: { type: 'string' }, triggerEvent: { type: 'string' }, conditions: { type: 'array', maxItems: 20 }, actions: { type: 'array', maxItems: 20 }, priority: { type: 'number' }, isActive: { type: 'boolean' } }, required: ['name', 'triggerEvent', 'conditions', 'actions'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'automation.manage');
      const triggers = ['opportunity_created', 'opportunity_stage_changed', 'opportunity_closed_won', 'opportunity_closed_lost', 'task_overdue', 'meeting_scheduled', 'quotation_status_changed', 'record_assigned'];
      if (typeof args.name !== 'string' || !args.name.trim() || args.name.length > 255 || !triggers.includes(args.triggerEvent) || !Array.isArray(args.conditions) || args.conditions.length > 20 || !Array.isArray(args.actions) || args.actions.length > 20) throw new Error('Invalid workflow rule');
      const row = { name: args.name.trim(), description: args.description || null, trigger_event: args.triggerEvent, conditions: args.conditions, actions: args.actions, priority: Number.isInteger(args.priority) ? args.priority : 1, is_active: args.isActive !== false, updated_at: new Date().toISOString() };
      const query = args.id ? ctx.supabase.from('crm_workflow_rules').update(row).eq('id', requiredUuid(args.id, 'id')) : ctx.supabase.from('crm_workflow_rules').insert({ ...row, created_by_id: ctx.userId });
      const { data, error } = await query.select('*').single(); if (error || !data) throw new Error(`Workflow rule save failed: ${error?.message || 'not saved'}`); return data;
    },
  },
  {
    name: 'crm_toggle_workflow_rule',
    description: 'Enable or disable an automation workflow rule.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, active: { type: 'boolean' } }, required: ['id', 'active'] },
    handler: async (args, ctx) => { requirePermission(ctx, 'automation.manage'); const id = requiredUuid(args.id, 'id'); const { data, error } = await ctx.supabase.from('crm_workflow_rules').update({ is_active: args.active, updated_at: new Date().toISOString() }).eq('id', id).select('id,is_active').single(); if (error || !data) throw new Error(`Workflow toggle failed: ${error?.message || 'rule unavailable'}`); return data; },
  },
  {
    name: 'crm_delete_workflow_rule',
    description: 'Delete an automation workflow rule after explicit confirmation.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, confirmed: { type: 'boolean' } }, required: ['id', 'confirmed'] },
    handler: async (args, ctx) => { requirePermission(ctx, 'automation.manage'); if (args.confirmed !== true) return { confirmationRequired: true }; const id = requiredUuid(args.id, 'id'); const { data, error } = await ctx.supabase.from('crm_workflow_rules').delete().eq('id', id).select('id').single(); if (error || !data) throw new Error(`Workflow deletion failed: ${error?.message || 'rule unavailable'}`); return { deleted: true, id }; },
  },
  {
    name: 'crm_list_workflow_logs',
    description: 'List recent workflow execution logs.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
    handler: async (args, ctx) => { requirePermission(ctx, 'automation.view'); const limit = boundedLimit(args.limit, 100, 100); const { data, error } = await ctx.supabase.from('crm_workflow_logs').select('*').order('executed_at', { ascending: false }).limit(limit); if (error) throw new Error(`Workflow logs could not be loaded: ${error.message}`); return data || []; },
  },
  {
    name: 'crm_create_email_draft',
    description: 'Create an email draft linked to an authorized CRM record. Sending requires the configured server-side mailbox dispatch path.',
    inputSchema: { type: 'object', properties: { relatedToType: { type: 'string', enum: ['account', 'contact', 'opportunity', 'lead'] }, relatedToId: { type: 'string' }, recipientEmail: { type: 'string' }, recipientName: { type: 'string' }, ccEmails: { type: 'array', items: { type: 'string' }, maxItems: 20 }, bccEmails: { type: 'array', items: { type: 'string' }, maxItems: 20 }, subject: { type: 'string' }, bodyHtml: { type: 'string' } }, required: ['relatedToType', 'relatedToId', 'recipientEmail', 'subject', 'bodyHtml'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'email.manage');
      const relatedToId = requiredUuid(args.relatedToId, 'relatedToId');
      if (typeof args.recipientEmail !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(args.recipientEmail) || args.recipientEmail.length > 254) throw new Error('recipientEmail is invalid');
      if (typeof args.subject !== 'string' || !args.subject.trim() || args.subject.length > 500) throw new Error('subject must be 1-500 characters');
      if (typeof args.bodyHtml !== 'string' || args.bodyHtml.length > 200000) throw new Error('bodyHtml is invalid or too large');
      const relationTables: Record<string, string> = { account: 'accounts_readable', contact: 'contacts_readable', opportunity: 'opportunities_readable', lead: 'leads' };
      const { data: related, error: relationError } = await ctx.supabase.from(relationTables[args.relatedToType]).select('id').eq('id', relatedToId).single();
      if (relationError || !related) throw new Error('Related CRM record is unavailable');
      const { data, error } = await ctx.supabase.from('crm_emails').insert({ user_id: ctx.userId, related_to_type: args.relatedToType, related_to_id: relatedToId, recipient_email: args.recipientEmail.trim(), recipient_name: args.recipientName || null, cc_emails: Array.isArray(args.ccEmails) ? args.ccEmails : [], bcc_emails: Array.isArray(args.bccEmails) ? args.bccEmails : [], subject: args.subject.trim(), body_html: args.bodyHtml, status: 'draft', error_message: null, provider: null, sent_at: null }).select('id,related_to_type,related_to_id,recipient_email,subject,status,created_at').single();
      if (error || !data) throw new Error(`Email draft could not be created: ${error?.message || 'not created'}`);
      return data;
    },
  },
  {
    name: 'crm_list_price_books',
    description: 'List accessible price books and their active pricing entries.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'price_books.view');
      const limit = boundedLimit(args.limit, 50, 100);
      const { data, error } = await ctx.supabase.from('crm_price_books').select('id,name,description,is_standard,is_active,currency,effective_from,effective_to,created_at,updated_at').order('is_standard', { ascending: false }).order('name').limit(limit);
      if (error) throw new Error(`Price books could not be loaded: ${error.message}`);
      return data || [];
    },
  },
  {
    name: 'crm_save_price_book',
    description: 'Create or update a price book. Standard price-book protections remain enforced by database policies.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, description: { type: 'string' }, isStandard: { type: 'boolean' }, isActive: { type: 'boolean' }, currency: { type: 'string' }, effectiveFrom: { type: 'string' }, effectiveTo: { type: 'string' } }, required: ['name', 'currency'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'price_books.manage');
      const fields: Record<string, unknown> = { name: args.name, description: args.description || null, is_standard: args.isStandard === true, is_active: args.isActive !== false, currency: args.currency, effective_from: args.effectiveFrom || null, effective_to: args.effectiveTo || null, updated_at: new Date().toISOString() };
      if (typeof args.name !== 'string' || !args.name.trim() || args.name.length > 255 || typeof args.currency !== 'string' || !/^[A-Za-z]{3}$/.test(args.currency)) throw new Error('Invalid price-book name or currency');
      if (args.id) {
        const { data, error } = await ctx.supabase.from('crm_price_books').update(fields).eq('id', requiredUuid(args.id, 'id')).select('*').single();
        if (error || !data) throw new Error(`Price book update failed: ${error?.message || 'book unavailable'}`);
        return data;
      }
      const { data, error } = await ctx.supabase.from('crm_price_books').insert({ ...fields, created_by_id: ctx.userId }).select('*').single();
      if (error || !data) throw new Error(`Price book creation failed: ${error?.message || 'book was not created'}`);
      return data;
    },
  },
  {
    name: 'crm_save_price_book_entry',
    description: 'Create or update a product price-book entry.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, priceBookId: { type: 'string' }, productId: { type: 'string' }, unitPrice: { type: 'number' }, currency: { type: 'string' }, isActive: { type: 'boolean' } }, required: ['priceBookId', 'productId', 'unitPrice', 'currency'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'price_books.manage');
      const unitPrice = Number(args.unitPrice); if (!Number.isFinite(unitPrice) || unitPrice < 0 || typeof args.currency !== 'string' || !/^[A-Za-z]{3}$/.test(args.currency)) throw new Error('Invalid price-book entry values');
      const row = { price_book_id: requiredUuid(args.priceBookId, 'priceBookId'), product_id: requiredUuid(args.productId, 'productId'), unit_price: unitPrice, currency: args.currency.toUpperCase(), is_active: args.isActive !== false, updated_at: new Date().toISOString() };
      const query = args.id ? ctx.supabase.from('crm_price_book_entries').update(row).eq('id', requiredUuid(args.id, 'id')) : ctx.supabase.from('crm_price_book_entries').upsert(row, { onConflict: 'price_book_id, product_id, currency' });
      const { data, error } = await query.select('*').single();
      if (error || !data) throw new Error(`Price-book entry save failed: ${error?.message || 'entry was not saved'}`);
      return data;
    },
  },
  {
    name: 'crm_send_notification',
    description: 'Send a notification to an authorized CRM user in the caller’s reporting hierarchy.',
    inputSchema: { type: 'object', properties: { userId: { type: 'string' }, title: { type: 'string' }, message: { type: 'string' }, url: { type: 'string' }, category: { type: 'string', enum: ['general', 'lead', 'task', 'call', 'meeting', 'deal', 'system', 'campaign', 'account', 'contact'] } }, required: ['userId', 'title', 'message'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'notifications.create');
      const userId = requiredUuid(args.userId, 'userId');
      await assertAccessibleAssignee(ctx, userId);
      if (typeof args.title !== 'string' || !args.title.trim() || args.title.length > 200) throw new Error('title must be 1-200 characters');
      if (typeof args.message !== 'string' || !args.message.trim() || args.message.length > 4000) throw new Error('message must be 1-4000 characters');
      if (args.url !== undefined && (typeof args.url !== 'string' || args.url.length > 2000)) throw new Error('url must be at most 2000 characters');
      const { data, error } = await ctx.supabase.rpc('create_notification', { p_user_id: userId, p_title: args.title.trim(), p_message: args.message.trim(), p_url: args.url || null, p_category: args.category || 'general' });
      if (error || !data) throw new Error(`Notification could not be sent: ${error?.message || 'not created'}`);
      return { id: data, userId, sent: true };
    },
  },
  {
    name: 'crm_list_notifications',
    description: 'List notifications received by the authenticated CRM user.',
    inputSchema: { type: 'object', properties: { unreadOnly: { type: 'boolean' }, limit: { type: 'number' } } },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'notifications.view');
      const limit = boundedLimit(args.limit, 50, 100);
      let query = ctx.supabase.from('crm_notifications').select('id,title,message,url,category,read,read_at,created_at,sender_id').eq('user_id', ctx.userId).order('created_at', { ascending: false }).limit(limit);
      if (args.unreadOnly === true) query = query.eq('read', false);
      const { data, error } = await query;
      if (error) throw new Error(`Notifications could not be loaded: ${error.message}`);
      return data || [];
    },
  },
  {
    name: 'crm_mark_notification_read',
    description: 'Mark one received notification as read.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'notifications.update');
      const id = requiredUuid(args.id, 'id');
      const { data, error } = await ctx.supabase.from('crm_notifications').update({ read: true, read_at: new Date().toISOString() }).eq('id', id).eq('user_id', ctx.userId).select('id,read,read_at').single();
      if (error || !data) throw new Error(`Notification update failed: ${error?.message || 'notification unavailable'}`);
      return data;
    },
  },
  {
    name: 'crm_mark_all_notifications_read',
    description: 'Mark all unread notifications for the authenticated user as read.',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args, ctx) => {
      requirePermission(ctx, 'notifications.update');
      const { data, error } = await ctx.supabase.rpc('mark_all_notifications_read');
      if (error) throw new Error(`Notifications could not be marked read: ${error.message}`);
      return { updated: Number(data) || 0 };
    },
  },
  {
    name: 'crm_list_login_history',
    description: 'List authorized sign-in and sign-out events for the current user, bounded to 100 records.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' }, userId: { type: 'string' } } },
    handler: async (args, ctx) => {
      const canTeam = ctx.permissions.includes('login_history.view_team') && ctx.permissions.includes('users.view');
      if (!ctx.permissions.includes('login_history.view_own') && !canTeam) throw new Error('Access Denied: login history permission is required');
      const limit = boundedLimit(args.limit, 50, 100);
      const target = args.userId ? requiredUuid(args.userId, 'userId') : ctx.userId;
      if (target !== ctx.userId && !canTeam) throw new Error('Access Denied: team login history permission is required');
      const { data, error } = await ctx.supabase.from('crm_login_history').select('id,user_id,login_at,user_agent,ip,expires_at,ended_at,event_type').eq('user_id', target).order('login_at', { ascending: false }).limit(limit);
      if (error) throw new Error(`Login history could not be loaded: ${error.message}`);
      return data || [];
    },
  },
  {
    name: 'crm_list_export_history',
    description: 'List the authenticated user’s authorized export jobs and their processing status.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'exports.view');
      const limit = boundedLimit(args.limit, 50, 100);
      const { data, error } = await ctx.supabase.from('crm_export_jobs').select('id,module,status,processed_rows,part_count,output_bytes,error_message,created_at,updated_at,completed_at').order('created_at', { ascending: false }).limit(limit);
      if (error) throw new Error(`Export history could not be loaded: ${error.message}`);
      return data || [];
    },
  },
  {
    name: 'crm_list_recycle_bin',
    description: 'List soft-deleted CRM records available to the authenticated user.',
    inputSchema: { type: 'object', properties: { model: { type: 'string' }, limit: { type: 'number' } } },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'recycle_bin.view');
      const limit = boundedLimit(args.limit, 100, 100);
      const models = ['leads', 'accounts', 'contacts', 'opportunities', 'activities', 'departments', 'campaigns'];
      if (args.model !== undefined && (typeof args.model !== 'string' || !models.includes(args.model))) throw new Error('Invalid recycle-bin model');
      let query = ctx.supabase.from('crm_recycle_bin').select('id,model_name,record_id,record_name,deleted_by_id,deleted_at').order('deleted_at', { ascending: false }).limit(limit);
      if (args.model) query = query.eq('model_name', args.model);
      const { data, error } = await query;
      if (error) throw new Error(`Recycle bin could not be loaded: ${error.message}`);
      return data || [];
    },
  },
  {
    name: 'crm_restore_recycle_item',
    description: 'Restore one soft-deleted CRM record using the existing permission-checked database RPC.',
    inputSchema: { type: 'object', properties: { recycleId: { type: 'string' } }, required: ['recycleId'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'recycle_bin.restore');
      const id = requiredUuid(args.recycleId, 'recycleId');
      const { data, error } = await ctx.supabase.rpc('restore_recycle_bin_item', { p_recycle_id: id });
      if (error || data !== true) throw new Error(`Recycle-bin restore failed: ${error?.message || 'record was not restored'}`);
      return { restored: true, id };
    },
  },
  {
    name: 'crm_purge_recycle_item',
    description: 'Permanently remove one recycle-bin entry after explicit confirmation.',
    inputSchema: { type: 'object', properties: { recycleId: { type: 'string' }, confirmed: { type: 'boolean' } }, required: ['recycleId', 'confirmed'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'recycle_bin.delete');
      if (args.confirmed !== true) return { confirmationRequired: true, message: 'Set confirmed=true to permanently purge this recycle-bin entry.' };
      const id = requiredUuid(args.recycleId, 'recycleId');
      const { data, error } = await ctx.supabase.from('crm_recycle_bin').delete().eq('id', id).select('id').single();
      if (error || !data) throw new Error(`Recycle-bin purge failed: ${error?.message || 'entry unavailable'}`);
      return { purged: true, id };
    },
  },
  {
    name: 'crm_delete_role',
    description: 'Delete a custom role after explicit confirmation. Canonical roles are protected and cannot be deleted.',
    inputSchema: { type: 'object', properties: { roleId: { type: 'string' }, confirmed: { type: 'boolean' } }, required: ['roleId', 'confirmed'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'roles.update');
      const roleId = typeof args.roleId === 'string' ? args.roleId.trim() : '';
      if (!roleId || ['SUPER_ADMIN', 'HEAD_OF_SALES', 'RSM', 'SSM', 'ASM', 'BDO'].includes(roleId)) throw new Error('Only custom roles can be deleted');
      if (args.confirmed !== true) return { confirmationRequired: true, message: 'Set confirmed=true to delete this custom role.' };
      const { data, error } = await ctx.supabase.from('roles').delete().eq('id', roleId).select('id').single();
      if (error || !data) throw new Error(`Role deletion failed: ${error?.message || 'role unavailable'}`);
      return { deleted: true, id: data.id };
    },
  },
  {
    name: 'crm_export_campaigns',
    description: 'Export authorized campaign records as structured rows, bounded to 500 records.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'campaigns.export');
      const limit = boundedLimit(args.limit, 500, 500);
      const { data, error } = await ctx.supabase.from('campaigns_readable').select('id,campaign_name,campaign_type,status,start_date,end_date,expected_revenue,budget_cost,actual_cost,expected_response,number_sent,description,parent_campaign_id,created_at,updated_at').order('created_at', { ascending: false }).limit(limit);
      if (error) throw new Error(`Campaign export failed: ${error.message}`);
      return { module: 'campaigns', count: data?.length || 0, rows: data || [] };
    },
  },
  {
    name: 'crm_add_campaign_member',
    description: 'Add a lead or contact to an accessible campaign.',
    inputSchema: { type: 'object', properties: { campaignId: { type: 'string' }, memberType: { type: 'string', enum: ['lead', 'contact'] }, targetId: { type: 'string' }, status: { type: 'string', enum: ['planned', 'sent', 'recieved', 'responded'] } }, required: ['campaignId', 'memberType', 'targetId', 'status'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'campaigns.update');
      const campaignId = requiredUuid(args.campaignId, 'campaignId'); const targetId = requiredUuid(args.targetId, 'targetId');
      const row = { campaign_id: campaignId, member_type: args.memberType, lead_id: args.memberType === 'lead' ? targetId : null, contact_id: args.memberType === 'contact' ? targetId : null, member_status: args.status };
      const { data, error } = await ctx.supabase.from('campaign_members').insert(row).select('*').single();
      if (error || !data) throw new Error(`Campaign member could not be added: ${error?.message || 'not created'}`);
      return data;
    },
  },
  {
    name: 'crm_update_campaign_member',
    description: 'Update the status of a campaign member.',
    inputSchema: { type: 'object', properties: { campaignId: { type: 'string' }, memberId: { type: 'string' }, status: { type: 'string', enum: ['planned', 'sent', 'recieved', 'responded'] } }, required: ['campaignId', 'memberId', 'status'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'campaigns.update');
      const { data, error } = await ctx.supabase.from('campaign_members').update({ member_status: args.status }).eq('id', requiredUuid(args.memberId, 'memberId')).eq('campaign_id', requiredUuid(args.campaignId, 'campaignId')).select('*').single();
      if (error || !data) throw new Error(`Campaign member update failed: ${error?.message || 'member unavailable'}`);
      return data;
    },
  },
  {
    name: 'crm_remove_campaign_member',
    description: 'Remove a campaign member after explicit confirmation.',
    inputSchema: { type: 'object', properties: { campaignId: { type: 'string' }, memberId: { type: 'string' }, confirmed: { type: 'boolean' } }, required: ['campaignId', 'memberId', 'confirmed'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'campaigns.update');
      if (args.confirmed !== true) return { confirmationRequired: true, message: 'Set confirmed=true to remove this campaign member.' };
      const { data, error } = await ctx.supabase.from('campaign_members').delete().eq('id', requiredUuid(args.memberId, 'memberId')).eq('campaign_id', requiredUuid(args.campaignId, 'campaignId')).select('id').single();
      if (error || !data) throw new Error(`Campaign member removal failed: ${error?.message || 'member unavailable'}`);
      return { removed: true, id: data.id };
    },
  },
  {
    name: 'crm_save_business_hours',
    description: 'Create or update the single company business-hours definition. The database validates the complete schedule.',
    inputSchema: { type: 'object', properties: { definition: { type: 'object' }, create: { type: 'boolean' } }, required: ['definition', 'create'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, args.create === true ? 'business_hours.create' : 'business_hours.update');
      const { error } = await ctx.supabase.rpc('save_business_hours', { p_definition: args.definition, p_create: args.create === true });
      if (error) throw new Error(`Business hours save failed: ${error.message}`);
      return { saved: true };
    },
  },
  {
    name: 'crm_save_holiday',
    description: 'Create or update an accessible holiday definition and its scoped users.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, definition: { type: 'object' }, userIds: { type: 'array', items: { type: 'string' }, maxItems: 200 } }, required: ['definition', 'userIds'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, args.id ? 'holidays.update' : 'holidays.create');
      const userIds = Array.isArray(args.userIds) ? args.userIds.map((id: unknown) => requiredUuid(id, 'userId')) : [];
      const { data, error } = await ctx.supabase.rpc('save_holiday', { p_id: args.id ? requiredUuid(args.id, 'id') : null, p_definition: args.definition, p_users: userIds });
      if (error) throw new Error(`Holiday save failed: ${error.message}`);
      return { id: data };
    },
  },
  {
    name: 'crm_link_business_holidays',
    description: 'Link or unlink accessible company holidays from the business-hours calendar.',
    inputSchema: { type: 'object', properties: { holidayIds: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 200 }, remove: { type: 'boolean' } }, required: ['holidayIds', 'remove'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'business_hours.update');
      const ids = args.holidayIds.map((id: unknown) => requiredUuid(id, 'holidayId'));
      const { error } = await ctx.supabase.rpc('set_business_hour_holidays', { p_ids: ids, p_remove: args.remove === true });
      if (error) throw new Error(`Business holiday link failed: ${error.message}`);
      return { updated: ids.length, removed: args.remove === true };
    },
  },
  {
    name: 'crm_save_shift',
    description: 'Create or update a named shift-hours definition and scoped users.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, definition: { type: 'object' }, userIds: { type: 'array', items: { type: 'string' }, maxItems: 200 } }, required: ['definition', 'userIds'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, args.id ? 'business_hours.update' : 'business_hours.create');
      const userIds = Array.isArray(args.userIds) ? args.userIds.map((id: unknown) => requiredUuid(id, 'userId')) : [];
      const { data, error } = await ctx.supabase.rpc('save_shift_hours', { p_id: args.id ? requiredUuid(args.id, 'id') : null, p_definition: args.definition, p_users: userIds });
      if (error) throw new Error(`Shift save failed: ${error.message}`);
      return { id: data };
    },
  },
  {
    name: 'crm_delete_holiday',
    description: 'Delete an accessible holiday after the caller explicitly confirms the action.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, confirmed: { type: 'boolean' } }, required: ['id', 'confirmed'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'holidays.delete');
      if (args.confirmed !== true) return { confirmationRequired: true, message: 'Set confirmed=true to delete this holiday.' };
      const id = requiredUuid(args.id, 'id');
      const { error } = await ctx.supabase.rpc('delete_holiday', { p_id: id });
      if (error) throw new Error(`Holiday deletion failed: ${error.message}`);
      return { deleted: true, id };
    },
  },
  {
    name: 'crm_delete_shift',
    description: 'Delete an accessible named shift after explicit confirmation.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, confirmed: { type: 'boolean' } }, required: ['id', 'confirmed'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'business_hours.delete');
      if (args.confirmed !== true) return { confirmationRequired: true, message: 'Set confirmed=true to delete this shift.' };
      const id = requiredUuid(args.id, 'id');
      const { error } = await ctx.supabase.rpc('delete_shift_hours', { p_id: id });
      if (error) throw new Error(`Shift deletion failed: ${error.message}`);
      return { deleted: true, id };
    },
  },
  {
    name: 'crm_update_role_permissions',
    description: 'Replace the permission grants for a custom role. Canonical roles cannot be modified through this tool.',
    inputSchema: { type: 'object', properties: { roleId: { type: 'string' }, grants: { type: 'array', items: { type: 'object' }, maxItems: 300 } }, required: ['roleId', 'grants'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'roles.update');
      if (typeof args.roleId !== 'string' || !args.roleId.trim() || ['SUPER_ADMIN', 'HEAD_OF_SALES', 'RSM', 'SSM', 'ASM', 'BDO'].includes(args.roleId)) throw new Error('Only custom roles can be edited');
      if (!Array.isArray(args.grants) || args.grants.some((g: any) => typeof g?.permissionId !== 'string' || typeof g?.isGranted !== 'boolean')) throw new Error('grants must contain permissionId and isGranted');
      const { error: deleteError } = await ctx.supabase.from('role_permissions').delete().eq('role_id', args.roleId);
      if (deleteError) throw new Error(`Role permissions could not be cleared: ${deleteError.message}`);
      if (args.grants.length) {
        const { error } = await ctx.supabase.from('role_permissions').insert(args.grants.map((g: any) => ({ role_id: args.roleId, permission_id: g.permissionId, is_granted: g.isGranted })));
        if (error) throw new Error(`Role permissions could not be saved: ${error.message}`);
      }
      return { roleId: args.roleId, grants: args.grants.length };
    },
  },
  {
    name: 'crm_get_business_hours',
    description: 'Read the company business-hours definition visible to the authenticated user.',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args, ctx) => {
      requirePermission(ctx, 'business_hours.view');
      const { data, error } = await ctx.supabase.from('business_hours').select('id,definition,updated_at').eq('id', 1).maybeSingle();
      if (error) throw new Error(`Business hours could not be loaded: ${error.message}`);
      return data;
    },
  },
  {
    name: 'crm_list_holidays',
    description: 'List accessible holidays linked or unlinked to company business hours.',
    inputSchema: { type: 'object', properties: { linked: { type: 'boolean' }, search: { type: 'string' }, page: { type: 'number' } }, required: ['linked'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'holidays.view');
      requirePermission(ctx, 'business_hours.view');
      const page = boundedLimit(args.page, 1, 100000);
      const search = args.search === undefined ? '' : safeSearchTerm(args.search);
      const { data, error } = await ctx.supabase.rpc('business_holiday_catalog', { p_linked: args.linked === true, p_search: search, p_page: page });
      if (error) throw new Error(`Holiday catalog could not be loaded: ${error.message}`);
      return data || { count: 0, rows: [] };
    },
  },
  {
    name: 'crm_list_shifts',
    description: 'List accessible named shift-hour definitions.',
    inputSchema: { type: 'object', properties: { page: { type: 'number' }, search: { type: 'string' } } },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'business_hours.view');
      const page = boundedLimit(args.page, 1, 100000);
      const search = args.search === undefined ? '' : safeSearchTerm(args.search);
      const { data, error } = await ctx.supabase.rpc('shift_hours_catalog', { p_page: page, p_search: search });
      if (error) throw new Error(`Shift catalog could not be loaded: ${error.message}`);
      return data || { count: 0, rows: [] };
    },
  },
  {
    name: 'crm_prepare_lead_import',
    description: 'Prepare a bounded CSV lead import job. The import requires imports and lead create permissions and never bypasses field-level access controls.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Import name, 1-100 characters' },
        filename: { type: 'string', description: 'CSV filename' },
        csv: { type: 'string', description: 'Original CSV text, maximum 2 MiB' },
        headers: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 50 },
        rows: { type: 'array', items: { type: 'array', items: { type: 'string' } }, minItems: 1, maxItems: 1000 },
      },
      required: ['name', 'filename', 'csv', 'headers', 'rows'],
    },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'imports.create');
      requirePermission(ctx, 'imports.view');
      requirePermission(ctx, 'leads.create');
      requirePermission(ctx, 'leads.view');
      if (typeof args.name !== 'string' || args.name.trim().length < 1 || args.name.trim().length > 100) throw new Error('name must be 1-100 characters');
      if (typeof args.filename !== 'string' || !/\.csv$/iu.test(args.filename) || args.filename.length > 255) throw new Error('filename must be a CSV filename');
      if (typeof args.csv !== 'string' || Buffer.byteLength(args.csv, 'utf8') > 2 * 1024 * 1024) throw new Error('csv exceeds the 2 MiB limit');
      if (!Array.isArray(args.headers) || args.headers.length < 1 || args.headers.length > 50 || args.headers.some((v: unknown) => typeof v !== 'string' || !v.trim() || v.length > 4000)) throw new Error('headers are invalid');
      if (new Set(args.headers.map((v: string) => v.toLowerCase())).size !== args.headers.length) throw new Error('headers must be unique');
      if (!Array.isArray(args.rows) || args.rows.length < 1 || args.rows.length > 1000 || Buffer.byteLength(JSON.stringify(args.rows), 'utf8') > 4 * 1024 * 1024) throw new Error('rows exceed the import limits');
      if (args.rows.some((row: unknown) => !Array.isArray(row) || row.length !== args.headers.length || row.some((v: unknown) => typeof v !== 'string' || v.length > 4000))) throw new Error('rows must match the header count and contain text cells');
      const { data, error } = await ctx.supabase.rpc('create_lead_import', { p_name: args.name.trim(), p_filename: args.filename, p_csv: args.csv, p_headers: args.headers, p_rows: args.rows });
      if (error || !data) throw new Error(`Lead import could not be prepared: ${error?.message || 'no job was created'}`);
      return { jobId: data, status: 'ready', rows: args.rows.length, headers: args.headers };
    },
  },
  {
    name: 'crm_run_lead_import',
    description: 'Run or resume a prepared lead import in a bounded batch. Update/both modes also require leads.update.',
    inputSchema: {
      type: 'object',
      properties: {
        jobId: { type: 'string' }, mapping: { type: 'object', additionalProperties: { type: 'integer', minimum: 0, maximum: 49 }, propertyNames: { enum: ['title', 'first_name', 'last_name', 'email', 'phone', 'company_name', 'status', 'lead_source', 'industry', 'no_of_employees', 'annual_revenue', 'country', 'state', 'city', 'zip_code', 'fax', 'requirements'] } }, mode: { type: 'string', enum: ['create', 'update', 'both'] },
        match: { type: 'array', items: { type: 'string', enum: ['email', 'phone', 'first_name', 'last_name', 'company_name'] }, maxItems: 5 },
        limit: { type: 'number', minimum: 1, maximum: 250 },
      },
      required: ['jobId', 'mapping', 'mode', 'match'],
    },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'imports.create');
      requirePermission(ctx, 'imports.view');
      requirePermission(ctx, 'leads.create');
      requirePermission(ctx, 'leads.view');
      const jobId = requiredUuid(args.jobId, 'jobId');
      if (!['create', 'update', 'both'].includes(args.mode) || !args.mapping || typeof args.mapping !== 'object' || Array.isArray(args.mapping)) throw new Error('Invalid import mode or mapping');
      const match = Array.isArray(args.match) ? args.match : [];
      if (new Set(match).size !== match.length || match.some((v: unknown) => !['email', 'phone', 'first_name', 'last_name', 'company_name'].includes(String(v)))) throw new Error('Invalid match fields');
      if (args.mode !== 'create' && !match.length) throw new Error('Update imports require at least one match field');
      if (args.mode !== 'create') requirePermission(ctx, 'leads.update');
      const limit = boundedLimit(args.limit, 250, 250);
      const { data, error } = await ctx.supabase.rpc('run_lead_import', { p_job: jobId, p_mapping: args.mapping, p_mode: args.mode, p_match: match, p_limit: limit });
      if (error || !data) throw new Error(`Lead import failed: ${error?.message || 'no result returned'}`);
      return data;
    },
  },
  {
    name: 'crm_whoami',
    description: 'Returns the currently authenticated CRM user context, assigned canonical role, hierarchy scope, and permissions.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
    handler: async (_args, ctx) => {
      return {
        userId: ctx.userId,
        email: ctx.email,
        fullName: ctx.fullName,
        primaryRole: ctx.primaryRole,
        roles: ctx.roles,
        managerId: ctx.managerId,
        permissionsCount: ctx.permissions.length,
        status: 'AUTHENTICATED_AND_ACTIVE',
      };
    },
  },
  {
    name: 'crm_get_my_permissions',
    description: 'Lists all effective permissions configured for the authenticated user based on their active roles.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
    handler: async (_args, ctx) => {
      return {
        userId: ctx.userId,
        role: ctx.primaryRole,
        permissions: ctx.permissions.sort(),
      };
    },
  },

  // 2. UNIFIED SEARCH
  {
    name: 'crm_search_records',
    description: 'Search across Leads, Accounts, Contacts, and Opportunities respecting user RLS visibility and module permissions.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search term or query string' },
        limit: { type: 'number', description: 'Max results per entity type (default 10)' },
      },
      required: ['query'],
    },
    handler: async (args, ctx) => {
      const q = `%${safeSearchTerm(args.query)}%`;
      const limit = boundedLimit(args.limit, 10, 50);
      const hiddenLeadFields = ctx.permissions.includes('leads.view') ? await getDeniedLeadFields(ctx) : new Set<string>();
      const leadSearchFields = ['first_name', 'last_name', 'company_name', 'email'].filter(field => !hiddenLeadFields.has(field));

      // Verify module permissions before querying each entity
      const searchLeads = ctx.permissions.includes('leads.view') && leadSearchFields.length
        ? ctx.supabase.from('leads').select('id, first_name, last_name, company_name, email, status').or(leadSearchFields.map(field => `${field}.ilike.${q}`).join(',')).limit(limit)
        : Promise.resolve({ data: [], error: null });

      const searchAccounts = ctx.permissions.includes('accounts.view')
        ? ctx.supabase.from('accounts_readable').select('id, name, industry, website, contact_number, account_type').ilike('name', q).limit(limit)
        : Promise.resolve({ data: [], error: null });

      const searchContacts = ctx.permissions.includes('contacts.view')
        ? ctx.supabase.from('contacts_readable').select('id, first_name, last_name, email, contact_number, title').or(`first_name.ilike.${q},last_name.ilike.${q},email.ilike.${q}`).limit(limit)
        : Promise.resolve({ data: [], error: null });

      const searchOpps = ctx.permissions.includes('opportunities.view')
        ? ctx.supabase.from('opportunities_readable').select('id, name, stage, amount, probability').ilike('name', q).limit(limit)
        : Promise.resolve({ data: [], error: null });

      const [leadsRes, accountsRes, contactsRes, oppsRes] = await Promise.all([
        searchLeads,
        searchAccounts,
        searchContacts,
        searchOpps,
      ]);

      const queryError = leadsRes.error || accountsRes.error || contactsRes.error || oppsRes.error;
      if (queryError) throw new Error(`Failed to search CRM records: ${queryError.message}`);

      return {
        leads: await maskConfiguredLeadFields((leadsRes.data ?? []).map(r => maskSensitiveFields(r, ctx.primaryRole)), ctx, hiddenLeadFields),
        accounts: (accountsRes.data ?? []).map(r => maskSensitiveFields(r, ctx.primaryRole)),
        contacts: (contactsRes.data ?? []).map(r => maskSensitiveFields(r, ctx.primaryRole)),
        opportunities: (oppsRes.data ?? []).map(r => maskSensitiveFields(r, ctx.primaryRole)),
      };
    },
  },

  // 3. LEADS TOOLS
  {
    name: 'crm_list_leads',
    description: 'List leads accessible to the authenticated user with optional filtering by status and pagination.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'Filter by lead status (e.g., new, contacted, qualified)' },
        page: { type: 'number', description: 'Page number (default 1)' },
        pageSize: { type: 'number', description: 'Results per page (default 20, max 100)' },
      },
    },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'leads.view');
      const page = boundedLimit(args.page, 1, 100000);
      const pageSize = boundedLimit(args.pageSize, 20, 100);
      const offset = (page - 1) * pageSize;
      if (args.status && (await getDeniedLeadFields(ctx)).has('status')) {
        throw new Error('Access Denied: Lead status filtering is unavailable');
      }

      let query = ctx.supabase
        .from('leads')
        .select('*', { count: 'exact' });

      if (args.status) {
        query = query.eq('status', args.status);
      }

      const { data, count, error } = await query
        .range(offset, offset + pageSize - 1)
        .order('created_at', { ascending: false });

      if (error) throw new Error(`Failed to list leads: ${error.message}`);

      return {
        total: count,
        page,
        pageSize,
        leads: await maskConfiguredLeadFields((data || []).map(lead => maskSensitiveFields(lead, ctx.primaryRole)), ctx),
      };
    },
  },
  {
    name: 'crm_get_lead',
    description: 'Get complete details for a single Lead by ID, provided the user has view access.',
    inputSchema: {
      type: 'object',
      properties: {
        leadId: { type: 'string', description: 'UUID of the lead' },
      },
      required: ['leadId'],
    },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'leads.view');
      const { data, error } = await ctx.supabase
        .from('leads')
        .select('*')
        .eq('id', args.leadId)
        .single();

      if (error || !data) {
        throw new Error(`Lead not found or inaccessible under your organizational scope: ${args.leadId}`);
      }

      return (await maskConfiguredLeadFields([maskSensitiveFields(data, ctx.primaryRole)], ctx))[0];
    },
  },
  {
    name: 'crm_create_lead',
    description: 'Create a new Lead record. The lead will be assigned to the user unless user possesses leads.assign permissions.',
    inputSchema: {
      type: 'object',
      properties: {
        firstName: { type: 'string', description: 'Lead first name' },
        lastName: { type: 'string', description: 'Lead last name' },
        title: { type: 'string', description: 'Lead title (optional; generated if omitted)' },
        email: { type: 'string', description: 'Lead email address' },
        phone: { type: 'string', description: 'Lead phone number' },
        company: { type: 'string', description: 'Company or organization' },
        status: { type: 'string', enum: ALLOWED_LEAD_STATUSES as any, description: 'Initial status (default new)' },
        source: { type: 'string', description: 'Lead source' },
        assignedTo: { type: 'string', description: 'User ID to assign the lead to (requires leads.assign)' },
      },
      required: ['firstName', 'lastName'],
    },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'leads.create');

      let assignedTo = ctx.userId;
      if (args.assignedTo && args.assignedTo !== ctx.userId) {
        requirePermission(ctx, 'leads.assign');
        await assertAccessibleAssignee(ctx, args.assignedTo);
        assignedTo = args.assignedTo;
      }

      const status = (args.status || 'new').toLowerCase().trim();
      if (!ALLOWED_LEAD_STATUSES.includes(status as AllowedLeadStatus)) {
        throw new Error(`Invalid lead status "${args.status}". Authoritative allowed values: ${ALLOWED_LEAD_STATUSES.join(', ')}`);
      }
      if (status === 'convert') throw new Error('Use the authorized Lead conversion workflow to convert a Lead');

      const leadPayload = {
        first_name: args.firstName.trim(),
        last_name: args.lastName.trim(),
        title: args.title?.trim() || `${args.company || ''}/${args.firstName}/${ctx.email}`,
        email: args.email?.trim() || null,
        phone: args.phone?.trim() || null,
        company_name: args.company?.trim() || null,
        status,
        lead_source: args.source?.trim() || 'AI_AGENT_MCP',
        lead_owner_id: assignedTo,
        created_by_id: ctx.userId,
      };

      const { data, error } = await ctx.supabase
        .from('leads')
        .insert([leadPayload])
        .select()
        .single();

      if (error) throw new Error(`Lead creation failed: ${error.message}`);
      return (await maskConfiguredLeadFields([data], ctx))[0];
    },
  },
  {
    name: 'crm_update_lead',
    description: 'Update existing lead fields (status, company, phone, etc.).',
    inputSchema: {
      type: 'object',
      properties: {
        leadId: { type: 'string', description: 'UUID of the lead' },
        status: { type: 'string', enum: ALLOWED_LEAD_STATUSES as any, description: 'New lead status' },
        phone: { type: 'string', description: 'Updated phone' },
        email: { type: 'string', description: 'Updated email' },
        company: { type: 'string', description: 'Updated company' },
        assignedTo: { type: 'string', description: 'Reassign lead owner (requires leads.assign)' },
      },
      required: ['leadId'],
    },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'leads.update');

      // Verify lead is accessible under caller's RLS before updating
      const { data: existingLead, error: lookupError } = await ctx.supabase
        .from('leads')
        .select('id, lead_owner_id, status')
        .eq('id', args.leadId)
        .single();

      if (lookupError || !existingLead) {
        throw new Error(`Lead ${args.leadId} not found or inaccessible under your organizational scope.`);
      }

      const updates: Record<string, any> = {};

      if (args.status) {
        const normStatus = args.status.toLowerCase().trim();
        if (!ALLOWED_LEAD_STATUSES.includes(normStatus as AllowedLeadStatus)) {
          throw new Error(`Invalid lead status "${args.status}". Authoritative allowed values: ${ALLOWED_LEAD_STATUSES.join(', ')}`);
        }
        if (normStatus === 'convert') throw new Error('Use the authorized Lead conversion workflow to convert a Lead');
        updates.status = normStatus;
      }

      if (args.phone !== undefined) updates.phone = args.phone?.trim() || null;
      if (args.email !== undefined) updates.email = args.email?.trim() || null;
      if (args.company !== undefined) updates.company_name = args.company?.trim() || null;

      if (args.assignedTo && args.assignedTo !== existingLead.lead_owner_id) {
        requirePermission(ctx, 'leads.assign');
        await assertAccessibleAssignee(ctx, args.assignedTo);
        updates.lead_owner_id = args.assignedTo;
      }

      if (Object.keys(updates).length === 0) {
        return existingLead;
      }

      const { data, error } = await ctx.supabase
        .from('leads')
        .update(updates)
        .eq('id', args.leadId)
        .select()
        .single();

      if (error || !data) {
        throw new Error(`Failed to update lead: ${error?.message || 'Lead not found or inaccessible.'}`);
      }

      return (await maskConfiguredLeadFields([data], ctx))[0];
    },
  },

  {
    name: 'crm_assign_lead',
    description: 'Assign an accessible lead to yourself or a user within your reporting hierarchy.',
    inputSchema: { type: 'object', properties: { leadId: { type: 'string' }, assignedTo: { type: 'string' } }, required: ['leadId', 'assignedTo'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'leads.assign');
      const leadId = requiredUuid(args.leadId, 'leadId');
      const ownerId = requiredUuid(args.assignedTo, 'assignedTo');
      await assertAccessibleAssignee(ctx, ownerId);
      const { data, error } = await ctx.supabase.from('leads').update({ lead_owner_id: ownerId }).eq('id', leadId).select('id,lead_owner_id').single();
      if (error || !data) throw new Error('Lead assignment was denied or the lead is inaccessible');
      return data;
    },
  },
  {
    name: 'crm_export_leads',
    description: 'Export authorized lead fields as rows with field visibility enforced.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number', minimum: 1, maximum: 500 }, search: { type: 'string' } } },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'leads.export');
      requirePermission(ctx, 'leads.view');
      const limit = boundedLimit(args.limit, 100, 500);
      let query = ctx.supabase.from('leads').select('id,title,first_name,last_name,email,status,lead_source,industry,annual_revenue').limit(limit);
      if (args.search !== undefined) query = query.ilike('title', `%${safeSearchTerm(args.search)}%`);
      const { data, error } = await query.order('id', { ascending: true });
      if (error) throw new Error(`Lead export failed: ${error.message}`);
      return maskConfiguredLeadFields(data || [], ctx);
    },
  },

  {
    name: 'crm_update_user',
    description: 'Update an employee profile.',
    inputSchema: { type: 'object', properties: { userId: { type: 'string' }, firstName: { type: 'string' }, lastName: { type: 'string' }, phone: { type: 'string' }, department: { type: 'string' }, designation: { type: 'string' } }, required: ['userId'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'users.update');
      const id = requiredUuid(args.userId, 'userId');
      const changes: Record<string, unknown> = {};
      for (const [input, column] of Object.entries({ firstName: 'first_name', lastName: 'last_name', phone: 'phone', department: 'department', designation: 'designation' })) if (args[input] !== undefined) changes[column] = args[input];
      if (!Object.keys(changes).length) throw new Error('At least one editable field is required');
      const { data, error } = await ctx.supabase.from('user_profiles').update(changes).eq('id', id).select('id,email,first_name,last_name,phone,department,designation,is_active').single();
      if (error || !data) throw new Error('User update was denied or the user is inaccessible');
      return data;
    },
  },
  {
    name: 'crm_deactivate_user',
    description: 'Activate or deactivate an employee profile.',
    inputSchema: { type: 'object', properties: { userId: { type: 'string' }, active: { type: 'boolean' } }, required: ['userId', 'active'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'users.deactivate');
      const id = requiredUuid(args.userId, 'userId');
      const { data, error } = await ctx.supabase.from('user_profiles').update({ is_active: args.active }).eq('id', id).select('id,email,is_active').single();
      if (error || !data) throw new Error('User activation change was denied or the user is inaccessible');
      return data;
    },
  },
  {
    name: 'crm_create_role',
    description: 'Create a custom CRM role.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, description: { type: 'string' }, hierarchyRank: { type: 'number' } }, required: ['id', 'name'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'roles.create');
      const { data, error } = await ctx.supabase.from('roles').insert({ id: args.id, name: args.name, description: args.description || null, hierarchy_rank: args.hierarchyRank ?? null, is_canonical: false, is_active: true }).select('*').single();
      if (error || !data) throw new Error(`Role creation failed: ${error?.message || 'record was not created'}`);
      return data;
    },
  },
  {
    name: 'crm_update_role',
    description: 'Update a configurable custom CRM role.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, description: { type: 'string' }, hierarchyRank: { type: 'number' }, isActive: { type: 'boolean' } }, required: ['id'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'roles.update');
      const changes: Record<string, unknown> = {};
      for (const [input, column] of Object.entries({ name: 'name', description: 'description', hierarchyRank: 'hierarchy_rank', isActive: 'is_active' })) if (args[input] !== undefined) changes[column] = args[input];
      if (!Object.keys(changes).length) throw new Error('At least one editable field is required');
      const { data, error } = await ctx.supabase.from('roles').update(changes).eq('id', args.id).eq('is_canonical', false).select('*').single();
      if (error || !data) throw new Error('Role update was denied, protected, or inaccessible');
      return data;
    },
  },
  {
    name: 'crm_assign_role',
    description: 'Assign or revoke a role for an employee.',
    inputSchema: { type: 'object', properties: { userId: { type: 'string' }, roleId: { type: 'string' }, assigned: { type: 'boolean' } }, required: ['userId', 'roleId', 'assigned'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'roles.assign');
      const userId = requiredUuid(args.userId, 'userId');
      if (args.assigned) {
        const { data, error } = await ctx.supabase.from('user_roles').upsert({ user_id: userId, role_id: args.roleId, assigned_by: ctx.userId }).select('*').single();
        if (error || !data) throw new Error(`Role assignment failed: ${error?.message || 'assignment was not saved'}`);
        return data;
      }
      const { error } = await ctx.supabase.from('user_roles').delete().eq('user_id', userId).eq('role_id', args.roleId);
      if (error) throw new Error(`Role revocation failed: ${error.message}`);
      return { userId, roleId: args.roleId, assigned: false };
    },
  },

  // 4. ACCOUNTS & CONTACTS
  {
    name: 'crm_export_accounts',
    description: 'Export authorized account records as structured rows, bounded to 500 records.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'accounts.export');
      const limit = boundedLimit(args.limit, 500, 500);
      const { data, error } = await ctx.supabase.from('accounts_readable').select('*').order('name').limit(limit);
      if (error) throw new Error(`Account export failed: ${error.message}`);
      return { module: 'accounts', count: data?.length || 0, rows: data || [] };
    },
  },
  {
    name: 'crm_export_contacts',
    description: 'Export authorized contact records as structured rows, bounded to 500 records.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'contacts.export');
      const limit = boundedLimit(args.limit, 500, 500);
      const { data, error } = await ctx.supabase.from('contacts_readable').select('*').order('last_name').limit(limit);
      if (error) throw new Error(`Contact export failed: ${error.message}`);
      return { module: 'contacts', count: data?.length || 0, rows: (data || []).map(row => maskSensitiveFields(row, ctx.primaryRole)) };
    },
  },
  {
    name: 'crm_export_opportunities',
    description: 'Export authorized opportunity records as structured rows, bounded to 500 records.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'opportunities.export');
      const limit = boundedLimit(args.limit, 500, 500);
      const { data, error } = await ctx.supabase.from('opportunities_readable').select('*').order('created_at', { ascending: false }).limit(limit);
      if (error) throw new Error(`Opportunity export failed: ${error.message}`);
      return { module: 'opportunities', count: data?.length || 0, rows: (data || []).map(row => maskSensitiveFields(row, ctx.primaryRole)) };
    },
  },
  {
    name: 'crm_create_account',
    description: 'Create a business account owned by the authenticated user. Requires accounts.create.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', description: 'Account name' } },
      required: ['name'],
    },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'accounts.create');
      if (Object.keys(args).some(key => key !== 'name')) throw new Error('Unsupported account field');
      if (typeof args.name !== 'string' || !args.name.trim() || args.name.length > 200) throw new Error('name must be nonempty text under 200 characters');
      const { data, error } = await ctx.supabase.from('accounts')
        .insert({ name: args.name.trim(), account_owner_id: ctx.userId }).select('id').single();
      if (error || !data) throw new Error('Account creation was denied or failed');
      return { id: data.id, name: args.name.trim() };
    },
  },
  {
    name: 'crm_list_users',
    description: 'Resolve visible CRM employee IDs to names and designations within the caller’s reporting hierarchy. Requires users.view.',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number', minimum: 1, maximum: 100, description: 'Maximum users (default 50)' } },
    },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'users.view');
      const limit = boundedLimit(args.limit, 50, 100);
      const { data: scopedUsers, error: scopeError } = await ctx.supabase.rpc('get_accessible_user_ids', { p_acting_user_id: ctx.userId });
      if (scopeError || !Array.isArray(scopedUsers)) throw new Error('User hierarchy scope could not be verified');
      const ids = [...new Set([ctx.userId, ...scopedUsers.map((row: { accessible_user_id: string }) => row.accessible_user_id)])];
      const { data, error } = await ctx.supabase.from('user_profiles')
        .select('id, first_name, last_name, designation, is_active')
        .in('id', ids).eq('is_active', true).order('first_name').limit(limit);
      if (error) throw new Error('Visible users could not be listed');
      return (data || []).map(user => ({ id: user.id, fullName: `${user.first_name || ''} ${user.last_name || ''}`.trim(), designation: user.designation }));
    },
  },
  {
    name: 'crm_list_accounts',
    description: 'List business accounts accessible under current user permissions.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Max records (default 25)' },
      },
    },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'accounts.view');
      const limit = boundedLimit(args.limit, 25, 100);

      const { data, error } = await ctx.supabase
        .from('accounts_readable')
        .select('*')
        .limit(limit)
        .order('name');

      if (error) throw new Error(`Failed to list accounts: ${error.message}`);
      return (data || []).map(acc => maskSensitiveFields(acc, ctx.primaryRole));
    },
  },
  {
    name: 'crm_list_contacts',
    description: 'List contacts within user scope, optionally filtered by accountId.',
    inputSchema: {
      type: 'object',
      properties: {
        accountId: { type: 'string', description: 'Optional account UUID' },
        limit: { type: 'number', description: 'Max records (default 25)' },
      },
    },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'contacts.view');
      const limit = boundedLimit(args.limit, 25, 100);

      let query = ctx.supabase.from('contacts_readable').select('*').limit(limit);
      if (args.accountId) {
        query = query.eq('account_id', args.accountId);
      }

      const { data, error } = await query;
      if (error) throw new Error(`Failed to list contacts: ${error.message}`);
      return (data || []).map(c => maskSensitiveFields(c, ctx.primaryRole));
    },
  },

  // 5. OPPORTUNITIES & DEALS
  {
    name: 'crm_list_opportunities',
    description: 'List sales opportunities/pipeline deals accessible to the authenticated user.',
    inputSchema: {
      type: 'object',
      properties: {
        stage: { type: 'string', description: 'Optional stage filter' },
        limit: { type: 'number', description: 'Max records (default 25)' },
      },
    },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'opportunities.view');
      const limit = boundedLimit(args.limit, 25, 100);

      let query = ctx.supabase.from('opportunities_readable').select('*').limit(limit);
      if (args.stage) {
        query = query.eq('stage', args.stage);
      }

      const { data, error } = await query.order('created_at', { ascending: false });
      if (error) throw new Error(`Failed to list opportunities: ${error.message}`);
      return (data || []).map(opp => maskSensitiveFields(opp, ctx.primaryRole));
    },
  },
  {
    name: 'crm_create_opportunity',
    description: 'Create a new sales opportunity under an account.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Opportunity title' },
        accountId: { type: 'string', description: 'Account UUID' },
        amount: { type: 'number', minimum: 0, description: 'Deal value amount' },
        stage: { type: 'string', enum: ALLOWED_OPPORTUNITY_STAGES as any, description: 'Stage (default prospecting)' },
        closeDate: { type: 'string', format: 'date', description: 'Expected close date (YYYY-MM-DD)' },
        assignedTo: { type: 'string', description: 'Opportunity owner ID (requires hierarchy access)' },
      },
      required: ['title', 'accountId', 'amount', 'closeDate'],
    },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'opportunities.create');

      // 1. Stage Validation
      const rawStage = (args.stage || 'prospecting').toLowerCase().trim();
      if (!ALLOWED_OPPORTUNITY_STAGES.includes(rawStage as AllowedOpportunityStage)) {
        throw new Error(`Invalid opportunity stage "${args.stage}". Authoritative allowed values: ${ALLOWED_OPPORTUNITY_STAGES.join(', ')}`);
      }

      // 2. Account verification under caller scope
      const { data: account, error: accError } = await ctx.supabase
        .from('accounts_readable')
        .select('id, name')
        .eq('id', args.accountId)
        .single();

      if (accError || !account) {
        throw new Error(`Account ${args.accountId} not found or inaccessible under your organizational scope.`);
      }

      // 3. Ownership Hierarchy Verification
      let ownerId = ctx.userId;
      if (args.assignedTo && args.assignedTo !== ctx.userId) {
        await assertAccessibleAssignee(ctx, args.assignedTo);
        ownerId = args.assignedTo;
      }

      // 4. Amount Validation
      const amount = Number(args.amount);
      if (!Number.isFinite(amount) || amount < 0) {
        throw new Error('Opportunity amount must be a positive number.');
      }

      const payload = {
        name: args.title.trim(),
        account_id: args.accountId,
        amount,
        stage: rawStage,
        close_date: args.closeDate,
        owner_id: ownerId,
      };

      // Opportunities table requires insert with select('id') due to selective column grants
      const { data: insertRes, error: insertError } = await ctx.supabase
        .from('opportunities')
        .insert([payload])
        .select('id')
        .single();

      if (insertError || !insertRes) {
        throw new Error(`Opportunity creation failed: ${insertError?.message || 'Insert rejected by RLS.'}`);
      }

      // Read back through authorized readable view
      const { data: oppRecord, error: readError } = await ctx.supabase
        .from('opportunities_readable')
        .select('*')
        .eq('id', insertRes.id)
        .single();

      if (readError || !oppRecord) {
        return { id: insertRes.id, ...payload };
      }

      return maskSensitiveFields(oppRecord, ctx.primaryRole);
    },
  },

  // 6. TASKS & ACTIVITIES
  {
    name: 'crm_update_opportunity',
    description: 'Edit an accessible sales opportunity. Requires opportunities.update; ownership changes also require authorized hierarchy access.',
    inputSchema: {
      type: 'object',
      properties: {
        opportunityId: { type: 'string', description: 'Opportunity UUID' },
        title: { type: 'string', description: 'Updated opportunity name' },
        stage: { type: 'string', enum: ALLOWED_OPPORTUNITY_STAGES as any },
        amount: { type: 'number', minimum: 0 },
        closeDate: { type: 'string', format: 'date' },
        assignedTo: { type: 'string', description: 'New owner UUID' },
      },
      required: ['opportunityId'],
    },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'opportunities.update');
      if (Object.keys(args).some(key => !['opportunityId', 'title', 'stage', 'amount', 'closeDate', 'assignedTo'].includes(key))) throw new Error('Unsupported opportunity field');
      const id = requiredUuid(args.opportunityId, 'opportunityId');
      const { data: existing, error: accessError } = await ctx.supabase.from('opportunities_readable').select('id').eq('id', id).single();
      if (accessError || !existing) throw new Error('Opportunity not found or inaccessible');
      const changes: Record<string, string | number> = {};
      if (args.title !== undefined) {
        if (typeof args.title !== 'string' || !args.title.trim() || args.title.length > 200) throw new Error('title must be nonempty text under 200 characters');
        changes.name = args.title.trim();
      }
      if (args.stage !== undefined) {
        if (typeof args.stage !== 'string' || !ALLOWED_OPPORTUNITY_STAGES.includes(args.stage as AllowedOpportunityStage)) throw new Error('Invalid opportunity stage');
        changes.stage = args.stage;
      }
      if (args.amount !== undefined) {
        if (typeof args.amount !== 'number' || !Number.isFinite(args.amount) || args.amount < 0) throw new Error('amount must be a nonnegative number');
        changes.amount = args.amount;
      }
      if (args.closeDate !== undefined) {
        if (typeof args.closeDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(args.closeDate) || Number.isNaN(Date.parse(`${args.closeDate}T00:00:00Z`))) throw new Error('closeDate must be a valid YYYY-MM-DD date');
        changes.close_date = args.closeDate;
      }
      if (args.assignedTo !== undefined) {
        const ownerId = requiredUuid(args.assignedTo, 'assignedTo');
        await assertAccessibleAssignee(ctx, ownerId);
        changes.owner_id = ownerId;
      }
      if (!Object.keys(changes).length) throw new Error('At least one editable field is required');
      const { data: updated, error: updateError } = await ctx.supabase.from('opportunities').update(changes).eq('id', id).select('id').single();
      if (updateError || !updated) throw new Error('Opportunity update was denied or did not affect the accessible record');
      const { data: readable, error: readError } = await ctx.supabase.from('opportunities_readable').select('*').eq('id', id).single();
      if (readError || !readable) throw new Error('Opportunity changed, but the updated record could not be read');
      return maskSensitiveFields(readable, ctx.primaryRole);
    },
  },
  {
    name: 'crm_list_my_tasks',
    description: 'List pending tasks and action items assigned to the authenticated user.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['not_started', 'in_progress', 'completed', 'cancelled'], description: 'Optional task status filter' },
        limit: { type: 'number', minimum: 1, maximum: 100, description: 'Max tasks to return (default 50, max 100)' },
      },
    },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'tasks.view');
      const limit = boundedLimit(args.limit, 50, 100);
      let query = ctx.supabase
        .from('activities')
        .select('*')
        .eq('activity_type', 'task')
        .eq('assigned_to_id', ctx.userId)
        .limit(limit);

      if (args.status) {
        query = query.eq('status', args.status);
      }

      const { data, error } = await query.order('due_date', { ascending: true });
      if (error) throw new Error(`Failed to list tasks: ${error.message}`);
      return data || [];
    },
  },
  {
    name: 'crm_create_task',
    description: 'Create a new task or follow-up item.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Task title' },
        dueDate: { type: 'string', description: 'Due date in ISO format or YYYY-MM-DD' },
        priority: { type: 'string', enum: ['low', 'medium', 'high'], description: 'Task priority' },
        leadId: { type: 'string', description: 'Associated lead ID' },
        assignedTo: { type: 'string', description: 'User ID to assign the task to (requires hierarchy access)' },
      },
      required: ['title'],
    },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'tasks.create');

      let assignedTo = ctx.userId;
      if (args.assignedTo && args.assignedTo !== ctx.userId) {
        await assertAccessibleAssignee(ctx, args.assignedTo);
        assignedTo = args.assignedTo;
      }

      if (args.leadId) {
        // Validate lead accessibility under caller scope
        const { data: lead, error: leadError } = await ctx.supabase
          .from('leads')
          .select('id')
          .eq('id', args.leadId)
          .single();

        if (leadError || !lead) {
          throw new Error(`Associated lead ${args.leadId} not found or inaccessible under your organizational scope.`);
        }
      }

      const payload = {
        activity_type: 'task',
        subject: args.title.trim(),
        due_date: args.dueDate || null,
        priority: args.priority || 'medium',
        related_to_type: args.leadId ? 'lead' : null,
        related_to_id: args.leadId || null,
        assigned_to_id: assignedTo,
        created_by_id: ctx.userId,
        status: 'not_started',
      };

      const { data, error } = await ctx.supabase
        .from('activities')
        .insert([payload])
        .select()
        .single();

      if (error) throw new Error(`Task creation failed: ${error.message}`);
      return data;
    },
  },
  {
    name: 'crm_update_task',
    description: 'Update an assigned task within the authenticated user scope.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, status: { type: 'string', enum: ['not_started', 'in_progress', 'completed', 'cancelled'] }, priority: { type: 'string', enum: ['low', 'medium', 'high'] }, dueDate: { type: 'string' } }, required: ['id'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'tasks.update');
      const id = requiredUuid(args.id, 'id');
      const changes: Record<string, unknown> = {};
      if (args.title !== undefined) { if (typeof args.title !== 'string' || !args.title.trim()) throw new Error('title must be non-empty'); changes.subject = args.title.trim(); }
      if (args.status !== undefined) changes.status = args.status;
      if (args.priority !== undefined) changes.priority = args.priority;
      if (args.dueDate !== undefined) changes.due_date = args.dueDate;
      if (!Object.keys(changes).length) throw new Error('At least one editable field is required');
      const { data, error } = await ctx.supabase.from('activities').update(changes).eq('id', id).eq('activity_type', 'task').eq('assigned_to_id', ctx.userId).select('*').single();
      if (error || !data) throw new Error('Task update was denied or the task is inaccessible');
      return data;
    },
  },
  {
    name: 'crm_create_department',
    description: 'Create a CRM department.',
    inputSchema: { type: 'object', properties: { name: { type: 'string', minLength: 1, maxLength: 50 }, description: { type: 'string' } }, required: ['name'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'departments.create');
      const { data, error } = await ctx.supabase.rpc('save_department', { p_id: null, p_name: args.name, p_description: args.description || null });
      if (error) throw new Error(`Department creation failed: ${error.message}`);
      return { id: data };
    },
  },
  {
    name: 'crm_update_department',
    description: 'Update a CRM department.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string', minLength: 1, maxLength: 50 }, description: { type: 'string' } }, required: ['id', 'name'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'departments.update');
      const id = requiredUuid(args.id, 'id');
      const { data, error } = await ctx.supabase.rpc('save_department', { p_id: id, p_name: args.name, p_description: args.description || null });
      if (error) throw new Error(`Department update failed: ${error.message}`);
      return { id: data };
    },
  },
  {
    name: 'crm_delete_department',
    description: 'Move an unused CRM department to recovery.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'departments.delete');
      const id = requiredUuid(args.id, 'id');
      const { error } = await ctx.supabase.rpc('set_department_deleted', { p_id: id, p_deleted: true });
      if (error) throw new Error(`Department deletion failed: ${error.message}`);
      return { deleted: true, id };
    },
  },
  {
    name: 'crm_restore_department',
    description: 'Restore a deleted CRM department.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'departments.restore');
      const id = requiredUuid(args.id, 'id');
      const { error } = await ctx.supabase.rpc('set_department_deleted', { p_id: id, p_deleted: false });
      if (error) throw new Error(`Department restore failed: ${error.message}`);
      return { restored: true, id };
    },
  },

  {
    name: 'crm_update_account',
    description: 'Update an accessible account using supplied editable fields.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, industry: { type: 'string' }, website: { type: 'string' }, contactNumber: { type: 'string' }, annualRevenue: { type: 'number' }, noOfEmployees: { type: 'number' }, billingAddress: { type: 'string' }, shippingAddress: { type: 'string' } }, required: ['id'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'accounts.update');
      const id = requiredUuid(args.id, 'id');
      const changes: Record<string, unknown> = {};
      const fields: Record<string, string> = { name: 'name', industry: 'industry', website: 'website', contactNumber: 'contact_number', annualRevenue: 'annual_revenue', noOfEmployees: 'no_of_employees', billingAddress: 'billing_address', shippingAddress: 'shipping_address' };
      for (const [input, column] of Object.entries(fields)) if (args[input] !== undefined) changes[column] = args[input];
      if (!Object.keys(changes).length) throw new Error('At least one editable field is required');
      const { data, error } = await ctx.supabase.from('accounts').update(changes).eq('id', id).select('id,name,account_owner_id,contact_number,annual_revenue,industry,no_of_employees,fax,account_source,website,billing_address,shipping_address,created_at,updated_at').single();
      if (error || !data) throw new Error('Account update was denied or the account is inaccessible');
      return maskSensitiveFields(data, ctx.primaryRole);
    },
  },
  {
    name: 'crm_create_contact',
    description: 'Create a contact in an accessible account.',
    inputSchema: { type: 'object', properties: { firstName: { type: 'string' }, lastName: { type: 'string' }, accountId: { type: 'string' }, email: { type: 'string' }, title: { type: 'string' }, contactNumber: { type: 'string' } }, required: ['firstName', 'lastName'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'contacts.create');
      if (typeof args.firstName !== 'string' || !args.firstName.trim() || typeof args.lastName !== 'string' || !args.lastName.trim()) throw new Error('firstName and lastName are required');
      const payload = { first_name: args.firstName.trim(), last_name: args.lastName.trim(), account_id: args.accountId ? requiredUuid(args.accountId, 'accountId') : null, email: args.email || null, title: args.title || null, contact_number: args.contactNumber || null, contact_owner_id: ctx.userId };
      const { data, error } = await ctx.supabase.from('contacts').insert(payload).select('id,account_id,first_name,last_name,title,email,contact_number,secondary_contact_number,contact_owner_id,created_at,updated_at,parent_contact_id,is_primary').single();
      if (error || !data) throw new Error(`Contact creation failed: ${error?.message || 'record was not created'}`);
      return maskSensitiveFields(data, ctx.primaryRole);
    },
  },
  {
    name: 'crm_update_contact',
    description: 'Update an accessible contact using supplied editable fields.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, firstName: { type: 'string' }, lastName: { type: 'string' }, accountId: { type: 'string' }, email: { type: 'string' }, title: { type: 'string' }, contactNumber: { type: 'string' } }, required: ['id'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'contacts.update');
      const id = requiredUuid(args.id, 'id');
      const changes: Record<string, unknown> = {};
      const fields: Record<string, string> = { firstName: 'first_name', lastName: 'last_name', accountId: 'account_id', email: 'email', title: 'title', contactNumber: 'contact_number' };
      for (const [input, column] of Object.entries(fields)) if (args[input] !== undefined) changes[column] = input === 'accountId' ? requiredUuid(args[input], 'accountId') : args[input];
      if (!Object.keys(changes).length) throw new Error('At least one editable field is required');
      const { data, error } = await ctx.supabase.from('contacts').update(changes).eq('id', id).select('id,account_id,first_name,last_name,title,email,contact_number,secondary_contact_number,contact_owner_id,created_at,updated_at,parent_contact_id,is_primary').single();
      if (error || !data) throw new Error('Contact update was denied or the contact is inaccessible');
      return maskSensitiveFields(data, ctx.primaryRole);
    },
  },

  // 7. DASHBOARD & REPORTING TOOLS
  {
    name: 'crm_list_campaigns',
    description: 'List campaigns visible under the authenticated user hierarchy.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number', minimum: 1, maximum: 100 } } },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'campaigns.view');
      const { data, error } = await ctx.supabase.from('campaigns_readable').select('*').order('created_at', { ascending: false }).limit(boundedLimit(args.limit, 50, 100));
      if (error) throw new Error(`Campaigns could not be loaded: ${error.message}`);
      return data || [];
    },
  },
  {
    name: 'crm_create_campaign',
    description: 'Create a campaign owned by the authenticated CRM user.',
    inputSchema: { type: 'object', properties: { campaignName: { type: 'string' }, campaignType: { type: 'string' }, status: { type: 'string' }, startDate: { type: 'string' }, endDate: { type: 'string' }, description: { type: 'string' }, expectedRevenue: { type: 'number' }, budgetCost: { type: 'number' } }, required: ['campaignName', 'campaignType'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'campaigns.create');
      if (typeof args.campaignName !== 'string' || !args.campaignName.trim()) throw new Error('campaignName is required');
      const { data, error } = await ctx.supabase.from('campaigns').insert({ campaign_name: args.campaignName.trim(), campaign_type: args.campaignType, status: args.status || 'planned', start_date: args.startDate || null, end_date: args.endDate || null, description: args.description || null, expected_revenue: args.expectedRevenue ?? null, budget_cost: args.budgetCost ?? null, campaign_owner_id: ctx.userId }).select('id,campaign_name,campaign_owner_id,status,start_date,end_date,expected_revenue,budget_cost,actual_cost,expected_response,number_sent,description,parent_campaign_id,created_at,updated_at').single();
      if (error || !data) throw new Error(`Campaign creation failed: ${error?.message || 'record was not created'}`);
      return data;
    },
  },
  {
    name: 'crm_update_campaign',
    description: 'Update an accessible campaign.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, campaignName: { type: 'string' }, status: { type: 'string' }, description: { type: 'string' }, startDate: { type: 'string' }, endDate: { type: 'string' }, expectedRevenue: { type: 'number' }, budgetCost: { type: 'number' } }, required: ['id'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'campaigns.update');
      const id = requiredUuid(args.id, 'id');
      const changes: Record<string, unknown> = {};
      const fields: Record<string, string> = { campaignName: 'campaign_name', status: 'status', description: 'description', startDate: 'start_date', endDate: 'end_date', expectedRevenue: 'expected_revenue', budgetCost: 'budget_cost' };
      for (const [input, column] of Object.entries(fields)) if (args[input] !== undefined) changes[column] = args[input];
      if (!Object.keys(changes).length) throw new Error('At least one editable field is required');
      const { data, error } = await ctx.supabase.from('campaigns').update(changes).eq('id', id).select('id,campaign_name,campaign_owner_id,status,start_date,end_date,expected_revenue,budget_cost,actual_cost,expected_response,number_sent,description,parent_campaign_id,created_at,updated_at').single();
      if (error || !data) throw new Error('Campaign update was denied or the campaign is inaccessible');
      return data;
    },
  },
  {
    name: 'crm_list_calls',
    description: 'List authorized call activity records.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number', minimum: 1, maximum: 100 } } },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'calls.view');
      const { data, error } = await ctx.supabase.from('activities').select('*').eq('activity_type', 'log_call').order('created_at', { ascending: false }).limit(boundedLimit(args.limit, 50, 100));
      if (error) throw new Error(`Calls could not be loaded: ${error.message}`);
      return data || [];
    },
  },
  {
    name: 'crm_create_call',
    description: 'Log a call activity assigned to the authenticated user.',
    inputSchema: { type: 'object', properties: { subject: { type: 'string' }, description: { type: 'string' }, callType: { type: 'string', enum: ['inbound', 'outbound'] }, durationMinutes: { type: 'number' }, relatedToType: { type: 'string' }, relatedToId: { type: 'string' } }, required: ['subject'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'calls.create');
      if (typeof args.subject !== 'string' || !args.subject.trim()) throw new Error('subject is required');
      const { data, error } = await ctx.supabase.from('activities').insert({ activity_type: 'log_call', subject: args.subject.trim(), description: args.description || null, call_type: args.callType || null, call_duration_minutes: args.durationMinutes ?? null, related_to_type: args.relatedToType || null, related_to_id: args.relatedToId ? requiredUuid(args.relatedToId, 'relatedToId') : null, assigned_to_id: ctx.userId, created_by_id: ctx.userId, status: 'completed' }).select('*').single();
      if (error || !data) throw new Error(`Call creation failed: ${error?.message || 'record was not created'}`);
      return data;
    },
  },
  {
    name: 'crm_update_call',
    description: 'Update an accessible call activity.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, subject: { type: 'string' }, description: { type: 'string' }, status: { type: 'string' }, callType: { type: 'string', enum: ['inbound', 'outbound'] }, durationMinutes: { type: 'number' } }, required: ['id'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'calls.update');
      const id = requiredUuid(args.id, 'id');
      const changes: Record<string, unknown> = {};
      const fields: Record<string, string> = { subject: 'subject', description: 'description', status: 'status', callType: 'call_type', durationMinutes: 'call_duration_minutes' };
      for (const [input, column] of Object.entries(fields)) if (args[input] !== undefined) changes[column] = args[input];
      if (!Object.keys(changes).length) throw new Error('At least one editable field is required');
      const { data, error } = await ctx.supabase.from('activities').update(changes).eq('id', id).eq('activity_type', 'log_call').eq('assigned_to_id', ctx.userId).select('*').single();
      if (error || !data) throw new Error('Call update was denied or the call is inaccessible');
      return data;
    },
  },
  {
    name: 'crm_list_meetings',
    description: 'List authorized meeting and event activity records.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number', minimum: 1, maximum: 100 } } },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'meetings.view');
      const { data, error } = await ctx.supabase.from('activities').select('*').in('activity_type', ['meeting', 'event']).order('start_time', { ascending: true }).limit(boundedLimit(args.limit, 50, 100));
      if (error) throw new Error(`Meetings could not be loaded: ${error.message}`);
      return data || [];
    },
  },
  {
    name: 'crm_create_meeting',
    description: 'Create a meeting activity assigned to the authenticated user.',
    inputSchema: { type: 'object', properties: { subject: { type: 'string' }, description: { type: 'string' }, startTime: { type: 'string' }, endTime: { type: 'string' }, location: { type: 'string' }, meetingUrl: { type: 'string' }, relatedToType: { type: 'string' }, relatedToId: { type: 'string' } }, required: ['subject'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'meetings.create');
      if (typeof args.subject !== 'string' || !args.subject.trim()) throw new Error('subject is required');
      const { data, error } = await ctx.supabase.from('activities').insert({ activity_type: 'meeting', subject: args.subject.trim(), description: args.description || null, start_time: args.startTime || null, end_time: args.endTime || null, location: args.location || null, meeting_url: args.meetingUrl || null, related_to_type: args.relatedToType || null, related_to_id: args.relatedToId ? requiredUuid(args.relatedToId, 'relatedToId') : null, assigned_to_id: ctx.userId, created_by_id: ctx.userId, status: 'not_started' }).select('*').single();
      if (error || !data) throw new Error(`Meeting creation failed: ${error?.message || 'record was not created'}`);
      return data;
    },
  },
  {
    name: 'crm_update_meeting',
    description: 'Update an accessible meeting activity.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, subject: { type: 'string' }, description: { type: 'string' }, status: { type: 'string' }, startTime: { type: 'string' }, endTime: { type: 'string' }, location: { type: 'string' }, meetingUrl: { type: 'string' } }, required: ['id'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'meetings.update');
      const id = requiredUuid(args.id, 'id');
      const changes: Record<string, unknown> = {};
      const fields: Record<string, string> = { subject: 'subject', description: 'description', status: 'status', startTime: 'start_time', endTime: 'end_time', location: 'location', meetingUrl: 'meeting_url' };
      for (const [input, column] of Object.entries(fields)) if (args[input] !== undefined) changes[column] = args[input];
      if (!Object.keys(changes).length) throw new Error('At least one editable field is required');
      const { data, error } = await ctx.supabase.from('activities').update(changes).eq('id', id).in('activity_type', ['meeting', 'event']).eq('assigned_to_id', ctx.userId).select('*').single();
      if (error || !data) throw new Error('Meeting update was denied or the meeting is inaccessible');
      return data;
    },
  },
  {
    name: 'crm_list_products',
    description: 'List products visible to the authenticated CRM user.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number', minimum: 1, maximum: 100 } } },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'products.view');
      const { data, error } = await ctx.supabase.from('crm_products').select('*').order('created_at', { ascending: false }).limit(boundedLimit(args.limit, 50, 100));
      if (error) throw new Error(`Products could not be loaded: ${error.message}`);
      return data || [];
    },
  },
  {
    name: 'crm_create_product',
    description: 'Create a product or service in the CRM catalog.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' }, sku: { type: 'string' }, description: { type: 'string' }, category: { type: 'string' }, type: { type: 'string', enum: ['product', 'service', 'subscription'] }, unitOfMeasure: { type: 'string' }, defaultPrice: { type: 'number' }, currency: { type: 'string' }, taxRate: { type: 'number' } }, required: ['name', 'sku'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'products.create');
      if (typeof args.name !== 'string' || !args.name.trim() || typeof args.sku !== 'string' || !args.sku.trim()) throw new Error('name and sku are required');
      const { data, error } = await ctx.supabase.from('crm_products').insert({ name: args.name.trim(), sku: args.sku.trim(), description: args.description || null, category: args.category || 'General', type: args.type || 'product', unit_of_measure: args.unitOfMeasure || 'Unit', default_price: args.defaultPrice ?? 0, currency: args.currency || 'INR', tax_rate: args.taxRate ?? 0, created_by_id: ctx.userId }).select('*').single();
      if (error || !data) throw new Error(`Product creation failed: ${error?.message || 'record was not created'}`);
      return data;
    },
  },
  {
    name: 'crm_update_product',
    description: 'Update a product or service in the CRM catalog.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, sku: { type: 'string' }, description: { type: 'string' }, category: { type: 'string' }, defaultPrice: { type: 'number' }, currency: { type: 'string' }, taxRate: { type: 'number' }, isActive: { type: 'boolean' } }, required: ['id'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'products.update');
      const id = requiredUuid(args.id, 'id');
      const fields: Record<string, string> = { name: 'name', sku: 'sku', description: 'description', category: 'category', defaultPrice: 'default_price', currency: 'currency', taxRate: 'tax_rate', isActive: 'is_active' };
      const changes: Record<string, unknown> = {};
      for (const [input, column] of Object.entries(fields)) if (args[input] !== undefined) changes[column] = args[input];
      if (!Object.keys(changes).length) throw new Error('At least one editable field is required');
      const { data, error } = await ctx.supabase.from('crm_products').update(changes).eq('id', id).select('*').single();
      if (error || !data) throw new Error('Product update was denied or the product is inaccessible');
      return data;
    },
  },
  {
    name: 'crm_export_products',
    description: 'Export visible product catalog rows.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number', minimum: 1, maximum: 500 } } },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'products.export');
      requirePermission(ctx, 'products.view');
      const { data, error } = await ctx.supabase.from('crm_products').select('id,name,sku,description,category,type,unit_of_measure,default_price,currency,tax_category,tax_rate,is_active,created_at,updated_at').limit(boundedLimit(args.limit, 250, 500));
      if (error) throw new Error(`Product export failed: ${error.message}`);
      return data || [];
    },
  },
  {
    name: 'crm_list_quotes',
    description: 'List quotations visible under the authenticated user permissions.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number', minimum: 1, maximum: 100 } } },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'quotes.view');
      const { data, error } = await ctx.supabase.from('crm_quotes').select('*').order('created_at', { ascending: false }).limit(boundedLimit(args.limit, 50, 100));
      if (error) throw new Error(`Quotes could not be loaded: ${error.message}`);
      return data || [];
    },
  },
  {
    name: 'crm_create_quote',
    description: 'Create a draft quotation for an accessible opportunity.',
    inputSchema: { type: 'object', properties: { opportunityId: { type: 'string' }, subject: { type: 'string' }, accountId: { type: 'string' }, contactId: { type: 'string' }, currency: { type: 'string' }, validUntil: { type: 'string' }, customerNotes: { type: 'string' } }, required: ['opportunityId', 'subject'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'quotes.create');
      const opportunityId = requiredUuid(args.opportunityId, 'opportunityId');
      const { data: opportunity, error: opportunityError } = await ctx.supabase.from('opportunities').select('id,account_id').eq('id', opportunityId).single();
      if (opportunityError || !opportunity) throw new Error('Opportunity is inaccessible or unavailable');
      const { data, error } = await ctx.supabase.from('crm_quotes').insert({ opportunity_id: opportunityId, account_id: args.accountId ? requiredUuid(args.accountId, 'accountId') : opportunity.account_id, contact_id: args.contactId ? requiredUuid(args.contactId, 'contactId') : null, owner_id: ctx.userId, subject: args.subject, currency: args.currency || 'INR', valid_until: args.validUntil || undefined, customer_notes: args.customerNotes || null }).select('*').single();
      if (error || !data) throw new Error(`Quote creation failed: ${error?.message || 'record was not created'}`);
      return data;
    },
  },
  {
    name: 'crm_update_quote',
    description: 'Update an accessible draft quotation.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, subject: { type: 'string' }, status: { type: 'string', enum: ['Draft', 'Sent', 'Accepted', 'Rejected', 'Expired'] }, validUntil: { type: 'string' }, customerNotes: { type: 'string' }, internalNotes: { type: 'string' } }, required: ['id'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'quotes.update');
      const id = requiredUuid(args.id, 'id');
      const changes: Record<string, unknown> = {};
      const fields: Record<string, string> = { subject: 'subject', status: 'status', validUntil: 'valid_until', customerNotes: 'customer_notes', internalNotes: 'internal_notes' };
      for (const [input, column] of Object.entries(fields)) if (args[input] !== undefined) changes[column] = args[input];
      if (!Object.keys(changes).length) throw new Error('At least one editable field is required');
      const { data, error } = await ctx.supabase.from('crm_quotes').update(changes).eq('id', id).select('*').single();
      if (error || !data) throw new Error('Quote update was denied or the quote is inaccessible');
      return data;
    },
  },
  {
    name: 'crm_export_quotes',
    description: 'Export visible quotation rows.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number', minimum: 1, maximum: 500 } } },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'quotes.export');
      requirePermission(ctx, 'quotes.view');
      const { data, error } = await ctx.supabase.from('crm_quotes').select('id,quote_number,opportunity_id,account_id,contact_id,owner_id,subject,status,issue_date,valid_until,currency,subtotal,discount_total,tax_total,grand_total,created_at,updated_at').limit(boundedLimit(args.limit, 250, 500));
      if (error) throw new Error(`Quote export failed: ${error.message}`);
      return data || [];
    },
  },
  {
    name: 'crm_list_reports',
    description: 'List shared or personally owned custom report definitions visible to the authenticated user.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number', minimum: 1, maximum: 100 } } },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'reports.view');
      const { data, error } = await ctx.supabase.from('crm_custom_reports').select('id,name,description,primary_module,selected_columns,filters,sort_field,sort_direction,group_by_field,aggregations,chart_type,is_shared,created_by_id,created_at,updated_at').order('updated_at', { ascending: false }).limit(boundedLimit(args.limit, 50, 100));
      if (error) throw new Error(`Reports could not be loaded: ${error.message}`);
      return data || [];
    },
  },
  {
    name: 'crm_execute_report',
    description: 'Execute a saved or ad-hoc report using the server-side column and filter allowlist.',
    inputSchema: {
      type: 'object',
      properties: {
        reportId: { type: 'string', description: 'Optional saved report UUID' },
        config: { type: 'object', description: 'Optional validated report configuration' },
      },
    },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'reports.view');
      const reportId = args.reportId === undefined || args.reportId === null ? null : requiredUuid(args.reportId, 'reportId');
      if (args.config !== undefined && (typeof args.config !== 'object' || Array.isArray(args.config) || args.config === null)) throw new Error('config must be an object');
      const { data, error } = await ctx.supabase.rpc('execute_custom_report', { p_report_id: reportId, p_config: args.config || null });
      if (error) throw new Error(`Report execution failed: ${error.message}`);
      return data;
    },
  },
  {
    name: 'crm_create_report',
    description: 'Create a custom report definition.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' }, description: { type: 'string' }, primaryModule: { type: 'string' }, selectedColumns: { type: 'array' }, filters: { type: 'array' }, sortField: { type: 'string' }, sortDirection: { type: 'string', enum: ['asc', 'desc'] }, groupByField: { type: 'string' }, aggregations: { type: 'array' }, chartType: { type: 'string' }, isShared: { type: 'boolean' } }, required: ['name', 'primaryModule'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'reports.manage');
      const { data, error } = await ctx.supabase.from('crm_custom_reports').insert({ name: args.name, description: args.description || null, primary_module: args.primaryModule, selected_columns: args.selectedColumns || [], filters: args.filters || [], sort_field: args.sortField || 'created_at', sort_direction: args.sortDirection || 'desc', group_by_field: args.groupByField || null, aggregations: args.aggregations || [], chart_type: args.chartType || 'table', is_shared: args.isShared === true, created_by_id: ctx.userId }).select('*').single();
      if (error || !data) throw new Error(`Report creation failed: ${error?.message || 'record was not created'}`);
      return data;
    },
  },
  {
    name: 'crm_update_report',
    description: 'Update an owned or administratively managed custom report definition.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, description: { type: 'string' }, selectedColumns: { type: 'array' }, filters: { type: 'array' }, sortField: { type: 'string' }, sortDirection: { type: 'string', enum: ['asc', 'desc'] }, groupByField: { type: 'string' }, aggregations: { type: 'array' }, chartType: { type: 'string' }, isShared: { type: 'boolean' } }, required: ['id'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'reports.manage');
      const id = requiredUuid(args.id, 'id');
      const fields: Record<string, string> = { name: 'name', description: 'description', selectedColumns: 'selected_columns', filters: 'filters', sortField: 'sort_field', sortDirection: 'sort_direction', groupByField: 'group_by_field', aggregations: 'aggregations', chartType: 'chart_type', isShared: 'is_shared' };
      const changes: Record<string, unknown> = {};
      for (const [input, column] of Object.entries(fields)) if (args[input] !== undefined) changes[column] = args[input];
      if (!Object.keys(changes).length) throw new Error('At least one editable field is required');
      const { data, error } = await ctx.supabase.from('crm_custom_reports').update(changes).eq('id', id).select('*').single();
      if (error || !data) throw new Error('Report update was denied or the report is inaccessible');
      return data;
    },
  },
  {
    name: 'crm_get_sales_performance',
    description: 'Return the authorized sales-performance leaderboard for a bounded date period.',
    inputSchema: {
      type: 'object',
      properties: {
        periodStart: { type: 'string', description: 'Optional YYYY-MM-DD period start' },
        periodEnd: { type: 'string', description: 'Optional YYYY-MM-DD period end' },
        periodType: { type: 'string', enum: ['daily', 'weekly', 'monthly', 'quarterly'], description: 'Aggregation period type' },
      },
    },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'sales_performance.view');
      const date = (value: unknown, name: string) => {
        if (value === undefined) return null;
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
          throw new Error(`${name} must be a valid YYYY-MM-DD date`);
        }
        return value;
      };
      const periodStart = date(args.periodStart, 'periodStart');
      const periodEnd = date(args.periodEnd, 'periodEnd');
      const periodType = args.periodType === undefined ? 'monthly' : args.periodType;
      if (!['daily', 'weekly', 'monthly', 'quarterly'].includes(periodType)) throw new Error('periodType is invalid');
      const { data, error } = await ctx.supabase.rpc('get_sales_performance_leaderboard', {
        p_period_start: periodStart,
        p_period_end: periodEnd,
        p_period_type: periodType,
      });
      if (error) throw new Error(`Sales performance is unavailable: ${error.message}`);
      return data;
    },
  },
  {
    name: 'crm_list_departments',
    description: 'List departments visible to the authenticated CRM user.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number', minimum: 1, maximum: 100 } } },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'departments.view');
      const limit = boundedLimit(args.limit, 100, 100);
      const { data, error } = await ctx.supabase.from('departments').select('id,department_name,description,created_at,updated_at,deleted_at').order('department_name').limit(limit);
      if (error) throw new Error(`Departments could not be loaded: ${error.message}`);
      return data || [];
    },
  },
  {
    name: 'crm_list_currencies',
    description: 'List configured company currencies and exchange rates.',
    inputSchema: { type: 'object', properties: { date: { type: 'string' } } },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'currencies.view');
      const { data, error } = await ctx.supabase.rpc('company_currency_catalog', { p_date: args.date || null });
      if (error) throw new Error(`Currencies could not be loaded: ${error.message}`);
      return data || [];
    },
  },
  {
    name: 'crm_save_currency',
    description: 'Create or update a company currency configuration.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, currency: { type: 'string' }, conversionRate: { type: 'number' }, decimalPlaces: { type: 'number' } }, required: ['currency', 'conversionRate', 'decimalPlaces'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'currencies.update');
      const { data, error } = await ctx.supabase.rpc('save_company_currency', { p_id: args.id ? requiredUuid(args.id, 'id') : null, p_currency: args.currency, p_rate: args.conversionRate, p_decimal_places: args.decimalPlaces });
      if (error) throw new Error(`Currency save failed: ${error.message}`);
      return data;
    },
  },
  {
    name: 'crm_set_multiple_currency',
    description: 'Enable or disable multi-currency mode for the CRM.',
    inputSchema: { type: 'object', properties: { enabled: { type: 'boolean' } }, required: ['enabled'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'settings.update');
      const { error } = await ctx.supabase.rpc('set_multiple_currency_enabled', { p_enabled: args.enabled });
      if (error) throw new Error(`Currency mode update failed: ${error.message}`);
      return { enabled: args.enabled };
    },
  },
  {
    name: 'crm_set_default_currency',
    description: 'Change the company default currency.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'settings.update');
      const { error } = await ctx.supabase.rpc('change_company_default_currency', { p_id: requiredUuid(args.id, 'id') });
      if (error) throw new Error(`Default currency update failed: ${error.message}`);
      return { id: args.id };
    },
  },
  {
    name: 'crm_delete_currency',
    description: 'Remove a company currency configuration.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    handler: async (args, ctx) => {
      requirePermission(ctx, 'currencies.delete');
      const { error } = await ctx.supabase.rpc('delete_company_currency', { p_id: requiredUuid(args.id, 'id') });
      if (error) throw new Error(`Currency deletion failed: ${error.message}`);
      return { deleted: true, id: args.id };
    },
  },
  {
    name: 'crm_get_dashboard_summary',
    description: 'Get high-level CRM metrics scoped to user hierarchy and role via server-side aggregation.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
    handler: async (_args, ctx) => {
      requirePermission(ctx, 'dashboard.view');
      const { data: rpcData, error: rpcError } = await ctx.supabase.rpc('get_dashboard_summary_stats');
      if (rpcError || !rpcData) throw new Error('Dashboard summary is unavailable');
      return {
        roleScope: ctx.primaryRole,
        totalLeadsInScope: Number(rpcData.totalLeadsInScope) || 0,
        activeOpportunities: Number(rpcData.activeOpportunities) || 0,
        totalPipelineValue: Number(rpcData.totalPipelineValue) || 0,
        closedWonRevenue: Number(rpcData.closedWonRevenue) || 0,
        pendingTasks: Number(rpcData.pendingTasks) || 0,
      };
    },
  },

  // 8. HIGH-IMPACT / DESTRUCTIVE TOOLS REQUIRING TWO-STEP CONFIRMATION
  {
    name: 'crm_prepare_delete_record',
    description: 'Phase 1 of destructive delete operation. Generates a one-time 5-minute confirmation token with impact summary.',
    inputSchema: {
      type: 'object',
      properties: {
        entityType: { type: 'string', enum: ['lead', 'opportunity', 'contact', 'account', 'task', 'product', 'quote', 'call', 'meeting', 'report', 'campaign'], description: 'Type of record to delete' },
        recordId: { type: 'string', description: 'UUID of the record to delete' },
      },
      required: ['entityType', 'recordId'],
    },
    handler: async (args, ctx) => {
      const entity = getDeletableEntity(args.entityType);
      const permKey = entity.permission;
      requirePermission(ctx, permKey);

      // Verify the record exists and is accessible before generating confirmation
      let lookup = ctx.supabase.from(entity.table).select('id').eq('id', args.recordId);
      if (args.entityType === 'task') lookup = lookup.eq('activity_type', 'task').eq('assigned_to_id', ctx.userId);
      if (args.entityType === 'call') lookup = lookup.eq('activity_type', 'log_call').eq('assigned_to_id', ctx.userId);
      if (args.entityType === 'meeting') lookup = lookup.in('activity_type', ['meeting', 'event']).eq('assigned_to_id', ctx.userId);
      const { data, error } = await lookup.single();
      if (error || !data) {
        throw new Error(`Record ${args.recordId} not found or inaccessible.`);
      }

      const token = createPendingConfirmation(ctx.userId, 'delete_record', {
        entityType: args.entityType,
        recordId: args.recordId,
      });

      return {
        status: 'CONFIRMATION_REQUIRED',
        warning: args.entityType === 'lead'
          ? `ARCHIVE ACTION: Lead ${args.recordId} will be hidden and can be restored by an authorized user.`
          : `DESTRUCTIVE ACTION: Deleting ${args.entityType} with ID ${args.recordId} cannot be undone.`,
        confirmationToken: token,
        expiresInSeconds: 300,
        instruction: 'To proceed, invoke "crm_execute_delete_record" with this confirmationToken and recordId.',
      };
    },
  },
  {
    name: 'crm_execute_delete_record',
    description: 'Phase 2 of destructive delete operation. Validates the one-time token and executes deletion.',
    inputSchema: {
      type: 'object',
      properties: {
        confirmationToken: { type: 'string', description: 'One-time confirmation token from crm_prepare_delete_record' },
        entityType: { type: 'string', enum: ['lead', 'opportunity', 'contact', 'account', 'task', 'product', 'quote', 'call', 'meeting', 'report', 'campaign'] },
        recordId: { type: 'string', description: 'UUID of record' },
      },
      required: ['confirmationToken', 'entityType', 'recordId'],
    },
    handler: async (args, ctx) => {
      const entity = getDeletableEntity(args.entityType);
      const permKey = entity.permission;
      requirePermission(ctx, permKey);

      // Validates token ownership, expiration, and single-use
      consumeConfirmationToken(ctx.userId, args.confirmationToken, 'delete_record', { entityType: args.entityType, recordId: args.recordId });

      if (args.entityType === 'lead') {
        const { data, error } = await ctx.supabase.rpc('lead_archive_selected', { p_ids: [args.recordId] });
        if (error || data !== 1) throw new Error('Lead archive failed or did not affect exactly one accessible record');
        return { success: true, message: `Archived lead record ${args.recordId}.` };
      }

      let deletion = ctx.supabase.from(entity.table).delete().eq('id', args.recordId);
      if (args.entityType === 'task') deletion = deletion.eq('activity_type', 'task').eq('assigned_to_id', ctx.userId);
      if (args.entityType === 'call') deletion = deletion.eq('activity_type', 'log_call').eq('assigned_to_id', ctx.userId);
      if (args.entityType === 'meeting') deletion = deletion.in('activity_type', ['meeting', 'event']).eq('assigned_to_id', ctx.userId);
      const { data, error } = await deletion.select('id');
      if (error) throw new Error(`Deletion failed: ${error.message}`);
      if (!data?.length) throw new Error('Deletion did not affect an accessible record');

      return {
        success: true,
        message: `Successfully deleted ${args.entityType} record ${args.recordId}.`,
      };
    },
  },

  // 9. SUPER ADMIN PROTECTED TOOLS
  {
    name: 'crm_admin_list_roles',
    description: 'Lists all organizational roles and permission matrices. Restricted strictly to SUPER_ADMIN.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
    handler: async (_args, ctx) => {
      requirePermission(ctx, 'roles.view');

      const { data, error } = await ctx.supabase
        .from('role_permissions')
        .select('*');

      if (error) throw new Error(`Failed to list roles: ${error.message}`);
      return data || [];
    },
  },
];
