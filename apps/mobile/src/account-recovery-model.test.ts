import { describe, expect, it } from 'vitest';
import { acceptsAccountRecovery, accountRecoveryPending } from './account-recovery-model';

describe('account recording recovery', () => {
  it('rejects a late account A recovery after account B starts one', () => {
    expect(
      acceptsAccountRecovery({
        attempt: 1,
        newestAttempt: 2,
        capturedGeneration: 4,
        currentGeneration: 5,
        capturedAccountId: 'account-a',
        currentAccountId: 'account-b'
      })
    ).toBe(false);
    expect(
      acceptsAccountRecovery({
        attempt: 2,
        newestAttempt: 2,
        capturedGeneration: 5,
        currentGeneration: 5,
        capturedAccountId: 'account-b',
        currentAccountId: 'account-b'
      })
    ).toBe(true);
  });

  it('blocks new-run surfaces after onboarding until account recovery supplies a scope', () => {
    expect(accountRecoveryPending(true, undefined)).toBe(true);
    expect(accountRecoveryPending(true, 'account-b')).toBe(false);
    expect(accountRecoveryPending(false, undefined)).toBe(false);
  });
});
