import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { escapeIcalText } from '@/lib/ical';

export async function GET(req: NextRequest) {
  try {
    const supabase = await createClient();
    const { searchParams } = new URL(req.url);
    const userId = searchParams.get('userId');
    const token = searchParams.get('token');

    let feedUserId = userId;
    let queryClient = supabase;
    if (token) {
      const admin = createAdminClient();
      const tokenHash = createHash('sha256').update(token).digest('hex');
      const { data: feedToken, error: tokenError } = await admin
        .from('crm_calendar_feed_tokens')
        .select('id,user_id')
        .eq('token_hash', tokenHash)
        .eq('is_active', true)
        .single();
      if (tokenError || !feedToken) return NextResponse.json({ error: 'Invalid or inactive calendar feed token' }, { status: 401 });
      feedUserId = feedToken.user_id;
      await admin.from('crm_calendar_feed_tokens').update({ last_used_at: new Date().toISOString() }).eq('id', feedToken.id);
      queryClient = admin;
    } else if (!userId) {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return NextResponse.json({ error: 'Authentication required; use a tokenized feed URL' }, { status: 401 });
      feedUserId = user.id;
    }

    // Fetch user activities (meetings, calls, tasks)
    let query = queryClient
      .from('activities')
      .select('id,start_time,end_time,due_date,subject,description,location,meeting_url,status,assigned_to_id,created_by_id')
      .order('start_time', { ascending: true });

    const calendarFrom = new Date();
    calendarFrom.setUTCFullYear(calendarFrom.getUTCFullYear() - 1);
    const calendarTo = new Date();
    calendarTo.setUTCFullYear(calendarTo.getUTCFullYear() + 2);
    query = query.gte('start_time', calendarFrom.toISOString()).lte('start_time', calendarTo.toISOString());

    if (feedUserId) {
      query = query.or(`assigned_to_id.eq.${feedUserId},created_by_id.eq.${feedUserId}`);
    }

    const { data: activities, error } = await query;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Generate iCal format string
    const nowStr = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    const icalEvents = (activities || []).map((act) => {
      const dtStart = act.start_time
        ? new Date(act.start_time).toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z'
        : act.due_date
        ? new Date(act.due_date).toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z'
        : nowStr;

      const dtEnd = act.end_time
        ? new Date(act.end_time).toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z'
        : dtStart;

      const summary = escapeIcalText(act.subject || 'CRM Activity');
      const description = escapeIcalText(act.description || '');
      const location = escapeIcalText(act.location || act.meeting_url || '');

      return [
        'BEGIN:VEVENT',
        `UID:${act.id}@finlonexa-crm.internal`,
        `DTSTAMP:${nowStr}`,
        `DTSTART:${dtStart}`,
        `DTEND:${dtEnd}`,
        `SUMMARY:${summary}`,
        `DESCRIPTION:${description}`,
        `LOCATION:${location}`,
        `STATUS:${act.status === 'completed' ? 'CONFIRMED' : 'TENTATIVE'}`,
        'END:VEVENT',
      ].join('\r\n');
    });

    const icalContent = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//FINLONEXA CRM//Calendar Sync 3.0//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:FINLONEXA CRM Calendar',
      'X-WR-TIMEZONE:UTC',
      ...icalEvents,
      'END:VCALENDAR',
    ].join('\r\n');

    return new Response(icalContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': 'inline; filename="crm-calendar.ics"',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 });
  }
}
