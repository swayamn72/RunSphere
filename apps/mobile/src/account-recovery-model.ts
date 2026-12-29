/**
 * A recorder recovery can finish after sign-in has changed. Only the newest
 * attempt for the still-current account may enter the run flow.
 */
export const acceptsAccountRecovery = ({
  attempt,
  newestAttempt,
  capturedGeneration,
  currentGeneration,
  capturedAccountId,
  currentAccountId
}: {
  attempt: number;
  newestAttempt: number;
  capturedGeneration: number;
  currentGeneration: number;
  capturedAccountId: string;
  currentAccountId: string;
}): boolean =>
  attempt === newestAttempt &&
  capturedGeneration === currentGeneration &&
  capturedAccountId === currentAccountId;

/** Do not reveal a new-run surface while a completed sign-in lacks its account scope. */
export const accountRecoveryPending = (
  onboardingComplete: boolean,
  accountId: string | undefined
): boolean => onboardingComplete && !accountId;
