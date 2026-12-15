import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTIVITY_FINALIZED_CHANNEL } from '@runsphere/application/activity';
import { createWakeSignal, startActivityListener, type WakeSignal } from './activity-wake.js';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const flush = () => vi.advanceTimersByTimeAsync(0);

/** Resolves a wait and records when, in fake-timer ms from the start. */
const timed = (wake: WakeSignal, ms: number) => {
  const start = Date.now();
  const state = { doneAt: undefined as number | undefined };
  void wake.wait(ms).then(() => {
    state.doneAt = Date.now() - start;
  });
  return state;
};

describe('wake signal', () => {
  it('ends an idle wait as soon as a signal arrives', async () => {
    const wake = createWakeSignal();
    const waiting = timed(wake, 5_000);
    await vi.advanceTimersByTimeAsync(100);
    expect(waiting.doneAt).toBeUndefined();
    wake.notify();
    await flush();
    expect(waiting.doneAt).toBe(100);
  });

  it('falls back to the poll interval with no signal', async () => {
    const wake = createWakeSignal();
    const waiting = timed(wake, 5_000);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(waiting.doneAt).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(waiting.doneAt).toBe(5_000);
  });

  it('keeps a signal sent during a drain, so the next wait returns at once', async () => {
    const wake = createWakeSignal();
    wake.notify();
    const next = timed(wake, 5_000);
    await flush();
    expect(next.doneAt).toBe(0);
  });

  it('coalesces many signals into one wake', async () => {
    const wake = createWakeSignal();
    wake.notify();
    wake.notify();
    wake.notify();
    const first = timed(wake, 5_000);
    await flush();
    expect(first.doneAt).toBe(0);
    const second = timed(wake, 5_000);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(second.doneAt).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(second.doneAt).toBe(5_000);
  });

  it('does not carry a signal that ended a wait into the next one', async () => {
    const wake = createWakeSignal();
    const first = timed(wake, 5_000);
    wake.notify();
    await flush();
    expect(first.doneAt).toBe(0);
    const second = timed(wake, 5_000);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(second.doneAt).toBeUndefined();
  });
});

class FakeClient extends EventEmitter {
  query = vi.fn(async () => ({ rows: [] }));
  release = vi.fn();
}

const setup = (connectImpl?: () => Promise<FakeClient>) => {
  const clients: FakeClient[] = [];
  const connect = vi.fn(
    connectImpl ??
      (async () => {
        const client = new FakeClient();
        clients.push(client);
        return client;
      })
  );
  const wake = { notify: vi.fn(), wait: vi.fn() };
  const logger = { info: vi.fn(), error: vi.fn() };
  const listener = startActivityListener({ connect: connect as never }, wake, logger);
  return { clients, connect, wake, logger, listener };
};

/** A driver message that must never reach the log; only the code may. */
const lostConnection = () =>
  Object.assign(new Error('connection terminated: sensitive details'), { code: '57P01' });

describe('activity listener', () => {
  it('listens on the fixed channel and wakes once when ready', async () => {
    const { clients, wake } = setup();
    await flush();
    expect(clients).toHaveLength(1);
    expect(clients[0]!.query).toHaveBeenCalledWith(`LISTEN ${ACTIVITY_FINALIZED_CHANNEL}`);
    expect(wake.notify).toHaveBeenCalledTimes(1);
  });

  it('wakes on its channel and ignores others', async () => {
    const { clients, wake } = setup();
    await flush();
    wake.notify.mockClear();
    clients[0]!.emit('notification', { channel: 'some_other_channel' });
    expect(wake.notify).not.toHaveBeenCalled();
    clients[0]!.emit('notification', { channel: ACTIVITY_FINALIZED_CHANNEL, payload: '' });
    expect(wake.notify).toHaveBeenCalledTimes(1);
  });

  it('destroys a failed client once and reconnects after the backoff, logging only the code', async () => {
    const { clients, connect, logger, wake } = setup();
    await flush();
    const first = clients[0]!;
    first.emit('error', lostConnection());
    first.emit('error', lostConnection());
    first.emit('end');
    expect(first.release).toHaveBeenCalledTimes(1);
    expect(first.release).toHaveBeenCalledWith(true);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith('worker.activity_listener_lost', { code: '57P01' });
    // Notifications from the dead client no longer wake anything.
    wake.notify.mockClear();
    first.emit('notification', { channel: ACTIVITY_FINALIZED_CHANNEL });
    expect(wake.notify).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(999);
    expect(connect).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(connect).toHaveBeenCalledTimes(2);
    // A fresh LISTEN wakes the worker, covering runs finalized while it was down.
    expect(wake.notify).toHaveBeenCalledTimes(1);
  });

  it('backs off up to the cap and resets after a successful LISTEN', async () => {
    let failures = 3;
    const clients: FakeClient[] = [];
    const { connect, listener } = setup(async () => {
      if (failures > 0) {
        failures -= 1;
        throw lostConnection();
      }
      const client = new FakeClient();
      clients.push(client);
      return client;
    });
    await flush();
    expect(connect).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(connect).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(connect).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(connect).toHaveBeenCalledTimes(4);
    expect(clients).toHaveLength(1);

    clients[0]!.emit('end');
    await vi.advanceTimersByTimeAsync(999);
    expect(connect).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(1);
    expect(connect).toHaveBeenCalledTimes(5);
    listener.stop();
  });

  it('caps the backoff at the maximum', async () => {
    const { connect } = setup(async () => {
      throw lostConnection();
    });
    await flush();
    await vi.advanceTimersByTimeAsync(1_000 + 2_000 + 4_000 + 8_000 + 16_000);
    expect(connect).toHaveBeenCalledTimes(6);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(connect).toHaveBeenCalledTimes(6);
    await vi.advanceTimersByTimeAsync(1);
    expect(connect).toHaveBeenCalledTimes(7);
  });

  it('destroys the client and retries when LISTEN fails', async () => {
    const failing = new FakeClient();
    failing.query.mockRejectedValueOnce(lostConnection());
    let calls = 0;
    const { connect, wake } = setup(async () => {
      calls += 1;
      return calls === 1 ? failing : new FakeClient();
    });
    await flush();
    expect(failing.release).toHaveBeenCalledWith(true);
    expect(wake.notify).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(connect).toHaveBeenCalledTimes(2);
    expect(wake.notify).toHaveBeenCalledTimes(1);
  });

  it('stops cleanly: destroys the client and never reconnects', async () => {
    const { clients, connect, listener, logger } = setup();
    await flush();
    listener.stop();
    listener.stop();
    expect(clients[0]!.release).toHaveBeenCalledTimes(1);
    expect(clients[0]!.release).toHaveBeenCalledWith(true);
    clients[0]!.emit('error', lostConnection());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('cancels a pending reconnect on stop', async () => {
    const { clients, connect, listener } = setup();
    await flush();
    clients[0]!.emit('error', lostConnection());
    listener.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('destroys a client whose connect finishes after stop, without listening', async () => {
    let finish: (client: FakeClient) => void = () => undefined;
    const late = new FakeClient();
    const { connect, listener, wake } = setup(
      () => new Promise<FakeClient>((resolve) => (finish = resolve))
    );
    await flush();
    listener.stop();
    finish(late);
    await flush();
    expect(late.release).toHaveBeenCalledWith(true);
    expect(late.query).not.toHaveBeenCalled();
    expect(wake.notify).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(connect).toHaveBeenCalledTimes(1);
  });
});
