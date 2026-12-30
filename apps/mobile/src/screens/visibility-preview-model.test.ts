import { describe, expect, it } from 'vitest';
import { runsCappedNote, runsReach } from './visibility-preview-model';

describe('what others see', () => {
  it('never shows runs to more people than can open the profile', () => {
    expect(runsReach('everyone', 'everyone')).toBe('everyone');
    expect(runsReach('everyone', 'friends')).toBe('friends');
    expect(runsReach('friends', 'everyone')).toBe('friends');
    expect(runsReach('only_me', 'everyone')).toBe('only_me');
    expect(runsReach('friends', 'only_me')).toBe('only_me');
  });

  it('says so only when the profile choice hides more than was asked', () => {
    expect(runsCappedNote('everyone', 'friends')).toBeUndefined();
    expect(runsCappedNote('friends', 'friends')).toBeUndefined();
    expect(runsCappedNote('only_me', 'friends')).toContain('only you');
    expect(runsCappedNote('friends', 'everyone')).toContain('only they');
  });
});
