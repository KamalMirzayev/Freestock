import { describe, expect, it } from 'vitest';
import { buildSoftlineXml, parseSoftlineResponse, toSoftlineMsisdn } from './sms.service';

describe('softline', () => {
  it('normalises numbers', () => {
    expect(toSoftlineMsisdn('+994 50 555 12 34')).toBe('505551234');
    expect(toSoftlineMsisdn('050-555-12-34')).toBe('505551234');
    expect(() => toSoftlineMsisdn('12345')).toThrow();
  });
  it('escapes xml', () => {
    expect(buildSoftlineXml('u', 'k"<', 'S', '505551234', 'Kod: 1 & 2')).toContain('pwd="k&quot;&lt;"');
  });
  it('parses responses', () => {
    expect(parseSoftlineResponse('<STATUS res="100" restxt="OK"/>').ok).toBe(true);
    expect(parseSoftlineResponse('<STATUS res="60" restxt="x"/>')).toMatchObject({ ok: false, code: '60' });
  });
});
