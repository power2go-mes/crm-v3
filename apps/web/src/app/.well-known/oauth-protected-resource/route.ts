import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** RFC 9728 metadata used by OAuth-capable MCP clients to start reauthorization. */
export async function GET(req: NextRequest) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!supabaseUrl) {
    return NextResponse.json({ error: 'OAuth metadata is not configured.' }, { status: 503 });
  }

  return NextResponse.json({
    resource: new URL('/api/mcp', req.url).toString(),
    authorization_servers: [`${supabaseUrl.replace(/\/$/, '')}/auth/v1`],
    // These are the scopes accepted by the Supabase OAuth authorization server.
    // CRM permissions are resolved from the authenticated user's roles/RLS,
    // not requested as OAuth scopes.
    scopes_supported: ['openid', 'profile', 'email', 'offline_access'],
    bearer_methods_supported: ['header'],
  }, {
    headers: { 'Cache-Control': 'no-store' },
  });
}
