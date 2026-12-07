'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import type { ECharts } from 'echarts';
import Link from 'next/link';
import {
  Building2,
  CalendarDays,
  Contact,
  Handshake,
  GripVertical,
  Layers3,
  Megaphone,
  TrendingUp,
  Sparkles,
  Users,
} from 'lucide-react';
import { DashboardTable, tableWidgets } from './dashboard-table';
import { sourceHomeBlocks, orderedBlocks, dashboardDateQuery, dashboardFilterUrl } from './widget-order';
import { DashboardChart } from './dashboard-chart';
import { useAuth } from '@/components/providers/auth-provider';
import { createClient } from '@/lib/supabase/client';
import { PermissionGate } from '@/components/auth/permission-gate';
import { PageContainer } from '@/components/shell/page-container';

const contract = z.object({
  kpis: z.array(z.object({ title: z.string(), value: z.number() })),
  charts: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      kind: z.string(),
      status: z.string(),
      data: z.array(z.object({ label: z.string(), value: z.number() })),
    })
  ),
});

const kpiPresentation = {
  'Total Accounts': {
    href: '/accounts',
    icon: Building2,
    sub: 'Total Accounts',
    iconBg: 'bg-[#eef2ff] text-[#4361ee]',
    isHero: false,
  },
  'Total Campaigns': {
    href: '/campaigns',
    icon: Layers3,
    sub: 'Total Campaigns',
    iconBg: 'bg-amber-50 text-amber-600',
    isHero: false,
  },
  'Total Contacts': {
    href: '/contacts',
    icon: Contact,
    sub: 'Total Contacts',
    iconBg: 'bg-white/20 text-white',
    isHero: true,
  },
  'Total Leads': {
    href: '/leads',
    icon: Layers3,
    sub: 'Total Leads',
    iconBg: 'bg-[#fff1f2] text-[#ff6b6b]',
    isHero: false,
  },
  'Total Opportunities': {
    href: '/opportunities',
    icon: Handshake,
    sub: 'Total Opportunities',
    iconBg: 'bg-[#e6fbf4] text-[#06d6a0]',
    isHero: false,
  },
} as const;

export function DashboardHome() {
  const { user, profile, permissions, roleIds, hasPermission, isLoading } = useAuth();
  const cache = useQueryClient();
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { range, from, to } = dashboardDateQuery(searchParams.toString());

  function filter(name: string, value: string) {
    router.push(pathname + '?' + dashboardFilterUrl(searchParams.toString(), name, value), { scroll: false });
  }

  const setRange = (value: string) => filter('date_range', value);
  const setFrom = (value: string) => filter('date_from', value);
  const setTo = (value: string) => filter('date_to', value);

  const [draft, setDraft] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const instances = useRef(new Map<string, ECharts>());
  const dragged = useRef('');
  const register = useCallback((id: string, chart: ECharts | null) => {
    if (chart) instances.current.set(id, chart);
    else instances.current.delete(id);
  }, []);

  const signature = [...roleIds, ...permissions].sort().join('|');
  const key = ['crm', user?.id, signature, 'dashboard'];
  const enabled = !isLoading && !!user && !!profile?.is_active && hasPermission('dashboard.view');

  const data = useQuery({
    queryKey: [...key, 'metrics', range, from, to],
    enabled: enabled && (range !== 'custom' || (!!from && !!to && from <= to)),
    queryFn: async () => {
      let start: string | null = null;
      let end: string | null = null;
      if (range === 'custom') {
        start = from;
        end = to;
      } else if (range !== 'all') {
        const date = new Date();
        date.setDate(date.getDate() - Number(range));
        start = date.toISOString().slice(0, 10);
      }
      const r = await createClient().rpc('dashboard_home_metrics', { date_from: start, date_to: end });
      if (r.error) throw Error('Dashboard unavailable');
      return contract.parse(r.data);
    },
  });

  const layout = useQuery({
    queryKey: [...key, 'layout'],
    enabled,
    queryFn: async () => {
      const r = await createClient().rpc('dashboard_home_layout', {});
      if (r.error) throw Error('Layout unavailable');
      return z.array(z.string()).parse(r.data);
    },
  });

  const tableLines = useRef(new Map<string, string[]>());
  const [readyTables, setReadyTables] = useState<ReadonlySet<string>>(() => new Set());
  const registerTable = useCallback((id: string, lines: string[] | null) => {
    if (lines) tableLines.current.set(id, lines);
    else tableLines.current.delete(id);
    setReadyTables((previous) => {
      if (previous.has(id) === Boolean(lines)) return previous;
      const next = new Set(previous);
      if (lines) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const startDate =
    range === 'custom' ? from : range === 'all' ? null : new Date(Date.now() - Number(range) * 86400000).toISOString().slice(0, 10);
  const endDate = range === 'custom' ? to : null;
  const validDates = range !== 'custom' || (!!from && !!to && from <= to);

  const metricCharts = useMemo(
    () => data.data?.charts.map((chart) => chart.id === 'leads.lead_source' ? { ...chart, kind: 'horizontal_bar' } : chart) ?? [],
    [data.data?.charts]
  );

  const available = validDates
    ? sourceHomeBlocks(
        metricCharts,
        tableWidgets.filter((t) => hasPermission(t.module + '.view')).map((t) => ({ ...t, kind: 'table', status: 'ready', data: [] }))
      )
    : [];
  const order = draft ?? layout.data ?? [];
  const charts = orderedBlocks(available, order);
  const tablesReady = charts.every((block) => block.kind !== 'table' || readyTables.has(block.id));
  const kpis = orderedBlocks(data.data?.kpis.map((k) => ({ ...k, id: 'kpi:' + k.title })) ?? [], order);

  async function save(reset = false) {
    setBusy(true);
    setError('');
    try {
      const r = await createClient().rpc(
        'dashboard_home_layout',
        reset ? { reset_layout: true } : { order_ids: draft ?? [...kpis.map((k) => k.id), ...charts.map((c) => c.id)] }
      );
      if (r.error) throw Error();
      await cache.invalidateQueries({ queryKey: [...key, 'layout'] });
      setDraft(null);
    } catch {
      setError('Layout could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  async function pdf() {
    setBusy(true);
    setError('');
    try {
      const { dashboardPdf } = await import('./dashboard-pdf');
      const title = range === 'custom' ? from + ' to ' + to : range === 'all' ? 'All Time' : 'Last ' + range + ' Days';
      dashboardPdf(title, data.data?.kpis ?? [], charts, instances.current, tableLines.current).save('dashboard.pdf');
    } catch {
      setError('Dashboard PDF could not be generated.');
    } finally {
      setBusy(false);
    }
  }

  function move(id: string, target: string) {
    const ids = (draft ?? [...kpis.map((k) => k.id), ...charts.map((c) => c.id)]).filter((x) => x !== id);
    ids.splice(ids.indexOf(target), 0, id);
    setDraft(ids);
  }

  function moveBy(id: string, offset: number) {
    const ids = [...(draft ?? charts.map((block) => block.id))];
    const index = ids.indexOf(id);
    if (index < 0 || index + offset < 0 || index + offset >= ids.length) return;
    ids.splice(index, 1);
    ids.splice(index + offset, 0, id);
    setDraft(ids);
  }

  const greeting = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || 'there';

  return (
    <PageContainer maxWidth="full" className="bg-[#f4f6fa] min-h-screen px-4 sm:px-8 py-6">
      <PermissionGate action="dashboard.view" showAccessDenied>
        {/* Header Ribbon */}
        <div className="flex flex-wrap justify-between items-center gap-4 mb-6">
          <div>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">Sales Analytics</h1>
            <p className="text-xs text-slate-500 font-medium mt-0.5">Welcome back, {greeting} • Operational overview</p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Range Selector */}
            <div className="flex items-center bg-white rounded-xl border border-slate-200/70 px-3 py-1.5 shadow-2xs">
              <CalendarDays className="h-4 w-4 text-[#4361ee] mr-2" />
              <select
                aria-label="Date range"
                value={range}
                onChange={(e) => setRange(e.target.value)}
                className="bg-transparent text-xs font-semibold text-slate-700 outline-none cursor-pointer"
              >
                <option value="all">All Time</option>
                {[7, 30, 60, 90].map((n) => (
                  <option key={n} value={n}>
                    Last {n} Days
                  </option>
                ))}
                <option value="custom">Custom Range</option>
              </select>
            </div>

            {range === 'custom' && (
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  className="rounded-lg border border-slate-200 px-2 py-1 text-xs bg-white"
                />
                <span className="text-xs text-slate-400">to</span>
                <input
                  type="date"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  className="rounded-lg border border-slate-200 px-2 py-1 text-xs bg-white"
                />
              </div>
            )}

            {/* Actions */}
            <button
              disabled={busy || data.isFetching || !data.data || !tablesReady}
              onClick={() => void pdf()}
              className="px-3.5 py-1.5 bg-white border border-slate-200/70 hover:bg-slate-50 text-slate-700 font-semibold text-xs rounded-xl shadow-2xs transition"
            >
              {busy ? 'Preparing PDF…' : !tablesReady ? 'Loading tables…' : 'Export'}
            </button>
            <button
              disabled={data.isFetching}
              onClick={() => void cache.invalidateQueries({ queryKey: key })}
              className="px-3.5 py-1.5 bg-[#eef2ff] hover:bg-indigo-100 text-[#4361ee] font-bold text-xs rounded-xl transition"
            >
              Refresh
            </button>
            {draft === null ? (
              <button type="button" disabled={!layout.isSuccess || !data.data} onClick={() => setDraft(charts.map((block) => block.id))} className="rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Reorder</button>
            ) : (
              <>
                <button type="button" disabled={busy} onClick={() => void save()} className="rounded-xl bg-[#4361ee] px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50">Save layout</button>
                <button type="button" disabled={busy} onClick={() => setDraft(null)} className="rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-50">Cancel</button>
                <button type="button" disabled={busy} onClick={() => void save(true)} className="rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-50">Reset</button>
              </>
            )}
            <Link href="/dashboards" className="rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">View all Dashboards</Link>
          </div>
        </div>

        {error && <p role="alert" className="text-xs font-semibold text-rose-600 mb-3">{error}</p>}
        {data.isFetching && <p role="status" className="text-xs text-slate-400 mb-3">Syncing data...</p>}
        {data.isError && <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">Dashboard metrics are unavailable. <button type="button" className="underline" onClick={() => void data.refetch()}>Retry</button></p>}
        {layout.isError && <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">Dashboard layout is unavailable. <button type="button" className="underline" onClick={() => void layout.refetch()}>Retry</button></p>}
        {!validDates && <p role="alert" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Choose a valid custom date range.</p>}
        {data.isPending && validDates && !data.isError && <p role="status" className="mb-4 text-sm text-slate-500">Loading dashboard metrics…</p>}

        {/* Authorized CRM metrics */}
        <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {kpis.map((k) => {
            const config = kpiPresentation[k.title as keyof typeof kpiPresentation] || {
              href: '/',
              icon: Layers3,
              sub: k.title,
              iconBg: 'bg-[#eef2ff] text-[#4361ee]',
              isHero: false,
            };
            const Icon = config.icon;
            const isHero = config.isHero;

            return (
              <div
                key={k.title}
                className={`relative rounded-3xl p-5 flex flex-col justify-between transition-all duration-200 ${
                  isHero
                    ? 'bg-[#4361ee] text-white shadow-sm'
                    : 'bg-white border border-slate-100 shadow-2xs hover:shadow-md text-slate-800'
                }`}
              >
                {/* Card icon */}
                <div className="flex items-center justify-between mb-3">
                  <div className={`flex h-11 w-11 items-center justify-center rounded-2xl ${config.iconBg}`}>
                    <Icon className="h-5 w-5" />
                  </div>

                </div>

                {/* Card Bottom: Metric & Label */}
                <Link href={config.href} className="block mt-2">
                  <p className={`text-xs font-semibold mb-1 ${isHero ? 'text-indigo-100' : 'text-slate-400'}`}>
                    {config.sub}
                  </p>
                  <p className={`text-2xl sm:text-3xl font-extrabold tracking-tight ${isHero ? 'text-white' : 'text-slate-900'}`}>
                    {k.value.toLocaleString()}
                  </p>
                </Link>
              </div>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
          {charts.map((c) => (
              <section
                key={c.id}
                onDragOver={draft === null ? undefined : (event) => event.preventDefault()}
                onDrop={draft === null ? undefined : (event) => {
                  event.preventDefault();
                  const id = event.dataTransfer.getData('text/plain');
                  if (id && id === dragged.current && id !== c.id && charts.some((block) => block.id === id)) move(id, c.id);
                  dragged.current = '';
                }}
                className="min-h-[400px] min-w-0 rounded-3xl border border-slate-100 bg-white p-5 shadow-2xs flex flex-col overflow-hidden"
              >
                <div className="mb-4 flex items-start justify-between gap-2">
                  <h2 className="text-base font-bold text-slate-900">{c.title}</h2>
                  {draft !== null && <div className="flex shrink-0 items-center gap-1">
                    <button type="button" aria-label={`Move ${c.title} earlier`} disabled={busy || charts[0]?.id === c.id} onClick={() => moveBy(c.id, -1)} className="rounded border border-slate-200 px-2 py-1 text-xs disabled:opacity-40">←</button>
                    <button type="button" aria-label={`Move ${c.title} later`} disabled={busy || charts.at(-1)?.id === c.id} onClick={() => moveBy(c.id, 1)} className="rounded border border-slate-200 px-2 py-1 text-xs disabled:opacity-40">→</button>
                    <span draggable title={`Drag ${c.title} to reorder`} onDragStart={(event) => { dragged.current = c.id; event.dataTransfer.setData('text/plain', c.id); event.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => { dragged.current = ''; }} className="cursor-grab rounded border border-slate-200 p-1 text-slate-500 active:cursor-grabbing"><GripVertical className="size-4" /></span>
                  </div>}
                </div>

                {c.kind === 'table' ? (
                  <DashboardTable
                    key={c.id + range + from + to}
                    id={c.id}
                    title={c.title}
                    module={tableWidgets.find((t) => t.id === c.id)!.module}
                    dateFrom={startDate}
                    dateTo={endDate}
                    register={registerTable}
                  />
                ) : (
                  <DashboardChart chart={c} register={register} />
                )}
              </section>
          ))}
        </div>
      </PermissionGate>
    </PageContainer>
  );
}
