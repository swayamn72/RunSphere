import type { PreferenceStorage } from './theme/theme-preference-model';

/**
 * When the phone gives a small physical tap (docs/plans/motion-and-feel.md).
 * Deliberately few: a buzz on every touch is noise and costs battery on a run.
 *
 * - `confirm`: something you did worked and stays done (a save, a claim).
 * - `commit`: a held, weighty action went through (End run's hold).
 * - `select`: you moved between choices in a picker. Not for tabs or links.
 */
export type HapticMoment = 'confirm' | 'commit' | 'select';

/**
 * What each moment asks the OS for. On Android it is the system's own haptic
 * constant (`performHapticFeedback`), which follows the phone's "touch
 * feedback" switch by itself; iOS has no such switch and uses its feedback
 * generators.
 */
export type HapticCall =
  | { readonly kind: 'android'; readonly type: 'confirm' | 'long-press' | 'tick' }
  | { readonly kind: 'ios-notification'; readonly type: 'success' }
  | { readonly kind: 'ios-selection' }
  | { readonly kind: 'ios-impact'; readonly style: 'heavy' };

export const hapticCall = (moment: HapticMoment, os: string): HapticCall | undefined => {
  if (os === 'android')
    return {
      kind: 'android',
      type: moment === 'confirm' ? 'confirm' : moment === 'select' ? 'tick' : 'long-press'
    };
  if (os === 'ios' && moment === 'select') return { kind: 'ios-selection' };
  if (os === 'ios')
    return moment === 'confirm'
      ? { kind: 'ios-notification', type: 'success' }
      : { kind: 'ios-impact', style: 'heavy' };
  return undefined;
};

const KEY = 'turfr.haptics.v1';

export interface HapticsPreferenceStore {
  load(): Promise<boolean>;
  save(enabled: boolean): Promise<void>;
}

/**
 * On unless turned off, and a device setting like the theme. Anything missing
 * or unreadable means on: a setting must never be why the app misbehaves.
 */
export const createHapticsPreferenceStore = (
  storage: PreferenceStorage
): HapticsPreferenceStore => ({
  async load() {
    try {
      return (await storage.getItemAsync(KEY)) !== 'off';
    } catch {
      return true;
    }
  },
  async save(enabled) {
    await storage.setItemAsync(KEY, enabled ? 'on' : 'off');
  }
});
