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

  it('waits for every store before reporting that one failed', async () => {
    let finishRecorder!: () => void;
    const recorder = {
      clear: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            finishRecorder = resolve;
          })
      )
    };
    const auth = { clear: vi.fn().mockResolvedValue(undefined) };
    const push = {
      read: vi.fn(),
      save: vi.fn(),
      clear: vi.fn().mockRejectedValue(new Error('push store busy'))
    };
    const failed = vi.fn();
    const done = clearAccountData({ clear: vi.fn() }, auth, push, recorder).catch(failed);
    await vi.waitFor(() => {
      expect(push.clear).toHaveBeenCalledOnce();
      expect(recorder.clear).toHaveBeenCalledOnce();
    });
    expect(auth.clear).toHaveBeenCalledOnce();
    expect(failed).not.toHaveBeenCalled();
    finishRecorder();
    await done;
    expect(failed).toHaveBeenCalledWith(expect.objectContaining({ message: 'push store busy' }));
  });
});
