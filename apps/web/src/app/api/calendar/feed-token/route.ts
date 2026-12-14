import { createHash, randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  const token = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const { error } = await supabase.from('crm_calendar_feed_tokens').insert({ user_id: user.id, token_hash: tokenHash });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const origin = new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://finlo-crm.vercel.app').origin;
  return NextResponse.json({ feedUrl: `${origin}/api/calendar/ical?token=${encodeURIComponent(token)}` });
}
