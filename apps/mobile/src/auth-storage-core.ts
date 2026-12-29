export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
}

export interface StoredAuthSession extends AuthSession {
  generation: number;
}

export interface SecureKeyValueStore {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

/**
 * The whole session in one value. One write either lands or doesn't, so a
 * failure can never leave a new access token beside an old refresh token.
 */
const sessionKey = 'runsphere.auth.session';
// The earlier layout, one value each. Read only when the session key is
// missing (an install from before it), and removed on the next save or clear.
const accessTokenKey = 'runsphere.auth.access-token';
const refreshTokenKey = 'runsphere.auth.refresh-token';
const sessionMetadataKey = 'runsphere.auth.session-metadata';
const legacyKeys = [accessTokenKey, refreshTokenKey, sessionMetadataKey];

const parseSession = (raw: string): AuthSession | undefined => {
  try {
    const value = JSON.parse(raw) as Partial<AuthSession> | null;
    if (
      typeof value?.accessToken !== 'string' ||
      !value.accessToken ||
      typeof value.refreshToken !== 'string' ||
      !value.refreshToken ||
      typeof value.expiresInSeconds !== 'number'
    )
      return undefined;
    return {
      accessToken: value.accessToken,
      refreshToken: value.refreshToken,
      expiresInSeconds: value.expiresInSeconds
    };
  } catch {
    return undefined;
  }
};

export const createAuthStorage = (store: SecureKeyValueStore) => {
  let generation = 0;
  let signedOut = false;
  let pending = Promise.resolve();
  const enqueue = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = pending.then(operation);
    pending = result.then(
      () => {},
      () => {}
    );
    return result;
  };

  const read = () =>
    enqueue(async (): Promise<AuthSession | undefined> => {
      // A failed wipe must not hand the old credentials to a new request
      // while the app waits for a retry.
      if (signedOut) return undefined;
      const stored = await store.getItemAsync(sessionKey);
      // A signed-out tombstone must win even if deleting an old key failed.
      if (stored !== null) return parseSession(stored);

      const [accessToken, refreshToken, rawMetadata] = await Promise.all(
        legacyKeys.map((key) => store.getItemAsync(key))
      );
      if (!accessToken || !refreshToken || !rawMetadata) return undefined;
      let expiresInSeconds: unknown;
      try {
        expiresInSeconds = (JSON.parse(rawMetadata) as { expiresInSeconds?: unknown } | null)
          ?.expiresInSeconds;
      } catch {
        return undefined;
      }
      return typeof expiresInSeconds === 'number'
        ? { accessToken, refreshToken, expiresInSeconds }
        : undefined;
    });

  const removeLegacy = async (): Promise<void> => {
    // Best effort: the session key wins on read, so a leftover is harmless.
    await Promise.allSettled(legacyKeys.map((key) => store.deleteItemAsync(key)));
  };

  const write = async (session: AuthSession): Promise<void> => {
    await store.setItemAsync(
      sessionKey,
      JSON.stringify({
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
        expiresInSeconds: session.expiresInSeconds
      })
    );
    await removeLegacy();
  };

  return {
    read,
    async readCurrent(): Promise<StoredAuthSession | undefined> {
      const started = generation;
      const session = await read();
      return session && started === generation ? { ...session, generation: started } : undefined;
    },
    isCurrent(session: StoredAuthSession): boolean {
      return session.generation === generation;
    },
    save(session: AuthSession): Promise<void> {
      const started = ++generation;
      return enqueue(async () => {
        await write(session);
        if (generation === started) signedOut = false;
      });
    },
    // A rotation keeps the same sign-in generation. A pending save or clear
    // invalidates it before it can write to SecureStore.
    rotate(previous: StoredAuthSession, session: AuthSession): Promise<boolean> {
      return enqueue(async () => {
        if (previous.generation !== generation) return false;
        await write(session);
        return previous.generation === generation;
      });
    },
    clear(): Promise<void> {
      generation += 1;
      signedOut = true;
      return enqueue(async () => {
        // Keep an invalid canonical value instead of deleting it. Otherwise a
        // failed legacy-key deletion can resurrect old credentials on restart.
        await store.setItemAsync(sessionKey, 'null');
        if ((await store.getItemAsync(sessionKey)) !== 'null')
          throw new Error('Could not confirm session removal.');
        await removeLegacy();
      });
    }
  };
};

export type AuthStorage = ReturnType<typeof createAuthStorage>;
