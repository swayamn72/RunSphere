import { describe, expect, it, vi } from 'vitest';
import { clearAccountData } from './account-cleanup.js';

describe('account cleanup', () => {
  it('wipes the queue, secure tokens, push registration and recorder after deletion', async () => {
    const queue = { clear: vi.fn().mockResolvedValue(undefined) };
    const auth = { clear: vi.fn().mockResolvedValue(undefined) };
    const push = {
      read: vi.fn().mockResolvedValue(undefined),
      save: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn().mockResolvedValue(undefined)
    };
    const recorder = { clear: vi.fn().mockResolvedValue(undefined) };
    await clearAccountData(queue, auth, push, recorder);
    expect(queue.clear).toHaveBeenCalledOnce();
    expect(auth.clear).toHaveBeenCalledOnce();
    expect(push.clear).toHaveBeenCalledOnce();
    expect(recorder.clear).toHaveBeenCalledOnce();
  });
});
