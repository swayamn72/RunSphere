import { describe, expect, it, vi } from 'vitest';

const sheet = vi.hoisted(() => ({ show: vi.fn() }));
vi.mock('react-native', () => ({ ActionSheetIOS: { showActionSheetWithOptions: sheet.show } }));

const { openNativeChoices } = await import('./native-choices.ios');

describe('iPhone choices', () => {
  it('ticks the current choice and only reports a new one', () => {
    const onChoose = vi.fn();
    expect(
      openNativeChoices({
        title: 'Period',
        labels: ['A', 'B'],
        selected: 0,
        scheme: 'dark',
        onChoose
      })
    ).toBe(true);
    const [options, answer] = sheet.show.mock.calls[0]!;
    expect(options.options).toEqual(['✓ A', 'B', 'Cancel']);
    // The app can be dark on a light phone.
    expect(options.userInterfaceStyle).toBe('dark');
    answer(options.cancelButtonIndex);
    answer(0);
    expect(onChoose).not.toHaveBeenCalled();
    answer(1);
    expect(onChoose).toHaveBeenCalledWith(1);
  });
});
