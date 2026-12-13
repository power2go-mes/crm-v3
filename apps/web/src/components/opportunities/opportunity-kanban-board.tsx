'use client';

import React, { useState } from 'react';
import { APPROVED_OPPORTUNITY_STAGES, type OpportunityWithRelations } from '@/types/opportunities';
import { normalizeOpportunityStage } from '@/lib/forecast/forecast-utils';
import Link from 'next/link';
import {
  Building2,
  DollarSign,
  Calendar,
  ArrowRight,
  AlertTriangle,
  Clock,
  Briefcase,
  Layers,
  Inbox,
  CheckCircle2,
  TrendingUp,
  Target,
  FileCheck,
  Percent,
} from 'lucide-react';

interface OpportunityKanbanBoardProps {
  opportunities: OpportunityWithRelations[];
  isLoading?: boolean;
  showSummary?: boolean;
  onOpportunityClick?: (opp: OpportunityWithRelations) => void;
  canUpdate?: boolean;
  onStageChange?: (id: string, stage: string) => Promise<void>;
}

// Stage themes matching enterprise 60/30/10 design system
const STAGE_THEMES: Record<
  string,
  {
    pillBg: string;
    pillText: string;
    pillBorder: string;
    headerAccent: string;
    icon: React.ComponentType<{ className?: string }>;
    accentColor: string;
    emptyText: string;
  }
> = {
  prospecting: {
    pillBg: 'bg-blue-50',
    pillText: 'text-blue-700',
    pillBorder: 'border-blue-200/80',
    headerAccent: 'bg-blue-500',
    icon: Target,
    accentColor: '#3b82f6',
    emptyText: 'No prospecting deals',
  },
  qualification: {
    pillBg: 'bg-indigo-50',
    pillText: 'text-indigo-700',
    pillBorder: 'border-indigo-200/80',
    headerAccent: 'bg-indigo-500',
    icon: CheckCircle2,
    accentColor: '#6366f1',
    emptyText: 'No deals in qualification',
  },
  needs_analysis: {
    pillBg: 'bg-purple-50',
    pillText: 'text-purple-700',
    pillBorder: 'border-purple-200/80',
    headerAccent: 'bg-purple-500',
    icon: Briefcase,
    accentColor: '#8b5cf6',
    emptyText: 'No needs analysis deals',
  },
  proposal_quote: {
    pillBg: 'bg-amber-50',
    pillText: 'text-amber-700',
    pillBorder: 'border-amber-200/80',
    headerAccent: 'bg-amber-500',
    icon: FileCheck,
    accentColor: '#f59e0b',
    emptyText: 'No proposal quotes',
  },
  negotiation: {
    pillBg: 'bg-orange-50',
    pillText: 'text-orange-700',
    pillBorder: 'border-orange-200/80',
    headerAccent: 'bg-orange-500',
    icon: TrendingUp,
    accentColor: '#f97316',
    emptyText: 'No deals in negotiation',
  },
  closed_won: {
    pillBg: 'bg-[#eef2ff]',
    pillText: 'text-[#4361ee]',
    pillBorder: 'border-indigo-100/80',
    headerAccent: 'bg-[#4361ee]',
    icon: CheckCircle2,
    accentColor: '#059669',
    emptyText: 'No won deals yet',
  },
  closed_lost: {
    pillBg: 'bg-rose-50',
    pillText: 'text-rose-700',
    pillBorder: 'border-rose-200/80',
    headerAccent: 'bg-rose-500',
    icon: AlertTriangle,
    accentColor: '#ef4444',
    emptyText: 'No lost deals',
  },
};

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
    'bg-amber-100 text-amber-800 border-amber-200',
  ];
  let sum = 0;
  for (let i = 0; i < clean.length; i++) sum += clean.charCodeAt(i);
  return { initials, colorClass: hues[sum % hues.length] };
}

export function OpportunityKanbanBoard({
  opportunities,
  isLoading = false,
  showSummary = true,
  onOpportunityClick,
  canUpdate = false,
  onStageChange,
}: OpportunityKanbanBoardProps) {
  const [activeCardId, setActiveCardId] = useState<string | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropStage, setDropStage] = useState<string | null>(null);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [moveError, setMoveError] = useState('');

  async function moveOpportunity(id: string, stage: string) {
    const opportunity = opportunities.find((item) => item.id === id);
    if (!opportunity || !canUpdate || movingId || normalizeOpportunityStage(opportunity.stage) === stage) return;
    setMovingId(id);setMoveError('');
    try { await onStageChange?.(id,stage); }
    catch (error) { setMoveError(error instanceof Error ? error.message : 'Could not move the Opportunity.'); }
    finally { setMovingId(null);setDraggedId(null);setDropStage(null); }
  }

  // Group opportunities by canonical stage
  const grouped = APPROVED_OPPORTUNITY_STAGES.reduce<Record<string, OpportunityWithRelations[]>>(
    (acc, stage) => {
      acc[stage.id] = opportunities.filter((o) => normalizeOpportunityStage(o.stage) === stage.id);
      return acc;
    },
    {}
  );

  const totalOppsCount = opportunities.length;
  const totalPipelineRevenue = opportunities.reduce(
    (sum, opp) => sum + (Number(opp.amount) || 0),
    0
  );

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-7 gap-3.5 min-h-[640px]">
        {APPROVED_OPPORTUNITY_STAGES.map((s) => (
          <div key={s.id} className="flex flex-col bg-slate-50/70 border border-slate-200/80 rounded-2xl p-3.5 animate-pulse">
            <div className="flex items-center justify-between mb-3.5">
              <div className="h-4 bg-slate-200 rounded w-20" />
              <div className="h-5 w-6 bg-slate-200 rounded-full" />
            </div>
            <div className="space-y-3 flex-1">
              <div className="h-28 bg-white rounded-xl border border-slate-200/60" />
              <div className="h-28 bg-white rounded-xl border border-slate-200/60" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <section aria-label="Opportunities Kanban" className="min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-3 sm:p-4">
      {moveError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{moveError}</p>}
      {canUpdate && <p className="text-xs text-slate-500">Drag a deal to change its stage. Closed Lost requires a loss reason.</p>}
      {/* Board Summary Metric Strip with CRMHUB Pill & Hero Cards */}
      {showSummary && <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-2">
        <div className="bg-white rounded-3xl p-5 border border-slate-100 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400">Total Deals</p>
            <p className="text-2xl font-black text-slate-900 mt-1">{totalOppsCount}</p>
          </div>
          <div className="h-10 w-10 rounded-2xl bg-[#eef2ff] text-[#4361ee] flex items-center justify-center font-bold">
            <Briefcase className="h-5 w-5" />
          </div>
        </div>

        <div className="flex items-center justify-between rounded-3xl bg-[#4361ee] p-5 text-white shadow-sm">
          <div>
            <p className="text-xs font-semibold text-indigo-100">Total Pipeline Value</p>
            <p className="text-2xl font-black text-white mt-1">
              ${(totalPipelineRevenue / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })}k
            </p>
          </div>
          <div className="h-10 w-10 rounded-2xl bg-white/20 backdrop-blur-xs flex items-center justify-center">
            <TrendingUp className="h-5 w-5 text-white" />
          </div>
        </div>

        <div className="bg-white rounded-3xl p-5 border border-slate-100 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400">Negotiations</p>
            <p className="text-2xl font-black text-slate-900 mt-1">
              {grouped.negotiation?.length || 0}
            </p>
          </div>
          <div className="h-10 w-10 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center font-bold">
            <Target className="h-5 w-5" />
          </div>
        </div>

        <div className="bg-white rounded-3xl p-5 border border-slate-100 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400">Closed Won</p>
            <p className="text-2xl font-black text-slate-900 mt-1">
              {grouped.closed_won?.length || 0}
            </p>
          </div>
          <div className="h-10 w-10 rounded-2xl bg-[#eef2ff] text-[#4361ee] flex items-center justify-center font-bold">
            <CheckCircle2 className="h-5 w-5" />
          </div>
        </div>
      </div>}

      {/* Mobile Horizontal Snap Carousel / Desktop Multi-Column Grid */}
      <div className="flex min-w-0 snap-x snap-proximity gap-3 overflow-x-auto pb-3">
        {APPROVED_OPPORTUNITY_STAGES.map((stage) => {
          const stageOpps = grouped[stage.id] || [];
          const totalAmount = stageOpps.reduce((sum, o) => sum + (Number(o.amount) || 0), 0);
          const theme = STAGE_THEMES[stage.id] || STAGE_THEMES.prospecting;

          return (
            <div
              key={stage.id}
              onDragOver={(event) => { if (!draggedId) return;event.preventDefault();event.dataTransfer.dropEffect='move';setDropStage(stage.id); }}
              onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropStage(null); }}
              onDrop={(event) => { event.preventDefault();const id=event.dataTransfer.getData('text/plain');if(id===draggedId)void moveOpportunity(id,stage.id); }}
              className={`flex min-h-96 min-w-[min(80vw,18rem)] flex-1 shrink-0 basis-72 snap-start flex-col overflow-hidden rounded-xl border bg-slate-50/80 transition-[border-color,box-shadow,background-color] duration-150 ${dropStage===stage.id?'border-[#4361ee] bg-indigo-50/50 shadow-[0_0_0_3px_rgba(67,97,238,.12)]':'border-stone-200/80'}`}
            >
              {/* Column Header */}
              <header className="flex min-h-14 items-center gap-2 rounded-t-xl border-b border-slate-200 bg-white px-3.5 py-3.5">
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: stage.color || theme.accentColor }} />
                <h3 className="min-w-0 flex-1 text-sm font-semibold leading-tight text-stone-900" title={stage.name}>{stage.name}</h3>
                {totalAmount > 0 && <span className="shrink-0 text-[11px] font-semibold text-teal-800">${(totalAmount / 1000).toFixed(0)}k</span>}
                <span className="rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-xs tabular-nums text-stone-700">{stageOpps.length}</span>
              </header>

              {/* Column Body */}
              <div className="max-h-[calc(100vh-16rem)] min-h-48 flex-1 space-y-2 overflow-y-auto p-2.5">
                {stageOpps.length === 0 ? (
                  <div className="h-36 border border-dashed border-slate-200/90 rounded-xl bg-white/40 flex flex-col items-center justify-center gap-2 p-4 text-center">
                    <div className="h-8 w-8 rounded-full bg-slate-100/80 flex items-center justify-center text-slate-400">
                      <Inbox className="h-4 w-4" />
                    </div>
                    <span className="text-xs font-medium text-slate-400">
                      {theme.emptyText}
                    </span>
                  </div>
                ) : (
                  stageOpps.map((opp) => {
                    const formattedAmt = formatRevenue(opp.amount);
                    const isSelected = activeCardId === opp.id;
                    const ownerName = opp.owner
                      ? `${opp.owner.first_name || ''} ${opp.owner.last_name || ''}`.trim() ||
                        opp.owner.email.split('@')[0]
                      : null;
                    const avatar = ownerName ? getAvatarProps(ownerName) : null;

                    return (
                      <div
                        key={opp.id}
                        draggable={canUpdate && !movingId}
                        onDragStart={(event) => {setDraggedId(opp.id);event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',opp.id);}}
                        onDragEnd={() => {setDraggedId(null);setDropStage(null);}}
                        onClick={() => {
                          setActiveCardId(opp.id);
                          onOpportunityClick?.(opp);
                        }}
                        className={`group relative flex cursor-pointer flex-col gap-2.5 rounded-xl border bg-white p-3.5 shadow-xs transition-[background-color,border-color,box-shadow,opacity] duration-150 hover:bg-indigo-50/30 hover:shadow-sm ${draggedId===opp.id?'opacity-45':''} ${movingId===opp.id?'opacity-60':''} ${
                          isSelected
                            ? 'border-[#4361ee] ring-2 ring-[#4361ee]/20'
                            : 'border-slate-200 hover:border-indigo-300'
                        }`}
                      >
                        {/* Header: Deal Name + Link */}
                        <div className="flex items-start justify-between gap-1.5">
                          <Link
                            href={`/opportunities/${opp.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="font-bold text-sm text-slate-900 group-hover:text-[#4361ee] transition line-clamp-2 leading-snug flex items-start gap-1.5 flex-1 min-w-0"
                            title={opp.name}
                          >
                            <span className="break-words">{opp.name}</span>
                            <ArrowRight className="h-3 w-3 opacity-0 group-hover:opacity-100 transition-opacity shrink-0 text-[#4361ee]" />
                          </Link>

                          {opp.probability !== undefined && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold text-[10px] shrink-0 border border-slate-200/50 font-mono">
                              <Percent className="h-2.5 w-2.5" />
                              {opp.probability}%
                            </span>
                          )}
                        </div>

                        {/* Stalled / Aging tags */}
                        {opp.is_stalled && (
                          <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200/80 w-fit">
                            <AlertTriangle className="h-3 w-3 text-amber-600" />
                            <span>{opp.days_in_stage == null ? 'Stalled' : `Stalled (${opp.days_in_stage}d in stage)`}</span>
                          </div>
                        )}

                        {/* Linked Account */}
                        {opp.account && (
                          <div className="flex items-center gap-1.5 text-xs text-slate-600 font-medium">
                            <Building2 className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                            <span className="truncate">{opp.account.name}</span>
                          </div>
                        )}

                        {/* Next Step / Target Close */}
                        {(opp.next_step || opp.close_date) && (
                          <div className="space-y-1 text-xs text-slate-500 bg-slate-50/60 p-2 rounded-lg border border-slate-100">
                            {opp.next_step && (
                              <p className="line-clamp-1 text-[11px] italic text-slate-600">
                                <strong>Next:</strong> {opp.next_step}
                              </p>
                            )}
                            {opp.close_date && (
                              <div className="flex items-center gap-1 text-[11px] text-slate-500">
                                <Calendar className="h-3 w-3 text-slate-400" />
                                <span>Target: {new Date(opp.close_date).toLocaleDateString()}</span>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Footer: Amount + Rep Avatar */}
                        <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs gap-2">
                          {formattedAmt ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold text-[#4361ee] bg-[#eef2ff]/80 border border-indigo-100/60 text-[11px]">
                              <DollarSign className="h-3 w-3 -mr-0.5 text-[#4361ee]" />
                              {formattedAmt}
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400 italic">No value</span>
                          )}

                          {ownerName && avatar ? (
                            <div className="flex items-center gap-1.5 shrink-0 max-w-[130px]" title={`Owner: ${ownerName}`}>
                              <div className={`h-5 w-5 rounded-full flex items-center justify-center text-[9px] font-bold border ${avatar.colorClass} shrink-0`}>
                                {avatar.initials}
                              </div>
                            <span className="text-[11px] text-slate-600 font-medium break-words text-right">{ownerName}</span>
                            </div>
                          ) : (
                            <span className="text-[10px] text-slate-400 italic">Unassigned</span>
                          )}
                        </div>
                        {canUpdate && <label onClick={(event)=>event.stopPropagation()} className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2 text-[11px] text-slate-500 sm:hidden">Stage
                          <select aria-label={`Move ${opp.name} to stage`} value={normalizeOpportunityStage(opp.stage)} disabled={Boolean(movingId)} onChange={(event)=>void moveOpportunity(opp.id,event.target.value)} className="max-w-[70%] rounded-md border border-slate-200 bg-white px-2 py-1 text-slate-700">
                            {APPROVED_OPPORTUNITY_STAGES.map((option)=><option key={option.id} value={option.id}>{option.name}</option>)}
                          </select>
                        </label>}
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
