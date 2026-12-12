'use client';

import React, { useState } from 'react';
import { PageContainer } from '@/components/shell/page-container';
import { PageHeader } from '@/components/shell/page-header';
import { useAuth } from '@/components/providers/auth-provider';
import {
  Key,
  RotateCw,
  Copy,
  Check,
  ShieldCheck,
  Bot,
  Code2,
  AlertCircle,
  Clock,
} from 'lucide-react';

export default function McpSettingsPage() {
  const { user, profile, isLoading } = useAuth();
  const [token, setToken] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [copiedConfig, setCopiedConfig] = useState(false);
  const [copiedGuide, setCopiedGuide] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [connectionCheck, setConnectionCheck] = useState<string | null>(null);

  // Generate / Rotate Token
  const handleGenerateToken = async () => {
    setIsGenerating(true);
    setError(null);
    try {
      const res = await fetch('/api/mcp/token', {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to generate token');
      }
      setToken(data.token);
      setExpiresAt(data.expiresAt);
      setConnectionCheck(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error generating token');
    } finally {
      setIsGenerating(false);
    }
  };

  const copyToClipboard = async (text: string, type: 'token' | 'config' | 'guide') => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      setError('Clipboard access failed. Allow clipboard access and try again.');
      return;
    }
    if (type === 'token') {
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 2000);
    } else if (type === 'config') {
      setCopiedConfig(true);
      setTimeout(() => setCopiedConfig(false), 2000);
    } else {
      setCopiedGuide(true);
      setTimeout(() => setCopiedGuide(false), 2000);
    }
  };

  const mcpServerUrl = typeof window !== 'undefined'
    ? `${window.location.origin}/api/mcp`
    : 'https://finlonexa-crm.vercel.app/api/mcp';

  const clientJsonConfig = JSON.stringify(
    {
      mcpServers: {
        'finlonexa-crm': {
          url: mcpServerUrl,
          transport: 'streamable-http',
          headers: {
            Authorization: `Bearer ${token || '<YOUR_MCP_TOKEN>'}`,
          },
        },
      },
    },
    null,
    2
  );

  const displayConfig = clientJsonConfig.replace(token || '<YOUR_MCP_TOKEN>', '<YOUR_MCP_TOKEN>');

  const codexGuide = `FINLONEXA CRM MCP setup for Codex (Windows PowerShell)\n\n1. In Codex's terminal, add the server:\n   codex mcp add finlonexa-crm --url ${mcpServerUrl} --bearer-token-env-var FINLONEXA_MCP_TOKEN\n2. Copy your short-lived token separately from the CRM MCP settings page. Set FINLONEXA_MCP_TOKEN in the environment that launches Codex. Do not paste the token into a chat prompt or commit it to a file.\n3. Restart Codex and run: codex mcp list\n4. Ask Codex to call crm_whoami, then crm_get_my_permissions. Read and write tools follow your CRM permissions.\n\nThe token expires at ${expiresAt ? new Date(expiresAt).toLocaleString() : 'the time shown in CRM settings'}. Generate a new token and update the environment when it expires.`;

  const handleTestConnection = async () => {
    if (!token) return;
    setIsTesting(true);
    setError(null);
    setConnectionCheck(null);
    try {
      const localHost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
      const endpoint = localHost ? 'http://127.0.0.1:3005/mcp' : '/api/mcp';
      let sessionId: string | null = null;
      let requestId = 0;
      const request = async (method: string, params?: Record<string, unknown>) => {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'Mcp-Protocol-Version': '2025-03-26', ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}) },
          body: JSON.stringify({ jsonrpc: '2.0', id: ++requestId, method, params }),
          cache: 'no-store',
        });
        sessionId = response.headers.get('Mcp-Session-Id') || sessionId;
        const body = await response.json();
        if (!response.ok || body.error || body.result?.isError) throw new Error(`${method} failed`);
        return body.result;
      };
      const readTool = async (name: string, args: Record<string, unknown> = {}) => {
        const result = await request('tools/call', { name, arguments: args });
        const content = result?.content?.find((item: { type: string }) => item.type === 'text')?.text;
        if (!content) throw new Error(`${name} returned no result`);
        return JSON.parse(content);
      };
      const initialized = await request('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'finlonexa-crm-self-check', version: '1' } });
      if (initialized?.protocolVersion !== '2025-03-26') throw new Error('Protocol mismatch');
      if (localHost && !sessionId) throw new Error('MCP session header missing');
      if (sessionId) {
        const notification = await fetch(endpoint, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'Mcp-Protocol-Version': '2025-03-26', 'Mcp-Session-Id': sessionId },
          body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
          cache: 'no-store',
        });
        if (!notification.ok) throw new Error('MCP session initialization failed');
      }
      const identity = await readTool('crm_whoami');
      const permissions = await readTool('crm_get_my_permissions');
      const tools = await request('tools/list');
      if (!Array.isArray(tools?.tools) || !Array.isArray(permissions?.permissions)) throw new Error('Invalid MCP response');
      let accountResult = 'Account read unavailable for this role';
      if (tools.tools.some((tool: { name: string }) => tool.name === 'crm_list_accounts')) {
        const accounts = await readTool('crm_list_accounts', { limit: 5 });
        if (!Array.isArray(accounts)) throw new Error('Invalid account response');
        accountResult = `${accounts.length} accounts returned (limit 5)`;
      }
      setConnectionCheck(`${localHost ? 'Local MCP' : 'Web MCP'} connected as ${identity.fullName || identity.primaryRole}: ${tools.tools.length} visible tools, ${permissions.permissions.length} permissions. ${accountResult}.`);
    } catch {
      setError('MCP connection check failed. Verify the signed-in session, permissions, and server configuration.');
    } finally {
      setIsTesting(false);
    }
  };

  return (
    <PageContainer>
      <PageHeader
        title="AI & MCP Agent Access"
        subtitle="Connect compatible AI clients to CRM with your own short-lived, permission-scoped access."
      />

      <div className="space-y-6">
        {/* Banner */}
        <div className="flex flex-col justify-between gap-4 rounded-[24px] border border-slate-200 bg-white p-6 shadow-sm md:flex-row md:items-center">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#eef2ff] px-2.5 py-1 text-xs font-semibold uppercase tracking-wider text-[#4361ee]">
              <Bot className="h-3.5 w-3.5" />
              <span>Model Context Protocol 2025-03-26</span>
            </div>
            <h2 className="text-xl font-bold text-slate-900">Personal Agent Key</h2>
            <p className="max-w-xl text-sm leading-6 text-slate-500">
              Connect AI coding assistants and autonomous agents directly to FINLONEXA CRM. The AI will only see and perform what your account ({profile?.email || user?.email}) is authorized to do.
            </p>
          </div>

          <button
            type="button"
            onClick={handleGenerateToken}
            disabled={isGenerating || isLoading}
            className="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-xl bg-[#4361ee] px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#3451df] disabled:opacity-50"
          >
            <RotateCw className={`h-4 w-4 ${isGenerating ? 'animate-spin' : ''}`} />
              <span>{token ? 'Generate New Token' : 'Generate MCP Token'}</span>
          </button>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700 flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-500" />
            <span>{error}</span>
          </div>
        )}

        {connectionCheck && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-800">{connectionCheck}</div>}

        {/* Token Display Card */}
        <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="h-8 w-8 rounded-lg bg-[#eef2ff] text-[#4361ee] border border-indigo-100/60 flex items-center justify-center">
                <Key className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Your MCP Bearer Token</h3>
                <p className="text-xs text-slate-500">
                  {expiresAt ? (
                    <span className="inline-flex items-center gap-1 text-slate-500">
                      <Clock className="h-3 w-3 text-slate-400" />
                      Active until {new Date(expiresAt).toLocaleTimeString()} ({new Date(expiresAt).toLocaleDateString()})
                    </span>
                  ) : (
                    'No active token generated yet. Click Generate to create one.'
                  )}
                </p>
              </div>
            </div>

            {token && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#eef2ff] text-[#4361ee] border border-indigo-100/60">
                <ShieldCheck className="h-3 w-3" />
                Active
              </span>
            )}
          </div>

          {token ? (
            <div className="space-y-3 pt-2">
              <div className="relative">
                <input
                  type="password"
                  readOnly
                  value={token}
                  className="w-full pl-3 pr-24 py-2.5 font-mono text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none select-all"
                />
                <button
                  type="button"
                  onClick={() => copyToClipboard(token, 'token')}
                  className="absolute right-1.5 top-1.5 inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#4361ee] hover:bg-[#3a5bf0] text-white font-semibold text-xs shadow-2xs transition cursor-pointer"
                >
                  {copiedToken ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      <span>Copied!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-slate-500 border-t border-slate-100">
                <div className="flex items-center gap-1.5 text-slate-600">
                  <ShieldCheck className="h-4 w-4 text-[#4361ee]" />
                  <span>Bound to: <strong className="text-slate-800">{user?.email}</strong></span>
                </div>
                <button
                  type="button"
                  onClick={handleGenerateToken}
                  disabled={isGenerating}
                  className="text-xs text-slate-600 hover:text-[#4361ee] font-semibold underline underline-offset-2 transition"
                >
                  Generate another token
                </button>
                <button type="button" onClick={handleTestConnection} disabled={isTesting} className="rounded-lg border border-indigo-200 px-3 py-1.5 font-semibold text-[#4361ee] hover:bg-indigo-50 disabled:opacity-50">
                  {isTesting ? 'Checking connection…' : 'Test MCP Connection'}
                </button>
              </div>
            </div>
          ) : (
            <div className="py-6 border border-dashed border-slate-200 rounded-xl bg-slate-50/50 flex flex-col items-center justify-center gap-2 text-center p-4">
              <div className="h-10 w-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-400">
                <Key className="h-5 w-5" />
              </div>
              <p className="text-xs text-slate-600 font-medium">
                Click <strong className="text-[#4361ee]">Generate MCP Token</strong> above to generate a secure agent credential.
              </p>
            </div>
          )}
        </div>

        {/* AI Client Connection Snippet */}
        <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="h-8 w-8 rounded-lg bg-blue-50 text-blue-700 border border-blue-200/60 flex items-center justify-center">
                <Code2 className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">AI Client Configuration</h3>
                <p className="text-xs text-slate-500">
                  Copy for clients that accept a Streamable HTTP URL and custom Authorization header. This token expires and is visible in the copied configuration.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => token && copyToClipboard(clientJsonConfig, 'config')}
              disabled={!token}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold text-xs shadow-2xs transition cursor-pointer"
            >
              {copiedConfig ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#4361ee]" />
                  <span>Config Copied!</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy JSON with Token</span>
                </>
              )}
            </button>
          </div>

          <div className="relative rounded-xl bg-slate-900 p-4 font-mono text-xs text-slate-200 overflow-x-auto shadow-inner">
            <pre className="overflow-x-auto">{displayConfig}</pre>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 text-xs">
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
              <span className="font-bold text-slate-800 block mb-0.5">Codex app / CLI</span>
              <span className="text-slate-500 block mb-2">Copy the setup steps. Copy the token separately and set it in Codex&apos;s environment.</span>
              <button type="button" onClick={() => copyToClipboard(codexGuide, 'guide')} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-semibold text-[#4361ee] hover:bg-indigo-50">{copiedGuide ? 'Steps copied' : 'Copy Codex steps'}</button>
            </div>
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
              <span className="font-bold text-slate-800 block mb-0.5">Other desktop clients</span>
              <span className="text-slate-500">Use the JSON above only if your client supports HTTP MCP and custom headers. Renew the token when it expires.</span>
            </div>
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
              <span className="font-bold text-slate-800 block mb-0.5">ChatGPT web</span>
              <span className="text-slate-500">Use the public HTTPS MCP URL and choose OAuth in ChatGPT. The bearer token above is for coding assistants and custom clients; it is not required for ChatGPT. If your CRM session expires, ChatGPT can request authorization again after OAuth is enabled.</span>
            </div>
          </div>
        </div>
      </div>
    </PageContainer>
  );
}
