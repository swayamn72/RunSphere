import type { SafetyContactResponse, SafetyInvitation } from '@runsphere/contracts';
import { ApiFailure } from '../api-client';
import { failureMessage } from '../failure-copy';

/**
 * Safety contact invitations, from both ends (review finding, 2026-12-06).
 *
 * The runner who sent one can only wait: accepting is the invited runner's to
 * do, from their own list. Before this, the sender's row offered "Accept
 * invite", which the server always refused, and the invited runner had no
 * list at all.
 */
export const invitationRowLabel = (
  invitation: SafetyInvitation
): { title: string; detail: string } => ({
  title: `${invitation.inviterDisplayName} wants you as their safety contact`,
  detail: `@${invitation.inviterUsername}`
});

/** What the sender sees on an invitation they sent. */
export const sentInvitationStatus = (contact: SafetyContactResponse): string =>
  contact.status === 'accepted'
    ? 'Accepted. You can share your runs with them.'
    : 'Waiting for them to accept';

/**
 * Accepting failed. A 403 or 404 means the invitation can't be accepted any
 * more (taken back, or the sender's account is gone), and trying again won't
 * change that.
 */
export const acceptFailureMessage = (error: unknown): string =>
  error instanceof ApiFailure && (error.status === 403 || error.status === 404)
    ? 'This invitation has ended.'
    : failureMessage(error, "Couldn't accept right now. Try again.");

/**
 * Inviting failed. Every refusal is about the sender: an address with no
 * account is invited like any other, so nothing here says whether one exists.
 */
export const inviteFailureMessage = (error: unknown): string => {
  if (error instanceof ApiFailure) {
    if (error.status === 403) return 'Confirm your email first, then invite them.';
    if (error.status === 400) return 'Invite someone other than yourself.';
    if (error.status === 409) return "You've invited them already, or you have 50 contacts.";
  }
  return failureMessage(error, "Couldn't send the invite. Try again.");
};
