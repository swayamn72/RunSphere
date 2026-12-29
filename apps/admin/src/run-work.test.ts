import { describe, expect, it } from 'vitest';
import { SessionEndedError } from './api.js';
import { createRunner } from './run-work.js';

const console = () => {
  const shown: Record<string, unknown> = {};
  const set = (key: string) => (value: unknown) => void (shown[key] = value);
  const runner = createRunner({
    setBusy: set('busy'),
    setNotice: set('notice'),
    setActionError: set('actionError'),
    setLoadError: set('loadError'),
    onSessionEnded: set('ended')
  });
  return { shown, ...runner };
};

const held = () => {
  let settle!: { resolve: () => void; reject: (reason: Error) => void };
  const work = new Promise<void>((resolve, reject) => (settle = { resolve, reject }));
  return { work: () => work, ...settle };
};
const fail = (message: string) => async () => {
  throw new Error(message);
};

describe('running work in the console', () => {
  it('keeps a refusal on screen while the queue is read again', async () => {
    const { shown, run } = console();
    expect(await run(fail('That report is already resolved'), 'Report dismissed.')).toBe(false);
    await run(async () => undefined);
    expect(shown.actionError).toBe('That report is already resolved');
    expect(shown.notice).toBeUndefined();
    // The next action answers for itself.
    await run(async () => undefined, 'Report dismissed.');
    expect(shown).toMatchObject({ actionError: undefined, notice: 'Report dismissed.' });
  });

  it('still says an action worked when the reload after it fails', async () => {
    const { shown, run } = console();
    await run(async () => undefined, 'Sanction issued.');
    await run(fail('Service unavailable'));
    expect(shown).toMatchObject({ notice: 'Sanction issued.', loadError: 'Service unavailable' });
  });

  it('stays busy until everything in flight has finished', async () => {
    const { shown, run } = console();
    const slow = held();
    const pending = run(slow.work);
    await run(async () => undefined);
    expect(shown.busy).toBe(true);
    slow.resolve();
    await pending;
    expect(shown.busy).toBe(false);
  });

  it('drops a failed load from the area just left, but not how an action went', async () => {
    const { shown, run, enterArea } = console();
    const [load, action, current] = [held(), held(), held()];
    const left = [run(load.work), run(action.work, 'Saved.')];
    enterArea();
    const loading = run(current.work);
    load.reject(new Error('Old list failed'));
    action.reject(new Error('Not allowed'));
    await Promise.all(left);
    expect(shown).toMatchObject({ busy: true, loadError: undefined, actionError: 'Not allowed' });
    current.resolve();
    await loading;
    expect(shown.busy).toBe(false);
  });

  it('shows nothing from before a sign-out, and reports a session that ended', async () => {
    const { shown, run, endSession } = console();
    const late = held();
    const pending = run(late.work, 'Saved.');
    endSession();
    late.resolve();
    await pending;
    expect(shown).toMatchObject({ busy: false, notice: undefined });

    await run(async () => {
      throw new SessionEndedError();
    });
    expect(shown.ended).toBe('Your sign-in has ended. Sign in again.');
  });
});
