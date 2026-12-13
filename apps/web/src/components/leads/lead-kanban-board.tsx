'use client';

import React, { useState } from 'react';
import type { LeadWithRelations } from '@/types/leads';
import { CANONICAL_LEAD_STAGES } from '@/types/leads';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';

interface LeadKanbanBoardProps {
  leads: LeadWithRelations[];
  isLoading?: boolean;
  onLeadClick?: (lead: LeadWithRelations) => void;
  onStageChange?: (leadId: string, newStage: string) => Promise<void> | void;
  canUpdate?: boolean;
}

// Reserve color for the stage indicator so the records remain the focus.
const stageDots: Record<string, string> = {
  new: 'bg-slate-400',
  contacted: 'bg-blue-600',
  qualified: 'bg-teal-600',
  proposal: 'bg-amber-600',
  lost: 'bg-rose-600',
  convert: 'bg-emerald-600',
};

// Helper to format currency cleanly
function formatRevenue(val: number | string | null | undefined): string | null {
  if (val == null || val === '') return null;
  const num = Number(val);
  if (Number.isNaN(num) || num <= 0) return null;
  if (num >= 1_000_000) {
    return `$${(num / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (num >= 1_000) {
    return `$${(num / 1_000).toFixed(0)}k`;
  }
  return `$${num.toLocaleString()}`;
}

// Generate consistent soft avatar initials & background
function getAvatarProps(name: string) {
  const clean = name.trim().toUpperCase();
  const initials = clean
    ? clean
        .split(' ')
        .map((n) => n[0])
        .slice(0, 2)
        .join('')
    : 'U';

  return initials;
}

export function LeadKanbanBoard({
  leads,
  isLoading = false,
  onLeadClick,
  onStageChange,
  canUpdate = false,
}: LeadKanbanBoardProps) {
  const [activeCardId, setActiveCardId] = useState<string | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropStage, setDropStage] = useState<string | null>(null);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [moveError, setMoveError] = useState('');

  async function moveLead(leadId: string, stageId: string) {
    const lead = leads.find((item) => item.id === leadId);
    if (!lead || !canUpdate || movingId || lead.is_convert || lead.status?.toLowerCase() === stageId) return;
    setMoveError('');
    setMovingId(leadId);
    try {
      await onStageChange?.(leadId, stageId);
    } catch (error) {
      setMoveError(
        error instanceof Error ? error.message
          : error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
            ? error.message : 'Could not move the Lead. Please try again.'
      );
    } finally {
      setMovingId(null);
      setDraggedId(null);
      setDropStage(null);
    }
  }

  // Group leads by canonical status
  const groupedLeads = CANONICAL_LEAD_STAGES.reduce<Record<string, LeadWithRelations[]>>(
    (acc, stage) => {
      acc[stage.id] = leads.filter(
        (lead) => (lead.is_convert ? 'convert' : (lead.status || 'new').toLowerCase()) === stage.id
      );
      return acc;
    },
    {}
  );

  return (
    <section aria-label="Leads Kanban" aria-busy={isLoading}
      className="min-w-0 rounded-2xl border border-slate-200 bg-slate-50/70 p-3 sm:p-4">
      {moveError && <p role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{moveError}</p>}
      {canUpdate && <p className="mb-3 text-xs text-slate-500">Drag a card to change its stage. Use the Lead details to convert it.</p>}
      <div className="flex min-w-0 snap-x snap-proximity gap-3 overflow-x-auto pb-3">
        {CANONICAL_LEAD_STAGES.map((stage) => {
          const stageLeads = groupedLeads[stage.id] || [];
          return (
            <section key={stage.id} aria-label={stage.name}
              onDragOver={(event) => {
                if (!draggedId || stage.id === 'convert') return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                setDropStage(stage.id);
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropStage(null);
              }}
              onDrop={(event) => {
                event.preventDefault();
                const leadId = event.dataTransfer.getData('text/plain');
                if (draggedId && leadId === draggedId && stage.id !== 'convert') void moveLead(leadId, stage.id);
              }}
              className={`flex min-h-96 w-[min(78vw,20rem)] flex-none snap-start flex-col rounded-xl border bg-slate-50/80 transition-[border-color,box-shadow,background-color] duration-150 sm:w-60 lg:min-w-48 lg:flex-1 ${dropStage === stage.id ? 'border-[#4361ee] bg-indigo-50/50 shadow-[0_0_0_3px_rgba(67,97,238,.12)]' : 'border-stone-200/80'}`}>
              <header className="flex items-center gap-2.5 rounded-t-xl border-b border-slate-200 bg-white px-3.5 py-3.5">
                <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${stageDots[stage.id] ?? 'bg-stone-400'}`} />
                <h3 className="min-w-0 flex-1 text-sm font-semibold text-stone-900">{stage.name}</h3>
                {!isLoading && <span className="rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-xs tabular-nums text-stone-700">{stageLeads.length}</span>}
              </header>
              <div className="max-h-[calc(100vh-16rem)] min-h-48 flex-1 space-y-2 overflow-y-auto p-2.5">
                {isLoading ? (
                  <div aria-hidden="true" className="space-y-2 motion-safe:animate-pulse">
                    <div className="h-24 rounded-xl bg-stone-200/60" />
                    <div className="h-24 rounded-xl bg-stone-200/60" />
                  </div>
                ) : stageLeads.length === 0 ? (
                  <p className="px-3 py-8 text-center text-xs text-stone-500">No leads</p>
                ) : (
                  stageLeads.map((lead) => {
                    const fullName = `${lead.first_name || ''} ${lead.last_name || ''}`.trim();
                    const primaryTitle = fullName || lead.company_name || lead.title || 'Untitled Lead';
                    const secondary = [...new Set([fullName, lead.company_name]
                      .filter((value): value is string => Boolean(value && value !== primaryTitle)))].join(' · ');
                    const formattedRev = formatRevenue(lead.annual_revenue);
                    const isSelected = activeCardId === lead.id;

                    // Assigned rep avatar & name
                    const assignedRep = lead.sub_owner || lead.lead_owner;
                    const repName = assignedRep
                      ? `${assignedRep.first_name || ''} ${assignedRep.last_name || ''}`.trim() ||
                        assignedRep.email.split('@')[0]
                      : null;
                    const avatar = repName ? getAvatarProps(repName) : null;

                    return (
                      <div
                        key={lead.id}
                        draggable={canUpdate && !movingId && !lead.is_convert}
                        onDragStart={(event) => {
                          setDraggedId(lead.id);
                          event.dataTransfer.effectAllowed = 'move';
                          event.dataTransfer.setData('text/plain', lead.id);
                        }}
                        onDragEnd={() => { setDraggedId(null); setDropStage(null); }}
                        onClick={() => {
                          setActiveCardId(lead.id);
                          onLeadClick?.(lead);
                        }}
                        className={`group relative p-3.5 bg-white hover:bg-indigo-50/30 border rounded-xl shadow-xs hover:shadow-sm transition-[background-color,border-color,box-shadow,opacity] duration-150 cursor-pointer flex flex-col gap-2.5 ${draggedId === lead.id ? 'opacity-45' : ''} ${movingId === lead.id ? 'opacity-60' : ''} ${
                          isSelected
                            ? 'border-[#4361ee] ring-2 ring-[#4361ee]/20'
                            : 'border-slate-200 hover:border-indigo-300'
                        }`}
                      >
                        <div className="min-w-0 space-y-1">
                          <Link
                            href={`/leads/${lead.id}`}
                            onClick={(event) => event.stopPropagation()}
                            className="flex items-start gap-2 rounded-sm text-sm font-semibold leading-snug text-stone-900 hover:text-indigo-700 focus-visible:outline-2 focus-visible:outline-indigo-500"
                            title={primaryTitle}
                          >
                            <span className="line-clamp-2 min-w-0 flex-1 break-words">{primaryTitle}</span>
                            <ArrowUpRight aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-stone-400" />
                          </Link>
                          {secondary && <p title={secondary} className="line-clamp-2 break-words text-xs text-slate-600">{secondary}</p>}
                        </div>

                        {/* Card Footer: Value Pill + Assignee Avatar */}
                        <div className="flex flex-wrap items-center gap-2 border-t border-stone-100 pt-2.5 text-xs">
                          {/* Deal Value Pill */}
                          {formattedRev ? (
                            <span className="order-last ml-auto font-semibold tabular-nums text-teal-800">
                              {formattedRev}
                            </span>
                            ) : null}

                          {/* Owner / Assignee Pill */}
                          {repName && avatar ? (
                            <div
                              className="flex items-center gap-1.5 min-w-0 max-w-full"
                              title={
                                lead.sub_owner
                                  ? `Assigned BDO: ${repName}`
                                  : `Lead Owner: ${repName}`
                              }
                            >
                              <div
                                className="flex size-6 shrink-0 items-center justify-center rounded-full border border-stone-200 bg-stone-100 text-[10px] font-semibold text-stone-700"
                              >
                                {avatar}
                              </div>
                              <span className="text-[11px] text-slate-600 font-semibold break-words text-right">
                                {repName}
                              </span>
                            </div>
                          ) : (
                            <span className="text-xs text-stone-500">
                              Unassigned
                            </span>
                          )}
                        </div>
                        {canUpdate && !lead.is_convert && (
                          <label className="flex items-center justify-between gap-2 border-t border-stone-100 pt-2 text-[11px] text-slate-500 sm:hidden" onClick={(event) => event.stopPropagation()}>
                            Stage
                            <select
                              aria-label={`Move ${primaryTitle} to stage`}
                              value={(lead.status || 'new').toLowerCase()}
                              disabled={Boolean(movingId)}
                              onChange={(event) => void moveLead(lead.id, event.target.value)}
                              className="max-w-[70%] rounded-md border border-slate-200 bg-white px-2 py-1 text-slate-700"
                            >
                              {CANONICAL_LEAD_STAGES.filter((option) => option.id !== 'convert').map((option) => (
                                <option key={option.id} value={option.id}>{option.name}</option>
                              ))}
                            </select>
                          </label>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          );
        })}
      </div>
    </section>
  );
}
