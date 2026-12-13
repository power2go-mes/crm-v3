'use client';

import React, { useState } from 'react';
import type { CampaignWithRelations } from '@/types/campaigns';
import Link from 'next/link';
import { CAMPAIGN_STATUS_CHOICES } from '@/types/campaigns';
import {
  Megaphone,
  DollarSign,
  Calendar,
  ArrowRight,
  Layers,
  Inbox,
  PlayCircle,
  Clock,
  CheckCircle2,
  PauseCircle,
  XCircle,
  Tag,
} from 'lucide-react';

interface CampaignKanbanBoardProps {
  campaigns: CampaignWithRelations[];
  isLoading?: boolean;
  showSummary?: boolean;
  onCampaignClick?: (campaign: CampaignWithRelations) => void;
  canUpdate?: boolean;
  onStatusChange?: (id: string, status: string) => Promise<void>;
}

const CAMPAIGN_STATUSES = CAMPAIGN_STATUS_CHOICES.map(({ id, label, color }) => ({ id, name: label, color }));

export function normalizeCampaignBoardStatus(status?: string | null): string {
  return CAMPAIGN_STATUSES.some((item) => item.id === status) ? status! : 'new';
}

function formatRevenue(val: number | string | null | undefined): string | null {
  if (val == null || val === '') return null;
  const num = Number(val);
  if (Number.isNaN(num) || num <= 0) return null;
  if (num >= 1_000_000) return `$${(num / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (num >= 1_000) return `$${(num / 1_000).toFixed(0)}k`;
  return `$${num.toLocaleString()}`;
}

export function CampaignKanbanBoard({
  campaigns,
  isLoading = false,
  showSummary = true,
  onCampaignClick,
  canUpdate = false,
  onStatusChange,
}: CampaignKanbanBoardProps) {
  const [activeCardId, setActiveCardId] = useState<string | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropStatus, setDropStatus] = useState<string | null>(null);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [moveError, setMoveError] = useState('');

  async function moveCampaign(id: string, status: string) {
    const campaign = campaigns.find((item) => item.id === id);
    if (!campaign || !canUpdate || movingId || normalizeCampaignBoardStatus(campaign.status) === status) return;
    setMovingId(id);setMoveError('');
    try { await onStatusChange?.(id, status); }
    catch (error) { setMoveError(error instanceof Error ? error.message : 'Could not move the Campaign.'); }
    finally { setMovingId(null);setDraggedId(null);setDropStatus(null); }
  }

  // Group campaigns by status
  const grouped = CAMPAIGN_STATUSES.reduce<Record<string, CampaignWithRelations[]>>((acc, s) => {
    acc[s.id] = campaigns.filter((c) => normalizeCampaignBoardStatus(c.status) === s.id);
    return acc;
  }, {});

  const totalExpectedRevenue = campaigns.reduce(
    (sum, c) => sum + (Number(c.expected_revenue) || 0),
    0
  );

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3.5 min-h-[640px]">
        {CAMPAIGN_STATUSES.map((s) => (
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
    <section aria-label="Campaigns Kanban" className="min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-3 sm:p-4">
      {moveError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{moveError}</p>}
      {canUpdate && <p className="text-xs text-slate-500">Drag a Campaign to change its status.</p>}
      {/* Board Summary Metric Strip with CRMHUB Pill & Hero Cards */}
      {showSummary && <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-2">
        <div className="bg-white rounded-3xl p-5 border border-slate-100 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400">Total Campaigns</p>
            <p className="text-2xl font-black text-slate-900 mt-1">{campaigns.length}</p>
          </div>
          <div className="h-10 w-10 rounded-2xl bg-[#eef2ff] text-[#4361ee] flex items-center justify-center font-bold">
            <Megaphone className="h-5 w-5" />
          </div>
        </div>

        <div className="flex items-center justify-between rounded-3xl bg-[#4361ee] p-5 text-white shadow-sm">
          <div>
            <p className="text-xs font-semibold text-indigo-100">Expected Revenue</p>
            <p className="text-2xl font-black text-white mt-1">
              ${(totalExpectedRevenue / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })}k
            </p>
          </div>
          <div className="h-10 w-10 rounded-2xl bg-white/20 backdrop-blur-xs flex items-center justify-center">
            <DollarSign className="h-5 w-5 text-white" />
          </div>
        </div>

        <div className="bg-white rounded-3xl p-5 border border-slate-100 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400">Active Campaigns</p>
            <p className="text-2xl font-black text-slate-900 mt-1">
              {grouped.in_progress?.length || 0}
            </p>
          </div>
          <div className="h-10 w-10 rounded-2xl bg-sky-50 text-sky-600 flex items-center justify-center font-bold">
            <PlayCircle className="h-5 w-5" />
          </div>
        </div>

        <div className="bg-white rounded-3xl p-5 border border-slate-100 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400">Completed</p>
            <p className="text-2xl font-black text-slate-900 mt-1">
              {grouped.completed?.length || 0}
            </p>
          </div>
          <div className="h-10 w-10 rounded-2xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold">
            <CheckCircle2 className="h-5 w-5" />
          </div>
        </div>
      </div>}

      {/* Mobile Horizontal Snap Carousel / Desktop Multi-Column Grid */}
      <div className="flex min-w-0 snap-x snap-proximity gap-3 overflow-x-auto pb-3">
        {CAMPAIGN_STATUSES.map((status) => {
          const statusCampaigns = grouped[status.id] || [];
          const statusRevenue = statusCampaigns.reduce(
            (sum, c) => sum + (Number(c.expected_revenue) || 0),
            0
          );

          return (
            <div
              key={status.id}
              onDragOver={(event) => { if (!draggedId) return; event.preventDefault();event.dataTransfer.dropEffect='move';setDropStatus(status.id); }}
              onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropStatus(null); }}
              onDrop={(event) => { event.preventDefault();const id=event.dataTransfer.getData('text/plain');if(id===draggedId)void moveCampaign(id,status.id); }}
              className={`flex min-h-96 min-w-[min(80vw,18rem)] flex-1 shrink-0 basis-72 snap-start flex-col overflow-hidden rounded-xl border bg-slate-50/80 transition-[border-color,box-shadow,background-color] duration-150 ${dropStatus===status.id?'border-[#4361ee] bg-indigo-50/50 shadow-[0_0_0_3px_rgba(67,97,238,.12)]':'border-stone-200/80'}`}
            >
              {/* Header */}
              <header className="flex min-h-14 items-center gap-2 rounded-t-xl border-b border-slate-200 bg-white px-3.5 py-3.5">
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: status.color }} />
                <h3 className="min-w-0 flex-1 text-sm font-semibold leading-tight text-stone-900" title={status.name}>{status.name}</h3>
                {statusRevenue > 0 && <span className="shrink-0 text-[11px] font-semibold text-teal-800">${(statusRevenue / 1000).toFixed(0)}k</span>}
                <span className="rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-xs tabular-nums text-stone-700">{statusCampaigns.length}</span>
              </header>

              {/* Body */}
              <div className="max-h-[calc(100vh-16rem)] min-h-48 flex-1 space-y-2 overflow-y-auto p-2.5">
                {statusCampaigns.length === 0 ? (
                  <div className="h-36 border border-dashed border-slate-200/90 rounded-xl bg-white/40 flex flex-col items-center justify-center gap-2 p-4 text-center">
                    <div className="h-8 w-8 rounded-full bg-slate-100/80 flex items-center justify-center text-slate-400">
                      <Inbox className="h-4 w-4" />
                    </div>
                    <span className="text-xs font-medium text-slate-400">
                      No campaigns in {status.name.toLowerCase()}
                    </span>
                  </div>
                ) : (
                  statusCampaigns.map((camp) => {
                    const formattedRev = formatRevenue(camp.expected_revenue);
                    const formattedBudget = formatRevenue(camp.budget_cost);
                    const isSelected = activeCardId === camp.id;

                    return (
                      <div
                        key={camp.id}
                        draggable={canUpdate && !movingId}
                        onDragStart={(event) => { setDraggedId(camp.id);event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',camp.id); }}
                        onDragEnd={() => { setDraggedId(null);setDropStatus(null); }}
                        onClick={() => {
                          setActiveCardId(camp.id);
                          onCampaignClick?.(camp);
                        }}
                        className={`group relative flex cursor-pointer flex-col gap-2.5 rounded-xl border bg-white p-3.5 shadow-xs transition-[background-color,border-color,box-shadow,opacity] duration-150 hover:bg-indigo-50/30 hover:shadow-sm ${draggedId===camp.id?'opacity-45':''} ${movingId===camp.id?'opacity-60':''} ${
                          isSelected
                            ? 'border-[#4361ee] ring-2 ring-[#4361ee]/20'
                            : 'border-slate-200 hover:border-indigo-300'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <Link
                            href={`/campaigns/${camp.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="font-bold text-sm text-slate-900 group-hover:text-[#4361ee] transition line-clamp-2 leading-snug flex items-start gap-1.5 flex-1 min-w-0"
                            title={camp.campaign_name}
                          >
                            <span className="break-words">{camp.campaign_name}</span>
                            <ArrowRight className="h-3 w-3 opacity-0 group-hover:opacity-100 transition-opacity shrink-0 text-[#4361ee]" />
                          </Link>

                          {camp.campaign_type && (
                            <span className="text-[9.5px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0 border border-slate-200/50">
                              {camp.campaign_type.replace(/_/g, ' ')}
                            </span>
                          )}
                        </div>

                        {/* Dates */}
                        {(camp.start_date || camp.end_date) && (
                          <div className="flex items-center gap-1 text-xs text-slate-500 bg-slate-50/60 p-2 rounded-lg border border-slate-100">
                            <Calendar className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                            <span>
                              {camp.start_date ? new Date(camp.start_date).toLocaleDateString() : 'TBD'} &rarr;{' '}
                              {camp.end_date ? new Date(camp.end_date).toLocaleDateString() : 'Ongoing'}
                            </span>
                          </div>
                        )}

                        {/* Footer */}
                        <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs gap-2">
                          {formattedRev ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold text-[#4361ee] bg-[#eef2ff]/80 border border-indigo-100/60 text-[11px]">
                              <DollarSign className="h-3 w-3 -mr-0.5 text-[#4361ee]" />
                              {formattedRev} exp
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400 italic">No exp revenue</span>
                          )}

                          {formattedBudget && (
                            <span className="text-[10px] text-slate-500 font-medium">
                              Cost: {formattedBudget}
                            </span>
                          )}
                        </div>
                        {canUpdate && <label onClick={(event)=>event.stopPropagation()} className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2 text-[11px] text-slate-500 sm:hidden">Status
                          <select aria-label={`Move ${camp.campaign_name} to status`} value={normalizeCampaignBoardStatus(camp.status)} disabled={Boolean(movingId)} onChange={(event)=>void moveCampaign(camp.id,event.target.value)} className="max-w-[70%] rounded-md border border-slate-200 bg-white px-2 py-1 text-slate-700">
                            {CAMPAIGN_STATUSES.map((option)=><option key={option.id} value={option.id}>{option.name}</option>)}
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
