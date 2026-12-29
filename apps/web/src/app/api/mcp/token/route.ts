import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import type { Database } from '@finlonexa/database';
import { getClientEnv } from '@/lib/env';
import { authenticateMcpRequest, getMcpSessionTokenExpiry, mintMcpSessionToken, mintMcpRefreshToken } from '@finlonexa/mcp-server/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Mint or Rotate MCP Personal Access Token for the logged-in CRM user.
 * POST /api/mcp/token
 */
export async function POST(req: NextRequest) {
  const env = getClientEnv();

  // Create SSR Supabase client reading session cookies
  const supabase = createServerClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          return req.cookies.getAll();
        },
        setAll() {},
      },
    }
  );

  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession();

  if (sessionError || !session?.user || !session.access_token) {
    return NextResponse.json(
      { error: 'Unauthorized. Please sign in to your FINLONEXA CRM account.' },
      { status: 401 }
    );
  }

  try {
    const verifiedUser = await authenticateMcpRequest(`Bearer ${session.access_token}`);
    if (verifiedUser.userId !== session.user.id) {
      return NextResponse.json({ error: 'CRM session identity mismatch.' }, { status: 403 });
    }

    const mcpToken = mintMcpSessionToken(
      verifiedUser.userId,
      verifiedUser.email,
      session.access_token
    );
    const mcpRefreshToken = session.refresh_token
      ? mintMcpRefreshToken(verifiedUser.userId, session.refresh_token)
      : undefined;
    const expiresAt = getMcpSessionTokenExpiry(mcpToken).toISOString();

    return NextResponse.json({
      success: true,
      token: mcpToken,
      ...(mcpRefreshToken ? { refreshToken: mcpRefreshToken } : {}),
      tokenType: 'Bearer',
      expiresAt,
      user: {
        id: session.user.id,
        email: session.user.email,
        name: verifiedUser.fullName,
        roles: verifiedUser.roles,
      },
      mcpServerUrl: `${process.env.NEXT_PUBLIC_APP_URL || 'https://finlonexa-crm.vercel.app'}/api/mcp`,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Token minting failed';
    const denied = /invalid|expired|inactive|role|profile|permission|authentication/i.test(message);
    return NextResponse.json({ error: denied ? 'CRM session is not authorized for MCP access.' : 'Token minting failed.' }, { status: denied ? 403 : 500 });
  }
}
