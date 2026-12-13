'use client';

import React, { useState } from 'react';
import { ACCOUNT_TYPES, type AccountWithRelations } from '@/types/accounts';
import Link from 'next/link';
import {
  Building2,
  DollarSign,
  Globe,
  Phone,
  ArrowRight,
  Layers,
  Inbox,
  Briefcase,
  ShieldCheck,
  UserCheck,
  Users,
} from 'lucide-react';

interface AccountKanbanBoardProps {
  accounts: AccountWithRelations[];
  isLoading?: boolean;
  showSummary?: boolean;
  onAccountClick?: (account: AccountWithRelations) => void;
}

// Group by the saved classification, never infer a type from revenue.
const ACCOUNT_TIERS = [
  ...ACCOUNT_TYPES.map((type) => ({ id: type.value, name: type.label, color: '#4361ee' })),
  { id: 'unclassified', name: 'Unclassified', color: '#94a3b8' },
];

function categorizeAccount(acc: AccountWithRelations): string {
  return ACCOUNT_TYPES.some((type) => type.value === acc.account_type) ? acc.account_type! : 'unclassified';
}

function formatRevenue(val: number | string | null | undefined): string | null {
  if (val == null || val === '') return null;
  const num = Number(val);
  if (Number.isNaN(num) || num <= 0) return null;
  if (num >= 1_000_000) return `$${(num / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (num >= 1_000) return `$${(num / 1_000).toFixed(0)}k`;
  return `$${num.toLocaleString()}`;
}

function getAvatarProps(name: string) {
  const clean = name.trim().toUpperCase();
  const initials = clean ? clean.split(' ').map((n) => n[0]).slice(0, 2).join('') : 'U';
  const hues = [
    'bg-[#eef2ff] text-[#4361ee] border-indigo-100',
    'bg-blue-100 text-blue-800 border-blue-200',
    'bg-indigo-100 text-indigo-800 border-indigo-200',
    'bg-purple-100 text-purple-800 border-purple-200',
  ];
  let sum = 0;
  for (let i = 0; i < clean.length; i++) sum += clean.charCodeAt(i);
  return { initials, colorClass: hues[sum % hues.length] };
}

export function AccountKanbanBoard({
  accounts,
  isLoading = false,
  showSummary = true,
  onAccountClick,
}: AccountKanbanBoardProps) {
  const [activeCardId, setActiveCardId] = useState<string | null>(null);

  // Group accounts by Tier
  const grouped = ACCOUNT_TIERS.reduce<Record<string, AccountWithRelations[]>>((acc, tier) => {
    acc[tier.id] = accounts.filter((a) => categorizeAccount(a) === tier.id);
    return acc;
  }, {});

  const totalRevenue = accounts.reduce((sum, a) => sum + (Number(a.annual_revenue) || 0), 0);

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3.5 min-h-[640px]">
        {ACCOUNT_TIERS.map((s) => (
          <div key={s.id} className="flex flex-col bg-slate-50/70 border border-slate-200/80 rounded-2xl p-3.5 animate-pulse">
            <div className="h-4 bg-slate-200 rounded w-20 mb-3.5" />
            <div className="space-y-3 flex-1">
              <div className="h-28 bg-white rounded-xl border border-slate-200/60" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <section aria-label="Accounts Kanban" className="min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-3 sm:p-4">
      {/* Board Summary Metric Strip with CRMHUB Pill & Hero Cards */}
      {showSummary && <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-2">
        <div className="bg-white rounded-3xl p-5 border border-slate-100 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400">Total Accounts</p>
            <p className="text-2xl font-black text-slate-900 mt-1">{accounts.length}</p>
          </div>
          <div className="h-10 w-10 rounded-2xl bg-[#eef2ff] text-[#4361ee] flex items-center justify-center font-bold">
            <Building2 className="h-5 w-5" />
          </div>
        </div>

        <div className="flex items-center justify-between rounded-3xl bg-[#4361ee] p-5 text-white shadow-sm">
          <div>
            <p className="text-xs font-semibold text-indigo-100">Annual Revenue</p>
            <p className="text-2xl font-black text-white mt-1">
              ${(totalRevenue / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })}k
            </p>
          </div>
          <div className="h-10 w-10 rounded-2xl bg-white/20 backdrop-blur-xs flex items-center justify-center">
            <DollarSign className="h-5 w-5 text-white" />
          </div>
        </div>

        <div className="bg-white rounded-3xl p-5 border border-slate-100 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400">Direct Customers</p>
            <p className="text-2xl font-black text-slate-900 mt-1">
              {grouped.customer_direct?.length || 0}
            </p>
          </div>
          <div className="h-10 w-10 rounded-2xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold">
            <ShieldCheck className="h-5 w-5" />
          </div>
        </div>

        <div className="bg-white rounded-3xl p-5 border border-slate-100 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400">Channel Customers</p>
            <p className="text-2xl font-black text-slate-900 mt-1">
              {grouped.customer_channel?.length || 0}
            </p>
          </div>
          <div className="h-10 w-10 rounded-2xl bg-sky-50 text-sky-600 flex items-center justify-center font-bold">
            <Briefcase className="h-5 w-5" />
          </div>
        </div>
      </div>}

      {/* Mobile Horizontal Snap Carousel / Desktop Multi-Column Grid */}
      <div className="flex min-w-0 snap-x snap-proximity gap-3 overflow-x-auto pb-3">
        {ACCOUNT_TIERS.map((tier) => {
          const tierAccounts = grouped[tier.id] || [];
          const tierRevenue = tierAccounts.reduce((sum, a) => sum + (Number(a.annual_revenue) || 0), 0);

          return (
            <div
              key={tier.id}
              className="flex min-h-96 min-w-[min(80vw,18rem)] flex-1 shrink-0 basis-72 snap-start flex-col overflow-hidden rounded-xl border border-stone-200/80 bg-slate-50/80"
            >
              {/* Header */}
              <header className="flex min-h-14 items-center gap-2 rounded-t-xl border-b border-slate-200 bg-white px-3.5 py-3.5">
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: tier.color }} />
                <h3 className="min-w-0 flex-1 text-sm font-semibold leading-tight text-stone-900" title={tier.name}>{tier.name}</h3>
                {tierRevenue > 0 && <span className="shrink-0 text-[11px] font-semibold text-teal-800">${(tierRevenue / 1000).toFixed(0)}k</span>}
                <span className="rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-xs tabular-nums text-stone-700">{tierAccounts.length}</span>
              </header>

              {/* Body */}
              <div className="max-h-[calc(100vh-16rem)] min-h-48 flex-1 space-y-2 overflow-y-auto p-2.5">
                {tierAccounts.length === 0 ? (
                  <div className="h-36 border border-dashed border-slate-200/90 rounded-xl bg-white/40 flex flex-col items-center justify-center gap-2 p-4 text-center">
                    <div className="h-8 w-8 rounded-full bg-slate-100/80 flex items-center justify-center text-slate-400">
                      <Inbox className="h-4 w-4" />
                    </div>
                    <span className="text-xs font-medium text-slate-400">
                      No {tier.name.toLowerCase()} accounts
                    </span>
                  </div>
                ) : (
                  tierAccounts.map((acc) => {
                    const formattedRev = formatRevenue(acc.annual_revenue);
                    const isSelected = activeCardId === acc.id;
                    const ownerName = acc.account_owner
                      ? `${acc.account_owner.first_name || ''} ${acc.account_owner.last_name || ''}`.trim() ||
                        acc.account_owner.email.split('@')[0]
                      : null;
                    const avatar = ownerName ? getAvatarProps(ownerName) : null;

                    return (
                      <div
                        key={acc.id}
                        onClick={() => {
                          setActiveCardId(acc.id);
                          onAccountClick?.(acc);
                        }}
                        className={`group relative flex cursor-pointer flex-col gap-2.5 rounded-xl border bg-white p-3.5 shadow-xs transition-colors duration-150 hover:bg-indigo-50/30 hover:shadow-sm ${
                          isSelected
                            ? 'border-[#4361ee] ring-2 ring-[#4361ee]/20'
                            : 'border-slate-200 hover:border-indigo-300'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <Link
                            href={`/accounts/${acc.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="font-bold text-sm text-slate-900 group-hover:text-[#4361ee] transition line-clamp-2 leading-snug flex items-start gap-1.5 flex-1 min-w-0"
                            title={acc.name}
                          >
                            <span className="line-clamp-2 break-words leading-snug">{acc.name}</span>
                            <ArrowRight className="h-3 w-3 opacity-0 group-hover:opacity-100 transition-opacity shrink-0 text-[#4361ee]" />
                          </Link>

                          {acc.industry && (
                            <span className="max-w-[48%] break-words text-right text-[9.5px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0 border border-slate-200/50">
                              {acc.industry}
                            </span>
                          )}
                        </div>

                        {/* Contact Channels */}
                        {(acc.website || acc.contact_number) && (
                          <div className="space-y-1 text-xs text-slate-500 bg-slate-50/60 p-2 rounded-lg border border-slate-100">
                            {acc.website && (
                              <div className="flex min-w-0 items-start gap-1.5">
                                <Globe className="h-3 w-3 text-slate-400 shrink-0" />
                                <span className="break-all">{acc.website.replace(/^https?:\/\//, '')}</span>
                              </div>
                            )}
                            {acc.contact_number && (
                              <div className="flex items-center gap-1.5 truncate">
                                <Phone className="h-3 w-3 text-slate-400 shrink-0" />
                                <span>{acc.contact_number}</span>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Footer */}
                        <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs gap-2">
                          {formattedRev ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold text-[#4361ee] bg-[#eef2ff]/80 border border-indigo-100/60 text-[11px]">
                              <DollarSign className="h-3 w-3 -mr-0.5 text-[#4361ee]" />
                              {formattedRev}
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400 italic">No revenue recorded</span>
                          )}

                          {ownerName && avatar ? (
                            <div className="flex items-center gap-1.5 shrink-0 max-w-[130px]" title={`Owner: ${ownerName}`}>
                              <div className={`h-5 w-5 rounded-full flex items-center justify-center text-[9px] font-bold border ${avatar.colorClass} shrink-0`}>
                                {avatar.initials}
                              </div>
                              <span className="text-[11px] text-slate-600 font-medium break-words text-right leading-tight">{ownerName}</span>
                            </div>
                          ) : (
                            <span className="text-[10px] text-slate-400 italic">Unassigned</span>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
