'use client';

import React, { useState } from 'react';
import { CONTACT_SOURCES, type ContactWithRelations } from '@/types/contacts';
import Link from 'next/link';
import {
  Users,
  Building2,
  Mail,
  Phone,
  ArrowRight,
  ShieldCheck,
  Star,
  Inbox,
  UserCheck,
} from 'lucide-react';

interface ContactKanbanBoardProps {
  contacts: ContactWithRelations[];
  isLoading?: boolean;
  showSummary?: boolean;
  onContactClick?: (contact: ContactWithRelations) => void;
}

// Contact source is a stored classification; job titles are not inferred roles.
const CONTACT_COLUMNS = [
  ...CONTACT_SOURCES.map((source) => ({ id: source.value, name: source.label, color: '#4361ee' })),
  { id: 'unclassified', name: 'Unclassified', color: '#94a3b8' },
];

function categorizeContact(c: ContactWithRelations): string {
  return CONTACT_SOURCES.some((source) => source.value === c.contact_source) ? c.contact_source! : 'unclassified';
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

export function ContactKanbanBoard({
  contacts,
  isLoading = false,
  showSummary = true,
  onContactClick,
}: ContactKanbanBoardProps) {
  const [activeCardId, setActiveCardId] = useState<string | null>(null);

  // Group contacts
  const grouped = CONTACT_COLUMNS.reduce<Record<string, ContactWithRelations[]>>((acc, col) => {
    acc[col.id] = contacts.filter((c) => categorizeContact(c) === col.id);
    return acc;
  }, {});

  if (isLoading) {
    return (
      <div className="flex h-96 w-full items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="h-9 w-9 animate-spin rounded-full border-2 border-[#4361ee] border-t-transparent" />
          <p className="text-xs font-medium text-slate-400">Loading contacts pipeline...</p>
        </div>
      </div>
    );
  }

  return (
    <section aria-label="Contacts Kanban" className="min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-3 sm:p-4">
      {/* Board Summary Metric Strip with CRMHUB Pill & Hero Cards */}
      {showSummary && <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-2">
        <div className="bg-white rounded-3xl p-5 border border-slate-100 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400">Total Contacts</p>
            <p className="text-2xl font-black text-slate-900 mt-1">{contacts.length}</p>
          </div>
          <div className="h-10 w-10 rounded-2xl bg-[#eef2ff] text-[#4361ee] flex items-center justify-center font-bold">
            <Users className="h-5 w-5" />
          </div>
        </div>

        <div className="flex items-center justify-between rounded-3xl bg-[#4361ee] p-5 text-white shadow-sm">
          <div>
            <p className="text-xs font-semibold text-indigo-100">Primary Contacts</p>
            <p className="text-2xl font-black text-white mt-1">
              {contacts.filter((contact) => contact.is_primary).length}
            </p>
          </div>
          <div className="h-10 w-10 rounded-2xl bg-white/20 backdrop-blur-xs flex items-center justify-center">
            <Star className="h-5 w-5 text-white" />
          </div>
        </div>

        <div className="bg-white rounded-3xl p-5 border border-slate-100 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400">Account Associated</p>
            <p className="text-2xl font-black text-slate-900 mt-1">
              {contacts.filter((contact) => Boolean(contact.account_id)).length}
            </p>
          </div>
          <div className="h-10 w-10 rounded-2xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold">
            <ShieldCheck className="h-5 w-5" />
          </div>
        </div>

        <div className="bg-white rounded-3xl p-5 border border-slate-100 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400">With Source</p>
            <p className="text-2xl font-black text-slate-900 mt-1">
              {contacts.filter((contact) => Boolean(contact.contact_source)).length}
            </p>
          </div>
          <div className="h-10 w-10 rounded-2xl bg-sky-50 text-sky-600 flex items-center justify-center font-bold">
            <Building2 className="h-5 w-5" />
          </div>
        </div>
      </div>}

      {/* Mobile Horizontal Snap Carousel / Desktop Multi-Column Grid */}
      <div className="flex min-w-0 snap-x snap-proximity gap-3 overflow-x-auto pb-3">
        {CONTACT_COLUMNS.map((col) => {
          const colItems = grouped[col.id] || [];

          return (
            <div
              key={col.id}
              className="flex min-h-96 min-w-[min(80vw,18rem)] flex-1 shrink-0 basis-72 snap-start flex-col overflow-hidden rounded-xl border border-stone-200/80 bg-slate-50/80"
            >
              {/* Column Header */}
              <header className="flex min-h-14 items-center gap-2 rounded-t-xl border-b border-slate-200 bg-white px-3.5 py-3.5">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: col.color }}
                  />
                  <h3 className="min-w-0 text-sm font-semibold leading-tight text-stone-900" title={col.name}>
                    {col.name}
                  </h3>
                </div>
                <span className="rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-xs tabular-nums text-stone-700">
                  {colItems.length}
                </span>
              </header>

              {/* Column Card Stream */}
              <div className="max-h-[calc(100vh-16rem)] min-h-48 flex-1 space-y-2 overflow-y-auto p-2.5">
                {colItems.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 px-4 text-center border-2 border-dashed border-slate-200/80 rounded-xl my-1 bg-white/40">
                    <Inbox className="h-6 w-6 text-slate-300 mb-1" />
                    <p className="text-xs font-medium text-slate-400">No contacts</p>
                  </div>
                ) : (
                  colItems.map((c) => {
                    const fullName = `${c.first_name} ${c.last_name}`.trim();
                    const avatar = getAvatarProps(fullName);
                    const ownerName = c.contact_owner
                      ? `${c.contact_owner.first_name} ${c.contact_owner.last_name}`.trim()
                      : null;
                    const ownerInitials = ownerName
                      ? ownerName.split(' ').map((n) => n[0]).slice(0, 2).join('').toUpperCase()
                      : 'NA';

                    return (
                      <div
                        key={c.id}
                        onClick={() => onContactClick?.(c)}
                        onMouseEnter={() => setActiveCardId(c.id)}
                        onMouseLeave={() => setActiveCardId(null)}
                        className={`group relative cursor-pointer rounded-xl border bg-white p-3.5 shadow-xs transition-colors duration-150 hover:bg-indigo-50/30 hover:shadow-sm ${
                          activeCardId === c.id
                            ? 'border-[#4361ee] ring-2 ring-[#4361ee]/20'
                            : 'border-slate-200 hover:border-indigo-300'
                        }`}
                      >
                        {/* Top: Name & Primary Badge */}
                        <div className="flex items-start justify-between gap-2 mb-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border text-[11px] font-bold shadow-2xs ${avatar.colorClass}`}
                            >
                              {avatar.initials}
                            </span>
                            <div className="min-w-0">
                              <Link
                                href={`/contacts/${c.id}`}
                                onClick={(e) => e.stopPropagation()}
                                className="block font-semibold text-xs leading-snug text-slate-900 group-hover:text-[#4361ee] transition break-words"
                              >
                                {fullName}
                              </Link>
                              {c.title && (
                                <p className="text-[11px] text-slate-500 truncate">{c.title}</p>
                              )}
                            </div>
                          </div>

                          {c.is_primary && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 shrink-0">
                              <Star className="h-2.5 w-2.5 fill-amber-500 text-amber-500" />
                              Primary
                            </span>
                          )}
                        </div>

                        {/* Middle: Associated Account */}
                        {c.account && (
                          <div className="flex items-center gap-1.5 text-xs text-slate-600 mb-2.5 bg-slate-50 px-2 py-1 rounded-md border border-slate-100">
                            <Building2 className="h-3 w-3 text-slate-400 shrink-0" />
                            <span className="truncate font-medium">{c.account.name}</span>
                          </div>
                        )}

                        {/* Contacts Details: Email & Phone */}
                        <div className="space-y-1 mb-2.5 pt-1 border-t border-slate-100 text-[11px] text-slate-500">
                          {c.email && (
                            <div className="flex items-center gap-1.5 truncate">
                              <Mail className="h-3 w-3 text-slate-400 shrink-0" />
                              <span className="truncate">{c.email}</span>
                            </div>
                          )}
                          {c.contact_number && (
                            <div className="flex items-center gap-1.5 truncate">
                              <Phone className="h-3 w-3 text-slate-400 shrink-0" />
                              <span>{c.contact_number}</span>
                            </div>
                          )}
                        </div>

                        {/* Card Footer: Rep Owner & Details Link */}
                        <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                          {ownerName ? (
                            <div className="flex items-center gap-1.5 min-w-0" title={`Owner: ${ownerName}`}>
                              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-100 border border-slate-200 text-[9px] font-bold text-slate-600">
                                {ownerInitials}
                              </span>
                              <span className="text-[11px] text-slate-500 truncate max-w-[120px]">
                                {ownerName}
                              </span>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">Unassigned</span>
                          )}

                          <Link
                            href={`/contacts/${c.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4361ee] hover:text-[#4361ee] group-hover:translate-x-0.5 transition"
                          >
                            <span>View</span>
                            <ArrowRight className="h-3 w-3" />
                          </Link>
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
