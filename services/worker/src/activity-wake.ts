import { ACTIVITY_FINALIZED_CHANNEL } from '@runsphere/application/activity';
import type { Database } from '@runsphere/db';
import type { Logger } from '@runsphere/observability';

const minRetryMs = 1_000;
const maxRetryMs = 30_000;

/**
 * A coalescing wake-up latch. Any number of `notify` calls collapse into one
 * wake. A notify with nobody waiting (the worker is draining) stays pending,
 * so the next `wait` returns at once: a run finalized mid-drain is never left
 * for the poll.
 */
export interface WakeSignal {
  notify(): void;
  /** Resolves after `ms`, or earlier on a signal. */
  wait(ms: number): Promise<void>;
}

export const createWakeSignal = (): WakeSignal => {
  let pending = false;
  let waiter: (() => void) | undefined;
  return {
    notify() {
      if (waiter) waiter();
      else pending = true;
    },
    wait(ms) {
      if (pending) {
        pending = false;
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        const finish = () => {
          clearTimeout(timer);
          waiter = undefined;
          resolve();
        };
        const timer = setTimeout(finish, ms);
        waiter = finish;
      });
    }
  };
};

type ListenClient = Awaited<ReturnType<Database['connect']>>;

/** The code only, as the pool's idle-error log: a driver message can quote data. */
const errorFields = (error: unknown): Record<string, unknown> => {
  const code = (error as { code?: unknown } | null)?.code;
  return { code: typeof code === 'string' ? code : null };
};

/**
 * Hold one dedicated connection in `LISTEN` and wake the worker on each
 * signal. The client is always destroyed, never returned to the pool, because
 * a pooled client still in `LISTEN` would keep receiving signals. Any failure
 * (connect, `LISTEN`, a dropped connection) reconnects after a backoff that
 * doubles up to `maxRetryMs`; every successful `LISTEN` wakes the worker once,
 * covering anything finalized while the listener was down.
 */
export const startActivityListener = (
  db: Pick<Database, 'connect'>,
  wake: WakeSignal,
  logger: Logger
) => {
  let stopped = false;
  let retryDelay = minRetryMs;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let closeCurrent: (() => void) | undefined;

  const scheduleRetry = () => {
    if (stopped || retryTimer) return;
    const delay = retryDelay;
    retryDelay = Math.min(retryDelay * 2, maxRetryMs);
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      void open();
    }, delay);
  };

  const open = async (): Promise<void> => {
    if (stopped) return;
    let client: ListenClient;
    try {
      client = await db.connect();
    } catch (error) {
      if (!stopped) logger.error('worker.activity_listener_failed', errorFields(error));
      scheduleRetry();
      return;
    }
    if (stopped) {
      client.on('error', () => undefined);
      client.release(true);
      return;
    }

    let released = false;
    const onNotification = (message: { channel: string }) => {
      if (message.channel === ACTIVITY_FINALIZED_CHANNEL) wake.notify();
    };
    const onError = (error: Error) => drop(true, error);
    const onEnd = () => drop(true);
    const drop = (retry: boolean, error?: unknown) => {
      if (released) return;
      released = true;
      if (closeCurrent === close) closeCurrent = undefined;
      client.off('notification', onNotification);
      client.off('end', onEnd);
      // `onError` stays attached: a destroyed socket can still emit 'error',
      // and an unhandled one would end the worker. `released` makes it a no-op.
      client.release(true);
      if (retry && !stopped) {
        logger.error('worker.activity_listener_lost', errorFields(error));
        scheduleRetry();
      }
    };
    const close = () => drop(false);

    // Handlers before LISTEN: a checked-out client has no pool error handler.
    client.on('error', onError);
    client.on('end', onEnd);
    client.on('notification', onNotification);
    closeCurrent = close;
    try {
      await client.query(`LISTEN ${ACTIVITY_FINALIZED_CHANNEL}`);
    } catch (error) {
      drop(true, error);
      return;
    }
    if (released) return;
    retryDelay = minRetryMs;
    logger.info('worker.activity_listener_ready');
    wake.notify();
  };

  void open();

  return {
    stop() {
      stopped = true;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = undefined;
      closeCurrent?.();
    }
  };
};
