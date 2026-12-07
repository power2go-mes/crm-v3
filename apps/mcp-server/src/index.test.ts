import { describe, expect, it } from 'vitest';
import { app, canDiscoverTool } from './index';
import type { AuthenticatedUserContext } from './auth';

function context(permissions: string[]): AuthenticatedUserContext {
  return { permissions } as AuthenticatedUserContext;
}

describe('permission-filtered MCP discovery', () => {
  it('shows identity tools to a roleless context but no business tools', () => {
    const ctx = context([]);
    expect(canDiscoverTool(ctx, 'crm_whoami')).toBe(true);
    expect(canDiscoverTool(ctx, 'crm_list_accounts')).toBe(false);
    expect(canDiscoverTool(ctx, 'crm_get_dashboard_summary')).toBe(false);
    expect(canDiscoverTool(ctx, 'crm_prepare_delete_record')).toBe(false);
  });
  it('shows only matching module tools and hides unknown tools', () => {
    const ctx = context(['accounts.view', 'leads.delete']);
    expect(canDiscoverTool(ctx, 'crm_list_accounts')).toBe(true);
    expect(canDiscoverTool(ctx, 'crm_search_records')).toBe(true);
    expect(canDiscoverTool(ctx, 'crm_prepare_delete_record')).toBe(true);
    expect(canDiscoverTool(ctx, 'crm_list_contacts')).toBe(false);
    expect(canDiscoverTool(ctx, 'crm_admin_list_roles')).toBe(false);
    expect(canDiscoverTool(ctx, 'crm_unknown_tool')).toBe(false);
  });
});

describe('Streamable HTTP boundary', () => {
  it('rejects untrusted browser origins and anonymous initialization', async () => {
    const server = app.listen(0, '127.0.0.1');
    try {
      await new Promise<void>(resolve => server.once('listening', resolve));
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Test server did not bind');
      const url = `http://127.0.0.1:${address.port}/mcp`;
      const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
      const blocked = await fetch(url, { method: 'POST', headers: { Origin: 'https://untrusted.example', 'Content-Type': 'application/json' }, body });
      expect(blocked.status).toBe(403);
      const preflight = await fetch(url, { method: 'OPTIONS', headers: { Origin: 'http://localhost:3000', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,mcp-session-id' } });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get('access-control-allow-origin')).toBe('http://localhost:3000');
      expect(preflight.headers.get('access-control-expose-headers')).toContain('Mcp-Session-Id');
      const anonymous = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
      expect(anonymous.status).toBe(401);
      const malformedBroker = await fetch(`http://127.0.0.1:${address.port}/auth/token`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ access_token: { value: 'not-a-token' } }),
      });
      expect(malformedBroker.status).toBe(400);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});
