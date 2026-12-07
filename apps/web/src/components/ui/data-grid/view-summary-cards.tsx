import type { ComponentType } from 'react';

export interface ViewSummaryCard {
  label: string;
  value: string;
  icon: ComponentType<{ className?: string }>;
  featured?: boolean;
}

export function ViewSummaryCards({ cards, isLoading = false, isError = false }: { cards: ViewSummaryCard[]; isLoading?: boolean; isError?: boolean }) {
  return (
    <section aria-label="View summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-5">
      {cards.map(({ label, value, icon: Icon, featured }) => (
        <div key={label} className={`flex min-h-28 min-w-0 items-center justify-between gap-3 rounded-2xl p-4 shadow-xs sm:p-5 ${featured ? 'bg-[#4361ee] text-white' : 'bg-white text-slate-950'}`}>
          <div className="min-w-0">
            <p className={`text-xs font-medium sm:text-sm ${featured ? 'text-indigo-100' : 'text-slate-500'}`}>{label}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums" aria-live="polite">{isError ? 'Unavailable' : isLoading ? '…' : value}</p>
          </div>
          <span className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${featured ? 'bg-white/20 text-white' : 'bg-indigo-50 text-indigo-600'}`}>
            <Icon aria-hidden="true" className="size-5" />
          </span>
        </div>
      ))}
    </section>
  );
}
