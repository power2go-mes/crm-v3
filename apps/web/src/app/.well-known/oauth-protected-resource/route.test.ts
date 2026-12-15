import { afterEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from './route';

const previousUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
afterEach(() => { process.env.NEXT_PUBLIC_SUPABASE_URL = previousUrl; });

describe('MCP protected-resource metadata', () => {
  it('points to the exact MCP resource and Supabase authorization server', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    const response = await GET(new NextRequest('https://crm.example.com/.well-known/oauth-protected-resource'));
    expect(await response.json()).toEqual({
      resource: 'https://crm.example.com/api/mcp',
      authorization_servers: ['https://example.supabase.co/auth/v1'],
      scopes_supported: ['openid', 'profile', 'email', 'offline_access'],
      bearer_methods_supported: ['header'],
    });
  });

  it('does not advertise an unconfigured authorization server', async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    const response = await GET(new NextRequest('https://crm.example.com/.well-known/oauth-protected-resource'));
    expect(response.status).toBe(503);
  });
});
