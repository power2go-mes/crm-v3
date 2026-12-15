import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import nodemailer from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport';
import type { LookupFunction } from 'node:net';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { decryptEmailCredential, getSafeSmtpDestination } from '@/lib/email/security';

const schema = z.object({
  related_to_type: z.enum(['account', 'contact', 'opportunity', 'lead']),
  related_to_id: z.string().uuid(),
  recipient_email: z.string().trim().email(),
  recipient_name: z.string().optional(),
  cc_emails: z.array(z.string().trim().email()).optional().default([]),
  bcc_emails: z.array(z.string().trim().email()).optional().default([]),
  subject: z.string().trim().min(1),
  body_html: z.string(),
  template_id: z.string().uuid().nullable().optional(),
  is_draft: z.boolean().optional().default(false),
});

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const { data: permitted, error: permissionError } = await supabase.rpc(
      'has_effective_permission',
      { p_user_id: user.id, p_permission_id: 'email.send' }
    );
    if (permissionError || !permitted) {
      return NextResponse.json({ error: 'Permission denied' }, { status: 403 });
    }

    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid email payload' }, { status: 400 });
    }

    const {
      related_to_type,
      related_to_id,
      recipient_email,
      recipient_name,
      cc_emails,
      bcc_emails,
      subject,
      body_html,
      template_id,
      is_draft,
    } = parsed.data;

    const { data: accounts, error: accountError } = await supabase
      .from('crm_email_accounts')
      .select('id,user_id,provider,email_address,display_name,is_active,is_default,auth_status,status_message,smtp_host,smtp_port')
      .eq('user_id', user.id)
      .eq('is_active', true)
      .order('is_default', { ascending: false })
      .limit(1);
    if (accountError) throw accountError;
    const activeAccount = accounts?.[0] ?? null;

    if (is_draft) {
      const { data, error } = await supabase
        .from('crm_emails')
        .insert({
          user_id: user.id,
          related_to_type,
          related_to_id,
          recipient_email,
          recipient_name: recipient_name || null,
          cc_emails,
          bcc_emails,
          subject,
          body_html,
          template_id: template_id || null,
          status: 'draft',
          error_message: null,
          provider: activeAccount?.provider || null,
          sent_at: null,
        })
        .select()
        .single();

      if (error) throw error;
      return NextResponse.json({ success: true, email: data, status: 'draft' });
    }

    if (!activeAccount) {
      return NextResponse.json(
        {
          error: 'No connected mailbox found. Please configure an email account in Settings -> Email.',
          status: 'failed',
        },
        { status: 400 }
      );
    }

    const admin = createAdminClient();
    const { data: storedSecret, error: secretError } = await admin
      .from('crm_email_account_secrets')
      .select('encrypted_credentials')
      .eq('account_id', activeAccount.id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (secretError) throw secretError;
    if (!storedSecret) {
      return NextResponse.json(
        { error: 'Mailbox credentials are not configured. Re-enter and test them in Settings -> Email.' },
        { status: 400 }
      );
    }

    const appPassword = decryptEmailCredential(
      storedSecret.encrypted_credentials,
      activeAccount.id,
      user.id
    );
    let destination: Awaited<ReturnType<typeof getSafeSmtpDestination>>;
    try {
      destination = await getSafeSmtpDestination(activeAccount.smtp_host, activeAccount.smtp_port);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'SMTP destination is not permitted';
      return NextResponse.json({ error: message }, { status: 400 });
    }
    const transporterOptions: SMTPTransport.Options & { lookup: LookupFunction } = {
      host: destination.host,
      port: destination.port,
      secure: destination.port === 465,
      requireTLS: destination.port !== 465,
      lookup: destination.lookup,
      tls: { servername: destination.host },
      auth: { user: activeAccount.email_address, pass: appPassword },
    };
    const transporter = nodemailer.createTransport(transporterOptions);

    let dispatchError: string | null = null;
    let messageId: string | null = null;
    try {
      const sendInfo = await transporter.sendMail({
        from: `"${activeAccount.display_name || 'FINLONEXA CRM'}" <${activeAccount.email_address}>`,
        to: recipient_name ? `"${recipient_name}" <${recipient_email}>` : recipient_email,
        cc: cc_emails.length > 0 ? cc_emails : undefined,
        bcc: bcc_emails.length > 0 ? bcc_emails : undefined,
        subject,
        html: body_html,
      });
      messageId = sendInfo.messageId;
    } catch (error) {
      console.error('[Email Dispatch Error]', error);
      dispatchError = error instanceof Error ? error.message : 'SMTP connection failed';
    }

    const emailStatus = dispatchError ? 'failed' : 'sent';
    const { data: record, error: dbError } = await supabase
      .from('crm_emails')
      .insert({
        user_id: user.id,
        related_to_type,
        related_to_id,
        recipient_email,
        recipient_name: recipient_name || null,
        cc_emails,
        bcc_emails,
        subject,
        body_html,
        template_id: template_id || null,
        status: emailStatus,
        error_message: dispatchError,
        provider: activeAccount.provider,
        sent_at: dispatchError ? null : new Date().toISOString(),
      })
      .select()
      .single();

    if (dbError) throw dbError;

    if (dispatchError) {
      return NextResponse.json(
        { error: dispatchError, status: 'failed', email: record },
        { status: 400 }
      );
    }

    return NextResponse.json({ success: true, status: 'sent', messageId, email: record });
  } catch (error) {
    console.error('[POST /api/email/send]', error);
    if (error instanceof Error && error.message.startsWith('EMAIL_CREDENTIALS_ENCRYPTION_KEY')) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    return NextResponse.json({ error: 'Failed to dispatch email' }, { status: 500 });
  }
}
