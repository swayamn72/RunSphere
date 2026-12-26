import { describe, expect, it } from 'vitest';
import {
  avatarKeyFor,
  crewCharacterMeta,
  crewCharacters,
  crewForAvatar,
  crewPresentation,
  guideCharacters,
  pickedCrew
} from './crew.js';

describe('crew', () => {
  it('has six members, each with a name and a line', () => {
    expect(crewCharacters).toEqual(['rho', 'mira', 'coda', 'bram', 'zuri', 'kavi']);
    for (const character of crewCharacters) {
      expect(crewCharacterMeta[character].name).not.toBe('');
      expect(crewCharacterMeta[character].role).not.toBe('');
    }
  });

  it('saves a pick and reads the same mascot back', () => {
    for (const character of crewCharacters) {
      expect(pickedCrew(avatarKeyFor(character))).toBe(character);
      expect(crewForAvatar(avatarKeyFor(character))).toBe(character);
    }
  });

  it('reads initials, older keys and unknown mascots as no pick', () => {
    for (const key of [avatarKeyFor(undefined), 'orbit-04', 'crew-', 'crew-newer', undefined])
      expect(pickedCrew(key)).toBeUndefined();
  });

  it('gives a runner without a pick the same guide every time', () => {
    expect(crewForAvatar('orbit-04')).toBe(crewForAvatar('orbit-04'));
    expect(guideCharacters).toContain(crewForAvatar('orbit-04'));
  });

  it('reads out only meaningful labels, and rejects authority or rewards', () => {
    expect(crewPresentation({ mode: 'decorative' }).accessible).toBe(false);
    const label = 'Mira is looking for the next checkpoint.';
    expect(crewPresentation({ mode: 'meaningful', label })).toEqual({
      accessible: true,
      accessibilityLabel: label
    });
    expect(() =>
      crewPresentation({ mode: 'meaningful', label: 'Coda says you earned a reward.' })
    ).toThrow('cannot claim authority');
  });
});
