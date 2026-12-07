'use client';

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { CANONICAL_LEAD_STAGES } from '@/types/leads';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';

interface LeadPipelineBarProps {
  currentStatus: string;
  isConverted: boolean;
  canUpdate: boolean;
  onStatusChange: (newStatus: string) => Promise<void>;
  onConvertClick: () => void;
}

export function LeadPipelineBar({
  currentStatus,
  isConverted,
  canUpdate,
  onStatusChange,
  onConvertClick,
}: LeadPipelineBarProps) {
  const [pendingStatus, setPendingStatus] = useState<string | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);

  const currentIdx = CANONICAL_LEAD_STAGES.findIndex(
    (s) => s.id === currentStatus?.toLowerCase()
  );

  const handleStageClick = (stageId: string) => {
    if (!canUpdate || isConverted) return;
    if (stageId === currentStatus?.toLowerCase()) return;

    if (stageId === 'convert') {
      onConvertClick();
      return;
    }

    setPendingStatus(stageId);
  };

  const handleConfirmStatus = async () => {
    if (!pendingStatus) return;
    try {
      setIsUpdating(true);
      await onStatusChange(pendingStatus);
    } finally {
      setIsUpdating(false);
      setPendingStatus(null);
    }
  };

  const pendingStageObj = CANONICAL_LEAD_STAGES.find((s) => s.id === pendingStatus);

  return (
    <div className="min-w-0 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs sm:p-5">
      <div className="overflow-x-auto"><div className="flex min-w-[42rem]">
        {CANONICAL_LEAD_STAGES.map((stage, idx) => {
          const isCurrent = stage.id === currentStatus?.toLowerCase() || (isConverted && stage.id === 'convert');
          const isCompleted = currentIdx > -1 && idx < currentIdx;
          const isConvertStage = stage.id === 'convert';

          let stageStyle = 'bg-[#efefef] text-slate-700 enabled:hover:bg-slate-200';
          if (isCurrent) {
            stageStyle = 'bg-[#d5e4fa] font-semibold text-[#245cbb]';
          } else if (isConvertStage) {
            stageStyle = 'bg-[#b7bce8] text-indigo-900 enabled:hover:bg-indigo-200';
          } else if (isCompleted && stage.id !== 'lost') {
            stageStyle = 'bg-[#def5df] text-green-800 enabled:hover:bg-green-100';
          } else if (stage.id === 'lost') {
            stageStyle += ' enabled:hover:bg-rose-50';
          }

          return (
            <button
              key={stage.id}
              type="button"
              disabled={!canUpdate || isConverted || isUpdating}
              onClick={() => handleStageClick(stage.id)}
              aria-current={isCurrent ? 'step' : undefined}
              className={`flex h-12 min-w-0 flex-1 items-center justify-center px-6 text-sm transition-colors enabled:cursor-pointer focus-visible:bg-indigo-100 focus-visible:text-indigo-950 [clip-path:polygon(0_0,calc(100%_-_24px)_0,100%_50%,calc(100%_-_24px)_100%,0_100%,24px_50%)] first:[clip-path:polygon(0_0,calc(100%_-_24px)_0,100%_50%,calc(100%_-_24px)_100%,0_100%)] ${stageStyle}`}
            >
              <span>{stage.name}</span>
            </button>
          );
        })}
      </div></div>

      {pendingStatus && createPortal(
      <ConfirmationDialog
        isOpen={Boolean(pendingStatus)}
        title="Confirm Stage Transition"
        message={`Are you sure you want to transition this lead's status to "${pendingStageObj?.name}"?`}
        confirmLabel={isUpdating ? 'Updating...' : 'Confirm Transition'}
        cancelLabel="Cancel"
        variant="primary"
        isLoading={isUpdating}
        onConfirm={handleConfirmStatus}
        onCancel={() => setPendingStatus(null)}
      />, document.body)}
    </div>
  );
}
