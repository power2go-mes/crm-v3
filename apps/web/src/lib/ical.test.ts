import { describe, expect, it } from 'vitest';
import { escapeIcalText } from './ical';

describe('escapeIcalText', () => {
  it('escapes control characters and iCalendar delimiters', () => {
    expect(escapeIcalText('Summary\r\nATTENDEE:attacker@example.com,semi;slash\\'))
      .toBe('Summary\\nATTENDEE:attacker@example.com\\,semi\\;slash\\\\');
  });
});
