import * as SecureStore from 'expo-secure-store';
import { initialSetupDraft, type SetupDraft, type SignupDraft } from './onboarding';

let lastWrite = Promise.resolve();
const enqueue = (write: () => Promise<void>) => {
  const result = lastWrite.then(write);
  lastWrite = result.catch(() => undefined);
  return result;
};

const draftKey = 'runsphere.onboarding.draft';

export const onboardingDraft = {
  async read(): Promise<SignupDraft | undefined> {
    const raw = await SecureStore.getItemAsync(draftKey);
    if (!raw) return undefined;
    const draft = JSON.parse(raw) as Partial<SignupDraft> | null;
    if (
      draft &&
      (draft.page === 'name' || draft.page === 'handle' || draft.page === 'details') &&
      typeof draft.email === 'string' &&
      typeof draft.name === 'string' &&
      typeof draft.username === 'string'
    ) {
      return {
        page: draft.page,
        email: draft.email,
        name: draft.name,
        username: draft.username,
        ...(typeof draft.googleAccountId === 'string'
          ? { googleAccountId: draft.googleAccountId }
          : {})
      };
    }
    return undefined;
  },
  async write(draft: SignupDraft) {
    await enqueue(() => SecureStore.setItemAsync(draftKey, JSON.stringify(draft)));
  },
  async clear() {
    await enqueue(() => SecureStore.deleteItemAsync(draftKey));
  }
};

const pendingKey = (accountId: string) => `runsphere.onboarding.pending.${accountId}`;

export const onboardingPending = {
  async read(accountId: string): Promise<SetupDraft | undefined> {
    const raw = await SecureStore.getItemAsync(pendingKey(accountId));
    if (!raw) return undefined;
    const draft = JSON.parse(raw) as SetupDraft | null;
    const audiences = ['everyone', 'friends', 'only_me'];
    if (
      draft &&
      ['photo', 'permissions', 'profile', 'runs'].includes(draft.page) &&
      audiences.includes(draft.audience) &&
      audiences.includes(draft.runsAudience) &&
      typeof draft.trimStartFinish === 'boolean'
    )
      return draft;
    return initialSetupDraft;
  },
  async write(accountId: string, draft: SetupDraft = initialSetupDraft) {
    await enqueue(() => SecureStore.setItemAsync(pendingKey(accountId), JSON.stringify(draft)));
  },
  async clear(accountId: string) {
    await enqueue(() => SecureStore.deleteItemAsync(pendingKey(accountId)));
  }
};
