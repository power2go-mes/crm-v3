import type { AuthenticatedUserContext } from './auth';

export function canDiscoverTool(ctx: AuthenticatedUserContext, name: string): boolean {
  const permissions: Record<string, string> = {
    crm_list_leads: 'leads.view', crm_get_lead: 'leads.view', crm_create_lead: 'leads.create',
    crm_update_lead: 'leads.update', crm_assign_lead: 'leads.assign', crm_export_leads: 'leads.export', crm_list_accounts: 'accounts.view', crm_update_account: 'accounts.update', crm_export_accounts: 'accounts.export',
    crm_list_contacts: 'contacts.view', crm_create_contact: 'contacts.create', crm_update_contact: 'contacts.update', crm_export_contacts: 'contacts.export', crm_list_opportunities: 'opportunities.view',
    crm_create_opportunity: 'opportunities.create', crm_list_my_tasks: 'tasks.view',
    crm_update_opportunity: 'opportunities.update', crm_export_opportunities: 'opportunities.export', crm_list_users: 'users.view', crm_update_user: 'users.update', crm_deactivate_user: 'users.deactivate',
    crm_create_role: 'roles.create', crm_update_role: 'roles.update', crm_assign_role: 'roles.assign',
    crm_create_account: 'accounts.create',
    crm_create_task: 'tasks.create', crm_get_dashboard_summary: 'dashboard.view',
    crm_update_task: 'tasks.update',
    crm_create_department: 'departments.create', crm_update_department: 'departments.update',
    crm_delete_department: 'departments.delete', crm_restore_department: 'departments.restore',
    crm_list_currencies: 'currencies.view', crm_save_currency: 'currencies.update',
    crm_set_multiple_currency: 'settings.update', crm_set_default_currency: 'settings.update',
    crm_delete_currency: 'currencies.delete',
    // The CRM permission catalog uses roles.view; roles.manage is not a
    // defined permission and would hide this tool from every authenticated user.
    crm_admin_list_roles: 'roles.view',
    crm_get_sales_performance: 'sales_performance.view',
    crm_list_departments: 'departments.view',
    crm_list_campaigns: 'campaigns.view',
    crm_create_campaign: 'campaigns.create', crm_update_campaign: 'campaigns.update', crm_export_campaigns: 'campaigns.export', crm_add_campaign_member: 'campaigns.update', crm_update_campaign_member: 'campaigns.update', crm_remove_campaign_member: 'campaigns.update',
    crm_list_calls: 'calls.view',
    crm_create_call: 'calls.create', crm_update_call: 'calls.update',
    crm_list_meetings: 'meetings.view',
    crm_create_meeting: 'meetings.create', crm_update_meeting: 'meetings.update',
    crm_list_products: 'products.view',
    crm_create_product: 'products.create', crm_update_product: 'products.update', crm_export_products: 'products.export',
    crm_list_quotes: 'quotes.view',
    crm_export_quotes: 'quotes.export',
    crm_create_report: 'reports.manage', crm_update_report: 'reports.manage',
    crm_create_quote: 'quotes.create', crm_update_quote: 'quotes.update',
    crm_list_reports: 'reports.view',
    crm_execute_report: 'reports.view',
    crm_prepare_lead_import: 'imports.create', crm_run_lead_import: 'imports.create',
    crm_get_import_mapping_schema: 'imports.view',
    crm_get_holiday_schema: 'holidays.view', crm_get_shift_schema: 'business_hours.view',
    crm_get_mcp_version: 'settings.view', crm_health_check: 'settings.view', crm_get_import_job: 'imports.view',
    crm_create_lead_export_job: 'exports.view', crm_get_export_job: 'exports.view',
    crm_list_duplicate_rules: 'data_quality.manage', crm_find_duplicate_accounts: 'data_quality.manage', crm_find_duplicate_contacts: 'data_quality.manage',
    crm_list_calendar_connections: 'calendar.sync', crm_save_calendar_connection: 'calendar.sync', crm_list_calendar_links: 'calendar.sync',
    crm_get_export_download_urls: 'exports.view',
    crm_delete_price_book_entry: 'price_books.manage', crm_delete_email_draft: 'email.manage',
    crm_get_business_hours: 'business_hours.view', crm_list_holidays: 'holidays.view', crm_list_shifts: 'business_hours.view',
    crm_list_recycle_bin: 'recycle_bin.view', crm_restore_recycle_item: 'recycle_bin.restore', crm_purge_recycle_item: 'recycle_bin.delete',
    crm_list_export_history: 'exports.view',
    crm_list_login_history: 'login_history.view_own',
    crm_list_notifications: 'notifications.view', crm_mark_notification_read: 'notifications.update', crm_mark_all_notifications_read: 'notifications.update',
    crm_send_notification: 'notifications.create',
    crm_list_price_books: 'price_books.view', crm_save_price_book: 'price_books.manage', crm_save_price_book_entry: 'price_books.manage',
    crm_create_email_draft: 'email.manage',
    crm_list_workflow_rules: 'automation.view', crm_save_workflow_rule: 'automation.manage', crm_toggle_workflow_rule: 'automation.manage', crm_delete_workflow_rule: 'automation.manage', crm_list_workflow_logs: 'automation.view',
    crm_list_sales_quotas: 'sales_targets.view', crm_save_sales_quota: 'sales_targets.manage', crm_delete_sales_quota: 'sales_targets.manage',
    crm_save_business_hours: 'business_hours.update', crm_save_holiday: 'holidays.update', crm_link_business_holidays: 'business_hours.update',
    crm_save_shift: 'business_hours.update', crm_delete_holiday: 'holidays.delete', crm_delete_shift: 'business_hours.delete',
    crm_update_role_permissions: 'roles.update',
    crm_delete_role: 'roles.update',
  };
  if (name === 'crm_whoami' || name === 'crm_get_my_permissions') return true;
  if (name === 'crm_list_login_history') return ctx.permissions.includes('login_history.view_own') || (ctx.permissions.includes('login_history.view_team') && ctx.permissions.includes('users.view'));
  if (name === 'crm_search_records') return ['leads.view', 'accounts.view', 'contacts.view', 'opportunities.view'].some(p => ctx.permissions.includes(p));
  if (name === 'crm_prepare_delete_record' || name === 'crm_execute_delete_record') return ['leads.delete', 'accounts.delete', 'contacts.delete', 'opportunities.delete', 'tasks.delete', 'products.delete', 'quotes.delete', 'calls.delete', 'meetings.delete', 'reports.manage', 'campaigns.delete'].some(p => ctx.permissions.includes(p));
  return Boolean(permissions[name] && ctx.permissions.includes(permissions[name]));
}
