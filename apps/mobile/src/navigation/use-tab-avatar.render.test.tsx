import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type { ProfileCache } from '../screens/profile-cache.js';
import type { Tab } from './types.js';
import { useTabAvatar } from './use-tab-avatar.js';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const cacheWith = (load: () => Promise<unknown>) =>
  ({ profile: { load } }) as unknown as ProfileCache;

describe('the Profile tab picture', () => {
  it('follows a new pick on the next tab change, and clears on sign-out', async () => {
    let avatarKey = 'crew-rho';
    const cache = cacheWith(async () => ({ cosmetic: { avatarKey } }));
    let seen: string | undefined;
    const Probe = ({ tab, from }: { tab: Tab; from: ProfileCache | undefined }) => {
      seen = useTabAvatar(from, tab);
      return null;
    };
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<Probe tab="Home" from={cache} />);
    });
    expect(seen).toBe('crew-rho');
    avatarKey = 'crew-zuri';
    await act(async () => renderer.update(<Probe tab="Profile" from={cache} />));
    expect(seen).toBe('crew-zuri');
    await act(async () => renderer.update(<Probe tab="Home" from={undefined} />));
    expect(seen).toBeUndefined();
  });

  it('stays on the plain icon when the profile can’t be read', async () => {
    const load = vi.fn(async () => Promise.reject(new Error('offline')));
    let seen: string | undefined = 'unset';
    const Probe = () => {
      seen = useTabAvatar(cacheWith(load), 'Home');
      return null;
    };
    const cached = <Probe />;
    await act(async () => {
      create(cached);
    });
    expect(seen).toBeUndefined();
  });
});
