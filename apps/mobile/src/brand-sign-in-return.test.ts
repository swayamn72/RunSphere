import { describe, expect, it, vi } from 'vitest';
import { brandReturnFromUrl, createBrandReturnInbox } from './brand-sign-in-return';

describe('a watch-brand sign-in coming back (ADR-0020 5c)', () => {
  it('reads the brand, state and code from the link the API sends', () => {
    expect(brandReturnFromUrl('runsphere://wearables/polar?state=s-1&code=abc%2F1')).toEqual({
      provider: 'polar',
      state: 's-1',
      code: 'abc/1'
    });
  });

  it('keeps the runner’s no', () => {
    expect(brandReturnFromUrl('runsphere://wearables/polar?state=s-1&error=access_denied')).toEqual(
      { provider: 'polar', state: 's-1', error: 'access_denied' }
    );
  });

  it('ignores other links, unknown brands, and answers without a state', () => {
    expect(brandReturnFromUrl('runsphere://invite/abcdefghijklmnopqrstu')).toBeUndefined();
    expect(brandReturnFromUrl('runsphere://wearables/strava?state=s&code=c')).toBeUndefined();
    expect(brandReturnFromUrl('runsphere://wearables/polar?code=c')).toBeUndefined();
    expect(brandReturnFromUrl('runsphere://wearables/polar?state=%E0%A4')).toBeUndefined();
    expect(brandReturnFromUrl(null)).toBeUndefined();
  });

  it('holds one answer until the screen takes it, and tells it one came', () => {
    const inbox = createBrandReturnInbox();
    const listener = vi.fn();
    const stop = inbox.subscribe(listener);
    inbox.put({ provider: 'polar', state: 's', code: 'c' });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(inbox.take()).toEqual({ provider: 'polar', state: 's', code: 'c' });
    expect(inbox.take()).toBeUndefined();
    stop();
    inbox.put({ provider: 'polar', state: 't' });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
