'use client';

import React from 'react';
import { ChevronUp, ChevronDown, ChevronsUpDown } from 'lucide-react';

export interface ColumnDef<T> {
  id: string;
  header: string;
  accessorKey?: keyof T | string;
  cell?: (item: T) => React.ReactNode;
  sortable?: boolean;
  className?: string;
  width?: string;
}

interface DataGridProps<T> {
  columns: ColumnDef<T>[];
  data: T[];
  keyExtractor: (item: T) => string;
  selectedIds?: string[];
  onSelectRow?: (id: string, selected: boolean) => void;
  onSelectAll?: (selectAll: boolean) => void;
  sortField?: string | null;
  sortDirection?: 'asc' | 'desc' | null;
  onSort?: (field: string) => void;
  isLoading?: boolean;
  emptyState?: React.ReactNode;
  onRowClick?: (item: T) => void;
  mobileLayout?: 'cards' | 'scroll';
}

export function DataGrid<T>({
  columns,
  data,
  keyExtractor,
  selectedIds = [],
  onSelectRow,
  onSelectAll,
  sortField,
  sortDirection,
  onSort,
  isLoading = false,
  emptyState,
  onRowClick,
  mobileLayout = 'scroll',
}: DataGridProps<T>) {
  const allSelected = data.length > 0 && data.every((item) => selectedIds.includes(keyExtractor(item)));
  const isIndeterminate =
    selectedIds.length > 0 && !allSelected && data.some((item) => selectedIds.includes(keyExtractor(item)));
  const mobilePrimary = columns.find(col => /^(name|title|subject|campaign_name)$/.test(col.id))
    ?? columns.find(col => col.header && !/^(complete|actions?)$/i.test(col.id));
  const mobileColumns = mobilePrimary
    ? [mobilePrimary, ...columns.filter(col => col.id !== mobilePrimary.id)]
    : columns;

  const handleSelectAllChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onSelectAll?.(e.target.checked);
  };

  return (
    <div className="w-full overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
      {mobileLayout === 'cards' && (
        <div className="space-y-3 p-3 md:hidden">
          {(onSelectAll || (onSort && columns.some(col => col.sortable))) && <div className="flex flex-wrap items-center gap-2 pb-1">
            {onSelectAll && <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <input type="checkbox" checked={allSelected} onChange={handleSelectAllChange} className="size-4 rounded border-slate-300 text-[#4361ee]" />
              Select all on page
            </label>}
            {onSort && <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5 overflow-x-auto" aria-label="Sort records">
              {columns.filter(col => col.sortable).map(col => <button key={col.id} type="button" onClick={() => onSort((col.accessorKey as string) || col.id)} aria-pressed={sortField === col.id || sortField === col.accessorKey} className="shrink-0 rounded-lg border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700">
                {col.header}{sortField === col.id || sortField === col.accessorKey ? sortDirection === 'asc' ? ' ↑' : ' ↓' : ''}
              </button>)}
            </div>}
          </div>}
          {isLoading ? (
            Array.from({ length: 4 }).map((_, index) => <div key={index} className="h-32 animate-pulse rounded-xl bg-slate-100" />)
          ) : data.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">{emptyState || 'No records found.'}</div>
          ) : data.map((item) => {
            const id = keyExtractor(item);
            return <article key={id} className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              {onSelectRow && <label className="mb-3 flex items-center gap-2 text-xs font-medium text-slate-600">
                <input type="checkbox" checked={selectedIds.includes(id)} onChange={event => onSelectRow(id, event.target.checked)} aria-label={`Select row ${id}`} className="size-4 rounded border-slate-300 text-[#4361ee]" />
                Select record
              </label>}
              <dl className="space-y-3">
                {mobileColumns.map((col, index) => {
                  const content = col.cell ? col.cell(item) : col.accessorKey ? (item as Record<string, React.ReactNode>)[col.accessorKey as string] : null;
                  return <div key={col.id} className={index === 0 ? 'min-w-0 border-b border-slate-100 pb-3' : 'grid min-w-0 grid-cols-[5.5rem_minmax(0,1fr)] items-start gap-3'}>
                    {col.header && <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{col.header}</dt>}
                    <dd className="min-w-0 break-words text-sm text-slate-800 [&_a]:break-all [&_span]:whitespace-normal">{content ?? '—'}</dd>
                  </div>;
                })}
              </dl>
            </article>;
          })}
        </div>
      )}
      <div className={mobileLayout === 'cards' ? 'hidden overflow-x-auto md:block' : 'overflow-x-auto'}>
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600 uppercase tracking-wide select-none">
              {onSelectRow && (
                <th scope="col" className="w-12 px-5 py-4 text-center">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = isIndeterminate;
                    }}
                    onChange={handleSelectAllChange}
                    className="h-4 w-4 rounded-md border-slate-300 bg-white text-[#4361ee] focus:ring-[#4361ee] transition cursor-pointer"
                    aria-label="Select all rows"
                  />
                </th>
              )}

              {columns.map((col) => {
                const isSorted = sortField === (col.accessorKey as string) || sortField === col.id;
                return (
                  <th
                    key={col.id}
                    scope="col"
                    style={{ width: col.width }}
                    className={`px-5 py-4 whitespace-nowrap text-xs font-bold text-slate-600 ${col.className || ''}`}
                  >
                    {col.sortable && onSort ? (
                      <button
                        type="button"
                        onClick={() => onSort((col.accessorKey as string) || col.id)}
                        className="inline-flex items-center gap-1.5 hover:text-[#4361ee] transition group focus:outline-none"
                      >
                        <span>{col.header}</span>
                        {isSorted ? (
                          sortDirection === 'asc' ? (
                            <ChevronUp className="h-3.5 w-3.5 text-[#4361ee]" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5 text-[#4361ee]" />
                          )
                        ) : (
                          <ChevronsUpDown className="h-3.5 w-3.5 text-slate-400 group-hover:text-slate-600 transition" />
                        )}
                      </button>
                    ) : (
                      <span>{col.header}</span>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100/80 text-slate-800">
            {isLoading ? (
              Array.from({ length: 6 }).map((_, rIdx) => (
                <tr key={`skel-${rIdx}`} className="animate-pulse">
                  {onSelectRow && (
                    <td className="px-5 py-4 text-center">
                      <div className="h-4 w-4 bg-slate-100 rounded-md mx-auto" />
                    </td>
                  )}
                  {columns.map((col) => (
                    <td key={`skel-td-${col.id}`} className="px-5 py-4">
                      <div className="h-4 bg-slate-100 rounded-md w-3/4" />
                    </td>
                  ))}
                </tr>
              ))
            ) : data.length === 0 ? (
              <tr>
                <td colSpan={columns.length + (onSelectRow ? 1 : 0)} className="px-5 py-20 text-center">
                  {emptyState || (
                    <div className="text-slate-400 font-medium text-xs">No records found.</div>
                  )}
                </td>
              </tr>
            ) : (
              data.map((item) => {
                const id = keyExtractor(item);
                const isSelected = selectedIds.includes(id);

                return (
                  <tr
                    key={id}
                    onClick={() => onRowClick?.(item)}
                    className={`group transition-colors hover:bg-indigo-50/40 ${
                      isSelected ? 'bg-indigo-50' : ''
                    } ${onRowClick ? 'cursor-pointer' : ''}`}
                  >
                    {onSelectRow && (
                      <td
                        className="px-5 py-4 text-center"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={(e) => onSelectRow(id, e.target.checked)}
                          className="h-4 w-4 rounded-md border-slate-300 bg-white text-[#4361ee] focus:ring-[#4361ee] transition cursor-pointer"
                          aria-label={`Select row ${id}`}
                        />
                      </td>
                    )}

                    {columns.map((col) => {
                      const cellContent = col.cell
                        ? col.cell(item)
                        : col.accessorKey
                        ? (item as any)[col.accessorKey]
                        : null;

                      return (
                        <td
                          key={col.id}
                          className={`px-4 py-3.5 whitespace-nowrap ${col.className || ''}`}
                        >
                          {cellContent ?? '—'}
                        </td>
                      );
                    })}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
