import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { authenticateMcpRequest } from '@finlonexa/mcp-server/auth';

const mocks = vi.hoisted(() => ({
  handler: vi.fn().mockResolvedValue({ sensitive: true }),
  audit: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@finlonexa/mcp-server/auth', () => ({
  authenticateMcpRequest: vi.fn().mockResolvedValue({ userId: 'test-user', permissions: [] }),
}));
vi.mock('@finlonexa/mcp-server/guardrails', () => ({
  checkRateLimit: vi.fn(),
  recordAudit: mocks.audit,
}));
vi.mock('@finlonexa/mcp-server/tools', () => ({
  crmTools: [
    { name: 'crm_whoami', description: 'Identity', inputSchema: { type: 'object' }, handler: vi.fn() },
    { name: 'crm_admin_list_roles', description: 'Roles', inputSchema: { type: 'object' }, handler: mocks.handler },
  ],
}));

import { POST } from './route';

function request(method: string, params?: Record<string, unknown>) {
  return new NextRequest('http://localhost:3000/api/mcp', {
    method: 'POST',
    headers: { Authorization: 'Bearer isolated-test-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
}

describe('web MCP permission boundary', () => {
  it('advertises OAuth discovery without exposing tools to an unauthenticated client', async () => {
    vi.mocked(authenticateMcpRequest).mockRejectedValueOnce(new Error('Authentication required'));
    const response = await POST(request('tools/list'));
    const payload = await response.json();
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toContain('resource_metadata="http://localhost:3000/.well-known/oauth-protected-resource"');
    expect(payload.result).toBeUndefined();
  });

  it('omits unauthorized tools from discovery', async () => {
    const response = await POST(request('tools/list'));
    const payload = await response.json();
    expect(payload.result.tools.map((tool: { name: string }) => tool.name)).toEqual(['crm_whoami']);
  });

  it('rejects direct invocation of a hidden tool before its handler runs', async () => {
    mocks.handler.mockClear();
    const response = await POST(request('tools/call', { name: 'crm_admin_list_roles', arguments: {} }));
    const payload = await response.json();
    expect(payload.result.isError).toBe(true);
    expect(mocks.handler).not.toHaveBeenCalled();
  });
});
