import { describe, expect, it, vi } from 'vitest';
import { rhoPoses, type RhoPoseName } from '../crew-assets';

vi.mock('react-native', () => ({ StyleSheet: { create: <T>(styles: T) => styles } }));
vi.mock('react-native-reanimated', () => ({ default: {}, Easing: { inOut: () => 0, sin: 0 } }));
vi.mock('./SpeechBubble', () => ({ SpeechBubble: () => null }));
vi.mock('../theme/theme', () => ({}));

const { legsOver, rhoSizeFor } = await import('./SeatedRho.js');

describe('Rho on a card', () => {
  it('gets smaller on short phones, within limits', () => {
    expect(rhoSizeFor(844)).toBeGreaterThan(rhoSizeFor(700));
    expect(rhoSizeFor(480)).toBe(104);
    expect(rhoSizeFor(1200)).toBe(196);
  });

  it.each(Object.keys(rhoPoses) as RhoPoseName[])('fits above and over the edge as %s', (pose) => {
    const { scale, seat } = rhoPoses[pose];
    // Never so tall that he reaches the progress bars, nor so low that he covers the title.
    expect(scale * seat).toBeLessThan(0.83);
    expect(legsOver(100, pose)).toBeGreaterThan(0);
    expect(legsOver(100, pose)).toBeLessThan(26);
  });
});
