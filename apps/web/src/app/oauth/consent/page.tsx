'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';

type ConsentDetails = {
  authorization_id?: string;
  redirect_url?: string;
  client: { name: string };
  redirect_uri: string;
  scope?: string;
};

export default function OAuthConsentPage() {
  const [authorizationId, setAuthorizationId] = useState('');
  const [details, setDetails] = useState<ConsentDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('authorization_id');
    if (!id || id.length > 512) {
      setError('Invalid authorization request.');
      return;
    }
    setAuthorizationId(id);
    let active = true;
    const supabase = createClient();
    void (async () => {
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (!active) return;
      if (userError || !user) {
        window.location.replace(`/login?next=${encodeURIComponent(`/oauth/consent?authorization_id=${encodeURIComponent(id)}`)}`);
        return;
      }
      const { data, error: detailsError } = await supabase.auth.oauth.getAuthorizationDetails(id);
      if (!active) return;
      if (detailsError || !data) {
        setError('This authorization request is unavailable or has expired.');
        return;
      }
      if (!('authorization_id' in data)) {
        window.location.replace(data.redirect_url);
        return;
      }
      setDetails(data);
    })();
    return () => { active = false; };
  }, []);

  const decide = async (approve: boolean) => {
    if (!authorizationId || busy) return;
    setBusy(true);
    setError(null);
    const supabase = createClient();
    const result = approve
      ? await supabase.auth.oauth.approveAuthorization(authorizationId, { skipBrowserRedirect: true })
      : await supabase.auth.oauth.denyAuthorization(authorizationId, { skipBrowserRedirect: true });
    if (result.error || !result.data?.redirect_url) {
      setError('Could not complete the authorization request. Please try again.');
      setBusy(false);
      return;
    }
    window.location.assign(result.data.redirect_url);
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <section className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-lg sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-wider text-[#4361ee]">FINLONEXA CRM</p>
        <h1 className="mt-2 text-xl font-bold text-slate-900">Connect an AI client</h1>
        {error ? <p role="alert" className="mt-5 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
        {!details && !error ? <p className="mt-5 text-sm text-slate-600">Checking your CRM sign-in and request…</p> : null}
        {details ? (
          <>
            <p className="mt-4 text-sm text-slate-700"><strong>{details.client.name}</strong> requests access to your CRM account.</p>
            <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
              <p><span className="font-semibold">Return address:</span> <span className="break-all">{details.redirect_uri}</span></p>
              <p className="mt-2 font-semibold">Requested scopes</p>
              <ul className="mt-1 list-inside list-disc">
                {(details.scope?.trim().split(/\s+/).filter(Boolean) || ['No additional scopes requested']).map(scope => <li key={scope}>{scope}</li>)}
              </ul>
            </div>
            <p className="mt-4 text-xs leading-5 text-slate-600">CRM roles, field permissions, and record access still apply to every tool call. Only approve clients you trust.</p>
            <div className="mt-6 flex justify-end gap-3">
              <button type="button" disabled={busy} onClick={() => void decide(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50">Deny</button>
              <button type="button" disabled={busy} onClick={() => void decide(true)} className="rounded-lg bg-[#4361ee] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Please wait…' : 'Approve connection'}</button>
            </div>
          </>
        ) : null}
      </section>
    </main>
  );
}
