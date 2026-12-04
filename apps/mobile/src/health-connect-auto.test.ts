import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ AppState: { addEventListener: vi.fn() } }));
vi.mock('./account-on-phone', () => ({ healthConnectStore: {} }));

const { AUTO_SYNC_EVERY_MS, createThrottled } = await import('./health-connect-auto');

describe('getting watch runs on app open (ADR-0020 4c)', () => {
  it('runs at most once every 15 minutes, and a failure stays quiet', async () => {
    let clock = 0;
    const work = vi.fn(async () => {
      throw new Error('offline');
    });
    const trigger = createThrottled(work, AUTO_SYNC_EVERY_MS, () => clock);
    expect(trigger()).toBe(true);
    clock += AUTO_SYNC_EVERY_MS - 1;
    expect(trigger()).toBe(false);
    clock += 1;
    expect(trigger()).toBe(true);
    await Promise.resolve();
    expect(work).toHaveBeenCalledTimes(2);
  });
});
