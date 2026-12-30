'use client';
import { useCompanyCurrency } from '@/components/providers/currency-provider';

import { useQuery } from '@tanstack/react-query';
import { CircleCheck, Layers3, Sparkles, TrendingUp } from 'lucide-react';
import { z } from 'zod';
import { useAuth } from '@/components/providers/auth-provider';
import { createClient } from '@/lib/supabase/client';
import { leadQueryKey } from '@/lib/leads/query-contract';
import { useLeadStatuses } from '@/hooks/use-leads';
import type { LeadFilterState } from '@/types/leads';

const pointsSchema = z.array(z.object({ label: z.string(), value: z.number() }));

export function LeadViewSummary({ filters, search, viewType, includeConverted = false }: {
  filters: LeadFilterState;
  search: string;
  viewType: string;
  includeConverted?: boolean;
}) {
  const companyCurrency = useCompanyCurrency();
  const { user, profile, hasPermission, permissions, roleIds } = useAuth();
  const statuses = useLeadStatuses();
  const summary = useQuery({
    queryKey: leadQueryKey(user?.id, 'chart', 'view-summary', filters, search, viewType, includeConverted, statuses.data, [...roleIds, ...permissions].sort()),
    enabled: Boolean(user && profile?.is_active && hasPermission('leads.view') && statuses.data),
    queryFn: async () => {
      const client = createClient();
      let recordIds: string[] | undefined;
      if (viewType === 'recently_viewed') {
        const recent = await client.rpc('crm_shared_personalization', { m: 'leads' });
        if (recent.error) throw recent.error;
        recordIds = z.object({ recent: z.array(z.object({ record_id: z.string().uuid() })) })
          .parse(recent.data).recent.map(item => item.record_id);
        if (!recordIds.length) return { total: 0, pipeline: 0, qualified: 0, ready: 0 };
      }
      const scopedFilters = { ...filters, search, ...(recordIds ? { recordIds } : {}) };
      const readyStatusIds = statuses.data?.filter(stage => stage.name.toLowerCase() === 'convert' && (!filters.status.length || filters.status.includes(stage.id))).map(stage => stage.id) ?? [];
      const [counts, revenue, stagesResponse, readyResponse, convertedCounts] = await Promise.all([
        client.rpc('leads_chart_aggregate', { p_group: 'lead_source', p_value: 'count', p_filters: scopedFilters, p_converted: viewType === 'converted' }),
        client.rpc('leads_chart_aggregate', { p_group: 'lead_source', p_value: 'sum__annual_revenue', p_filters: scopedFilters, p_converted: viewType === 'converted' }),
        client.rpc('leads_chart_aggregate', { p_group: 'status', p_value: 'count', p_filters: scopedFilters, p_converted: viewType === 'converted' }),
        readyStatusIds.length ? client.rpc('leads_chart_aggregate', { p_group: 'lead_source', p_value: 'count', p_filters: { ...scopedFilters, status: readyStatusIds }, p_converted: viewType === 'converted' }) : Promise.resolve({ data: [], error: null }),
        includeConverted ? client.rpc('leads_chart_aggregate', { p_group: 'lead_source', p_value: 'count', p_filters: scopedFilters, p_converted: true }) : Promise.resolve({ data: [], error: null }),
      ]);
      if (counts.error || revenue.error || stagesResponse.error || readyResponse.error || convertedCounts.error) throw new Error('Lead summary is unavailable.');
      const allCounts = pointsSchema.parse(counts.data);
      const totals = pointsSchema.parse(revenue.data);
      const stageCounts = pointsSchema.parse(stagesResponse.data);
      const count = (stage: string) => stageCounts.find(item => item.label.toLowerCase() === stage)?.value ?? 0;
      return {
        total: [...allCounts, ...pointsSchema.parse(convertedCounts.data)].reduce((sum, item) => sum + item.value, 0),
        pipeline: totals.reduce((sum, item) => sum + item.value, 0),
        qualified: count('qualified'),
        ready: pointsSchema.parse(readyResponse.data).reduce((sum, item) => sum + item.value, 0),
      };
    },
  });
  const cards = [
    { label: 'Total Leads', value: summary.data?.total.toLocaleString(), icon: Layers3, color: 'text-indigo-600', iconBg: 'bg-indigo-50' },
    { label: 'Lead Revenue', value: summary.data ? new Intl.NumberFormat('en-US', { notation: 'compact', style: 'currency', currency: companyCurrency, maximumFractionDigits: 1 }).format(summary.data.pipeline) : undefined, icon: TrendingUp, color: 'text-white', iconBg: 'bg-white/20', featured: true },
    { label: 'Qualified Deals', value: summary.data?.qualified.toLocaleString(), icon: CircleCheck, color: 'text-indigo-600', iconBg: 'bg-indigo-50' },
    { label: 'Ready to Convert', value: summary.data?.ready.toLocaleString(), icon: Sparkles, color: 'text-cyan-700', iconBg: 'bg-cyan-50' },
  ];
  return <section aria-label="Lead summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-5">
    {cards.map(card => <div key={card.label} className={`flex min-h-28 items-center justify-between gap-2 rounded-2xl p-4 shadow-xs sm:p-5 ${card.featured ? 'bg-[#4361ee] text-white' : 'bg-white text-slate-950'}`}>
      <div className="min-w-0">
        <p className={`text-xs font-medium sm:text-sm ${card.featured ? 'text-indigo-100' : 'text-slate-500'}`}>{card.label}</p>
        <p className="mt-1 text-2xl font-bold tabular-nums" aria-live="polite">
          {statuses.isError || summary.isError ? 'Unavailable' : summary.isPending ? '…' : card.value}
        </p>
      </div>
      <span className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${card.iconBg} ${card.color}`}>
        <card.icon aria-hidden="true" className="size-5" />
      </span>
    </div>)}
  </section>;
}
