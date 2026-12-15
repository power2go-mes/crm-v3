import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { encryptEmailCredential } from '@/lib/email/security';

const accountFields =
  'id,user_id,provider,email_address,display_name,is_active,is_default,auth_status,status_message,smtp_host,smtp_port,created_at,updated_at';

const schema = z.object({
  id: z.string().uuid().optional(),
  provider: z.enum(['google', 'microsoft', 'smtp']),
  email_address: z.string().trim().max(254).email(),
  display_name: z.string().trim().max(120).nullable().optional(),
  smtp_host: z.string().trim().toLowerCase().max(253)
    .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/),
  smtp_port: z.coerce.number().int().refine((port) => [25, 465, 587].includes(port)),
  app_password: z.string().min(1).max(1024).optional(),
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
      return NextResponse.json({ error: 'Invalid mailbox settings' }, { status: 400 });
    }
    const input = parsed.data;
    if (!input.id && !input.app_password) {
      return NextResponse.json({ error: 'A mailbox password is required for a new account' }, { status: 400 });
    }

    const admin = createAdminClient();
    const credentialsExist = input.id
      ? await admin
          .from('crm_email_account_secrets')
          .select('account_id')
          .eq('account_id', input.id)
          .eq('user_id', user.id)
          .maybeSingle()
      : { data: null, error: null };
    if (credentialsExist.error) throw credentialsExist.error;

    const hasCredentials = Boolean(credentialsExist.data);
    const accountValues = {
      provider: input.provider,
      email_address: input.email_address,
      display_name: input.display_name || null,
      smtp_host: input.smtp_host,
      smtp_port: input.smtp_port,
      auth_status: hasCredentials ? 'connected' : 'unconfigured',
      status_message: hasCredentials
        ? 'Mailbox credentials are configured. Test the connection before sending.'
        : 'Enter mailbox credentials to enable sending.',
      updated_at: new Date().toISOString(),
    };

    const accountQuery = input.id
      ? supabase
          .from('crm_email_accounts')
          .update(accountValues)
          .eq('id', input.id)
          .eq('user_id', user.id)
          .select(accountFields)
          .maybeSingle()
      : supabase
          .from('crm_email_accounts')
          .insert({ ...accountValues, user_id: user.id })
          .select(accountFields)
          .single();
    const { data: savedAccount, error: accountError } = await accountQuery;
    let account = savedAccount;
    if (accountError) throw accountError;
    if (!account) {
      return NextResponse.json({ error: 'Mailbox account not found' }, { status: 404 });
    }

    if (input.app_password) {
      const encrypted = encryptEmailCredential(input.app_password, account.id, user.id);
      const { error: secretError } = await admin
        .from('crm_email_account_secrets')
        .upsert({
          account_id: account.id,
          user_id: user.id,
          encrypted_credentials: encrypted,
          updated_at: new Date().toISOString(),
        });
      if (secretError) throw secretError;
      const { data: updatedAccount, error: statusError } = await supabase
        .from('crm_email_accounts')
        .update({
          auth_status: 'connected',
          status_message: 'Credentials saved securely. Test the connection before sending.',
          updated_at: new Date().toISOString(),
        })
        .eq('id', account.id)
        .eq('user_id', user.id)
        .select(accountFields)
        .single();
      if (statusError) throw statusError;
      account = updatedAccount;
    }

    return NextResponse.json({ account });
  } catch (error) {
    console.error('[POST /api/email/accounts]', error);
    if (error instanceof Error && error.message.startsWith('EMAIL_CREDENTIALS_ENCRYPTION_KEY')) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    return NextResponse.json({ error: 'Failed to save mailbox settings' }, { status: 500 });
  }
}
