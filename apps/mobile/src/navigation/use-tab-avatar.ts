import { useEffect, useState } from 'react';
import type { ProfileCache } from '../screens/profile-cache';
import type { Tab } from './types';

/**
 * The runner's picture for the Profile tab. It reads the cache Profile already
 * fills, and looks again on each tab change so a new pick shows up. Until it
 * loads, or if it can't, the bar shows the plain profile icon.
 */
export function useTabAvatar(
  cache: Pick<ProfileCache, 'profile'> | undefined,
  activeTab: Tab
): string | undefined {
  const [avatarKey, setAvatarKey] = useState<string>();
  useEffect(() => {
    if (!cache) {
      setAvatarKey(undefined);
      return;
    }
    let active = true;
    void cache.profile
      .load()
      .then((profile) => {
        if (active) setAvatarKey(profile?.cosmetic.avatarKey);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [cache, activeTab]);
  return avatarKey;
}
