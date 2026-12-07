import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';

const mock = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
}));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ auth: { getUser: mock.getUser }, from: mock.from }),
}));

import { authenticateMcpRequest, getMcpJwtSecret, mintMcpSessionToken } from './auth';

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'test-publishable-key');
  vi.stubEnv('MCP_JWT_SECRET', 'unit-test-only-secret');
  mock.getUser.mockResolvedValue({ data: { user: { id: 'user-1', email: 'superadmin@example.com' } }, error: null });
  mock.from.mockImplementation((table: string) => {
    if (table === 'user_profiles') return { select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'user-1', first_name: 'Demo', last_name: 'User', is_active: true }, error: null }) }) }) };
    if (table === 'user_roles') return { select: () => ({ eq: async () => ({ data: [], error: null }) }) };
    throw new Error(`Unexpected table ${table}`);
  });
});
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

describe('MCP authentication', () => {
  it('requires a configured signing secret without a development fallback', () => {
    vi.stubEnv('MCP_JWT_SECRET', '');
    expect(() => getMcpJwtSecret()).toThrow(/MCP_JWT_SECRET is required/);
  });
  it('does not infer a role from an administrator-looking email', async () => {
    await expect(authenticateMcpRequest('Bearer opaque-user-token')).rejects.toThrow(/No CRM role is assigned/);
  });
  it('fails closed when role lookup fails', async () => {
    mock.from.mockImplementation((table: string) => {
      if (table === 'user_profiles') return { select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'user-1', is_active: true }, error: null }) }) }) };
      return { select: () => ({ eq: async () => ({ data: null, error: { code: '42501' } }) }) };
    });
    await expect(authenticateMcpRequest('Bearer opaque-user-token')).rejects.toThrow(/role assignments could not be verified/);
  });
  it('binds broker expiry to the underlying user token', () => {
    const userToken = jwt.sign({ sub: 'user-1' }, 'source-test-secret', { expiresIn: 120 });
    const broker = mintMcpSessionToken('user-1', 'user@example.com', userToken);
    const claims = jwt.verify(broker, getMcpJwtSecret(), { audience: 'finlonexa-crm-mcp' }) as jwt.JwtPayload;
    expect((claims.exp || 0) - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(120);
    expect(claims.supabase_token).toBeUndefined();
    expect(typeof claims.delegated_session).toBe('string');
    expect(JSON.stringify(claims)).not.toContain(userToken);
    expect(broker).not.toContain(userToken);
  });
  it('authenticates a broker token through its encrypted delegated session', async () => {
    const userToken = jwt.sign({ sub: 'user-1' }, 'source-test-secret', { expiresIn: 120 });
    const broker = mintMcpSessionToken('user-1', 'user@example.com', userToken);
    mock.getUser.mockImplementation(async (token: string) => token === userToken
      ? { data: { user: { id: 'user-1', email: 'user@example.com' } }, error: null }
      : { data: { user: null }, error: { message: 'not a CRM token' } });
    mock.from.mockImplementation((table: string) => {
      if (table === 'user_profiles') return { select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'user-1', first_name: 'Demo', last_name: 'User', is_active: true }, error: null }) }) }) };
      if (table === 'user_roles') return { select: () => ({ eq: async () => ({ data: [{ role_id: 'BDO' }], error: null }) }) };
      if (table === 'role_permissions') return { select: () => ({ in: () => ({ eq: async () => ({ data: [{ permission_id: 'leads.view' }], error: null }) }) }) };
      throw new Error(`Unexpected table ${table}`);
    });
    const user = await authenticateMcpRequest(`Bearer ${broker}`);
    expect(user.userId).toBe('user-1');
    expect(user.permissions).toContain('leads.view');
  });
});
