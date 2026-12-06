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
 * Inviting failed. The 403 covers both "no account with that email" and "not
 * confirmed yet", and the copy covers both the same way, so it says nothing
 * about whether an address has an account.
 */
export const inviteFailureMessage = (error: unknown): string =>
  error instanceof ApiFailure && error.status === 403
    ? 'Ask them to join TURFR and confirm their email first.'
    : error instanceof ApiFailure && error.status === 409
      ? 'You already invited them.'
      : failureMessage(error, "Couldn't send the invite. Try again.");
