import { describe, expect, it } from 'vitest';
import { APPEARANCE_OPTIONS, appearanceHint } from './appearance-model';

describe('appearance choices', () => {
  it('offers Light, Dark and Match phone, in that order', () => {
    expect(APPEARANCE_OPTIONS.map((option) => option.value)).toEqual(['light', 'dark', 'system']);
    expect(APPEARANCE_OPTIONS.map((option) => option.label)).toEqual([
      'Light',
      'Dark',
      'Match phone'
    ]);
  });

  it('says maps and the live run follow the pick, and when the phone decides', () => {
    for (const preference of ['light', 'dark', 'system'] as const) {
      expect(appearanceHint(preference)).toMatch(/live run/);
      expect(appearanceHint(preference)).not.toMatch(/stay dark/);
    }
    expect(appearanceHint('system')).toMatch(/follows your phone/);
  });
});
