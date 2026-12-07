'use client';

import React, { useState } from 'react';
import type { LeadWithRelations } from '@/types/leads';
import { LeadActivityTimeline } from './lead-activity-timeline';
import { LeadHistoryAudit } from './lead-history-audit';
import { LeadNotesTab } from './lead-notes-tab';
import { LeadConvertedRecords } from './lead-converted-records';
import { LeadDetailFields } from './lead-detail-fields';

interface LeadDetailTabsProps {
  lead: LeadWithRelations;
  onEdit: () => void;
}

type TabType = 'details' | 'activity' | 'history' | 'related' | 'notes';

export function LeadDetailTabs({ lead, onEdit }: LeadDetailTabsProps) {
  const [activeTab, setActiveTab] = useState<TabType>('details');

  return (
    <div className="space-y-3">
      <div className="flex overflow-x-auto gap-1 rounded-xl border border-stone-200 bg-white p-1.5" aria-label="Lead sections">
        {([
          ['details', 'Details'], ['activity', 'Activity'], ['related', 'Related Lists'],
          ['notes', 'Notes & Attachments'], ['history', 'History'],
        ] as const).map(([id, label]) => (
          <button key={id} type="button" aria-pressed={activeTab === id}
            onClick={() => setActiveTab(id)}
            className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-indigo-600 ${activeTab === id ? 'bg-indigo-50 text-indigo-800' : 'text-stone-700 hover:bg-stone-100'}`}>
            {label}
          </button>
        ))}
      </div>
      {activeTab === 'details' && <LeadDetailFields lead={lead} onEdit={onEdit} />}

      {/* Tab Content: Activity */}
      {activeTab === 'activity' && <LeadActivityTimeline leadId={lead.id} />}

      {/* Tab Content: History */}
      {activeTab === 'history' && <LeadHistoryAudit leadId={lead.id} />}
      {activeTab === 'notes' && <LeadNotesTab leadId={lead.id} />}

      {activeTab === 'related' && <LeadConvertedRecords lead={lead} />}
    </div>
  );
}
