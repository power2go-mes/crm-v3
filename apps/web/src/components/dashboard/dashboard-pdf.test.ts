import { describe, expect, it } from 'vitest';
import { dashboardPdf } from './dashboard-pdf';

describe('Dashboard PDF export', () => {
  it('produces a paginated PDF for the current widget order and table content', () => {
    const lines = Array.from({ length: 80 }, (_, index) => `Record ${index + 1}`);
    const pdf = dashboardPdf(
      'Last 30 Days',
      [{ title: 'Total Leads', value: 8 }],
      [
        { id: 'first', title: 'Open Leads', kind: 'table', status: 'ready', data: [] },
        { id: 'second', title: 'Accounts', kind: 'pie', status: 'empty', data: [] },
      ],
      new Map(),
      new Map([['first', lines]])
    );

    expect(pdf.getNumberOfPages()).toBeGreaterThan(3);
    const bytes = new Uint8Array(pdf.output('arraybuffer'));
    expect(new TextDecoder().decode(bytes.slice(0, 8))).toContain('%PDF');
    expect(bytes.length).toBeGreaterThan(1000);
  });

  it('rejects exporting a table before its data is registered', () => {
    expect(() => dashboardPdf('All Time', [], [
      { id: 'leads', title: 'Leads', kind: 'table', status: 'ready', data: [] },
    ], new Map(), new Map())).toThrow('Table is not ready');
  });
});
