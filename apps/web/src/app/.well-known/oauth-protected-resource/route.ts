import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) return NextResponse.json({ error: 'OAuth server is not configured' }, { status: 503 });

  return NextResponse.json(
    {
      resource: `${new URL(req.url).origin}/api/mcp`,
      authorization_servers: [`${supabaseUrl}/auth/v1`],
    },
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=300',
      },
    }
  );
}
