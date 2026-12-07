import { describe, expect, it } from 'vitest';
import { createCsv } from './csv-download';

describe('CRM CSV output', () => {
  it('quotes delimiters, newlines, and double quotes', () => {
    expect(createCsv(['Name'], [['A, "B"\nC']])).toBe('"Name"\r\n"A, ""B""\nC"');
  });
  it('keeps spreadsheet formulas as text', () => {
    expect(createCsv(['Value'], [['=HYPERLINK("https://example.com")'], [' +SUM(1,2)']]))
      .toContain('"\'=HYPERLINK');
    expect(createCsv(['Value'], [['-123']])).toContain('"\'-123"');
  });
});
