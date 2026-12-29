import type { SafetyContactResponse, SafetyShareResponse } from '@runsphere/contracts';

const clock = (iso: string): string => {
  const date = new Date(iso);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};

/**
 * One running share as its sharer sees it on Safety. The list comes from the
 * server, so it is there however the screen was reached (review, 2026-12-07).
 */
export const activeShareLabel = (
  share: SafetyShareResponse,
  contacts: readonly SafetyContactResponse[]
): string => {
  const contact = contacts.find((candidate) => candidate.id === share.safetyContactId);
  return `One run with ${contact?.email ?? 'your contact'} · Ends by ${clock(share.expiresAt)}`;
};

/** Newest first, without the one that was just stopped or a duplicate of a new one. */
export const withShare = (
  shares: readonly SafetyShareResponse[],
  share: SafetyShareResponse
): readonly SafetyShareResponse[] => [share, ...shares.filter((item) => item.id !== share.id)];
