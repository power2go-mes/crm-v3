export type ProductVersion = `${number}.${number}.${number}`;

export interface ProductModuleVersion {
  name: string;
  version: ProductVersion;
  description: string;
  ownership: string;
}

/**
 * Module versions use semver: MAJOR.MINOR.PATCH.
 * Bump only the module changed: patch = fix, minor = backward-compatible
 * feature, major = breaking change. Update the release notes with the same change.
 */
export const PRODUCT_VERSION = '3.2.0' satisfies ProductVersion;

export const PRODUCT_MODULE_VERSIONS: ProductModuleVersion[] = [
  { name: 'CRM Core', version: '3.2.0', description: 'Authentication, navigation, records, permissions, and dashboards.', ownership: 'Core platform' },
  { name: 'Leads & Pipeline', version: '2.1.0', description: 'Leads, accounts, contacts, opportunities, stages, and assignment.', ownership: 'Sales platform' },
  { name: 'Email System', version: '2.0.0', description: 'Mailbox configuration, encrypted SMTP credentials, drafts, and outbound email.', ownership: 'Communications' },
  { name: 'Calendar System', version: '1.1.0', description: 'CRM schedule, calendar connections, and tokenized iCal subscriptions.', ownership: 'Schedule & integrations' },
  { name: 'MCP Server', version: '3.2.0', description: 'Streamable HTTP server, authentication, permissions, and CRM tools.', ownership: 'Integrations' },
  { name: 'Reports & Analytics', version: '1.1.0', description: 'Reports, dashboards, sales performance, exports, and quotas.', ownership: 'Analytics' },
  { name: 'Automation', version: '1.1.0', description: 'Workflow rules, triggers, execution logs, and notifications.', ownership: 'Operations' },
  { name: 'Security & Governance', version: '2.0.0', description: 'RBAC, audit logs, recycle bin, data boundaries, and security controls.', ownership: 'System governance' },
];
