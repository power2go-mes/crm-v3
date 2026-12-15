import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import nodemailer from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport';
import type { LookupFunction } from 'node:net';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { decryptEmailCredential, encryptEmailCredential, getSafeSmtpDestination } from '@/lib/email/security';

const schema = z.object({
  account_id: z.string().uuid(),
  app_password: z.string().min(1).max(1024).optional(),
  test_recipient: z.string().trim().max(254).email().optional(),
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
      { p_user_id: user.id, p_permission_id: 'email.manage' }
    );
    if (permissionError || !permitted) {
      return NextResponse.json({ error: 'Permission denied' }, { status: 403 });
    }

    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid mailbox test request' }, { status: 400 });
    }

    const { account_id, app_password, test_recipient } = parsed.data;
    const { data: account, error: accountError } = await supabase
      .from('crm_email_accounts')
      .select('id,user_id,email_address,display_name,smtp_host,smtp_port')
      .eq('id', account_id)
      .eq('user_id', user.id)
      .eq('is_active', true)
      .maybeSingle();
    if (accountError) throw accountError;
    if (!account) {
      return NextResponse.json({ error: 'Mailbox account not found or inactive' }, { status: 404 });
    }

    const admin = createAdminClient();
    let password = app_password;
    if (!password) {
      const { data: storedSecret, error: secretError } = await admin
        .from('crm_email_account_secrets')
        .select('encrypted_credentials')
        .eq('account_id', account.id)
        .eq('user_id', user.id)
        .maybeSingle();
      if (secretError) throw secretError;
      if (storedSecret) {
        password = decryptEmailCredential(storedSecret.encrypted_credentials, account.id, user.id);
      }
    }
    if (!password) {
      return NextResponse.json({ error: 'Enter a mailbox password to test this connection' }, { status: 400 });
    }

    let destination: Awaited<ReturnType<typeof getSafeSmtpDestination>>;
    try {
      destination = await getSafeSmtpDestination(account.smtp_host, account.smtp_port);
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
      auth: { user: account.email_address, pass: password },
    };
    const transporter = nodemailer.createTransport(transporterOptions);

    await transporter.verify();

    if (app_password) {
      const { error: secretError } = await admin
        .from('crm_email_account_secrets')
        .upsert({
          account_id: account.id,
          user_id: user.id,
          encrypted_credentials: encryptEmailCredential(app_password, account.id, user.id),
          updated_at: new Date().toISOString(),
        });
      if (secretError) throw secretError;
    }

    const { error: statusError } = await supabase
      .from('crm_email_accounts')
      .update({
        auth_status: 'connected',
        status_message: 'SMTP credentials verified.',
        updated_at: new Date().toISOString(),
      })
      .eq('id', account.id)
      .eq('user_id', user.id);
    if (statusError) throw statusError;

    const recipient = test_recipient ?? account.email_address;
    const info = await transporter.sendMail({
      from: `"${account.display_name || 'FINLONEXA CRM'}" <${account.email_address}>`,
      to: recipient,
      subject: 'FINLONEXA CRM - Email Integration Test',
      text: `This test email confirms that ${account.email_address} is configured for outbound email.`,
    });

    return NextResponse.json({
      success: true,
      messageId: info.messageId,
      recipient,
      message: `Test email successfully sent to ${recipient}!`,
    });
  } catch (error) {
    console.error('[POST /api/email/test]', error);
    if (error instanceof Error && error.message.startsWith('EMAIL_CREDENTIALS_ENCRYPTION_KEY')) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    return NextResponse.json({ error: 'SMTP connection or delivery failed' }, { status: 502 });
  }
}
