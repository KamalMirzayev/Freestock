import { describe, expect, it } from 'vitest';
import { ipAllowList } from './ip-allow';

describe('ipAllowList', () => {
  const allow = ipAllowList('10.0.0.0/8, 192.168.1.0/24, 203.0.113.7');
  it('matches subnets and single addresses', () => {
    expect(allow('10.20.30.40')).toBe(true);
    expect(allow('::ffff:192.168.1.15')).toBe(true);
    expect(allow('203.0.113.7')).toBe(true);
  });
  it('rejects others', () => {
    expect(allow('192.168.2.1')).toBe(false);
    expect(allow('8.8.8.8')).toBe(false);
    expect(allow('')).toBe(false);
  });
});
