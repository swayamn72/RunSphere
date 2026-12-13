import { describe, expect, it } from 'vitest';
import { ghostRaceHint } from './run-mode-model';

const rival = { owner: { isSelf: false }, ghostAvailable: true };
const mine = { owner: { isSelf: true }, ghostAvailable: true };
const closed = { owner: { isSelf: false }, ghostAvailable: false };

describe('ghost race hints', () => {
  it('says what to tap on the map, or why there is nothing to tap', () => {
    expect(ghostRaceHint([rival], 2)).toBe('Tap a rival’s ground to race it.');
    expect(ghostRaceHint([rival], undefined)).toBe('Tap a rival’s ground to race it.');
    expect(ghostRaceHint([rival], 0)).toMatch(/No ghost races left this hour/);
    expect(ghostRaceHint([], 3)).toMatch(/No rival ground to race here/);
    // Your own ground and ground whose holder turned races off can't be raced.
    expect(ghostRaceHint([mine, closed], 3)).toMatch(/No rival ground to race here/);
  });
});
