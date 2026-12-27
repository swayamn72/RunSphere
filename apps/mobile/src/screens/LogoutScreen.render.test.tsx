import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { createSessionLogout } from '../logout-coordinator';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('react-native', () => ({ View: 'View' }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));
vi.mock('../components/primitives', () => ({ PrimaryButton: 'PrimaryButton' }));
vi.mock('../components/Text', () => ({ Text: 'Text' }));
vi.mock('../components/styles', () => ({ useAppStyles: () => ({}) }));
vi.mock('../theme/theme', () => ({
  useAppTheme: () => ({ tokens: { background: { canvas: 'canvas' } } })
}));

const { LogoutScreen } = await import('./LogoutScreen');

describe('sign-out screen', () => {
  it.each(['owner', null])(
    'only exits after the retry clears credentials (clear account %s)',
    async (target) => {
      const auth = {
        clear: vi.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValue(undefined)
      };
      const queue = { clear: vi.fn(), beginLogout: vi.fn(), completeLogout: vi.fn() };
      const clearAccount = vi.fn();
      const logout = createSessionLogout({
        auth,
        queue,
        clearAccount,
        api: { logout: vi.fn() },
        push: { revoke: vi.fn().mockRejectedValue(new Error('unavailable')) }
      });
      const complete = vi.fn();
      let view!: ReactTestRenderer;
      await act(async () => {
        view = create(
          <LogoutScreen start={logout.start} clearAccountId={target} onComplete={complete} />
        );
      });
      expect(complete).not.toHaveBeenCalled();
      expect(queue.completeLogout).not.toHaveBeenCalled();
      expect(view.root.findByProps({ accessibilityRole: 'alert' }).children).toContain(
        'Logout incomplete'
      );
      await act(async () => {
        view.root.findByProps({ label: 'Try again' }).props.onPress();
      });
      expect(queue.beginLogout.mock.calls).toEqual([[target], [target]]);
      expect(clearAccount).toHaveBeenCalledTimes(target === null ? 0 : 2);
      expect(queue.completeLogout).toHaveBeenCalledOnce();
      expect(complete).toHaveBeenCalledOnce();
      await act(async () => view.unmount());
    }
  );
});
