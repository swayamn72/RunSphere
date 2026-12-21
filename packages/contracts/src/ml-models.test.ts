import { Value } from '@sinclair/typebox/value';
import { describe, expect, it } from 'vitest';
import { StaffMlModelPromoteRequestSchema } from './index.js';

describe('promoting an ML model', () => {
  it('needs a reason with something in it, and nothing else', () => {
    const check = (value: unknown) => Value.Check(StaffMlModelPromoteRequestSchema, value);
    expect(check({ note: 'Better holdout' })).toBe(true);
    for (const value of [{}, { note: '' }, { note: ' \n' }, { note: 'x'.repeat(501) }])
      expect(check(value)).toBe(false);
    expect(check({ note: 'ok', kind: 'anticheat' })).toBe(false);
  });
});
