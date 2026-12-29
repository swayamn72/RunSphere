import { describe, expect, it } from 'vitest';
import { ApiFailure } from '../api-client';
import {
  acceptFailureMessage,
  invitationRowLabel,
  inviteFailureMessage,
  sentInvitationStatus
} from './safety-invitations-model';

const ID = '00000000-0000-4000-8000-000000000001';

describe('safety contact invitations', () => {
  it('names who asked by display name and handle, never by email', () => {
    const label = invitationRowLabel({
      id: ID,
      inviterDisplayName: 'Maya',
      inviterUsername: 'maya_runs',
      invitedAt: '2026-12-06T05:00:00.000Z'
    });
    expect(label).toEqual({
      title: 'Maya wants you as their safety contact',
      detail: '@maya_runs'
    });
  });

  it('tells the sender to wait rather than offering to accept their own invite', () => {
    const contact = { id: ID, email: 'friend@example.test' };
    expect(sentInvitationStatus({ ...contact, status: 'pending' })).toBe(
      'Waiting for them to accept'
    );
    expect(sentInvitationStatus({ ...contact, status: 'accepted' })).toMatch(/share your runs/);
  });

  it('says an invitation has ended when the server refuses it', () => {
    expect(acceptFailureMessage(new ApiFailure(403, 'x'))).toBe('This invitation has ended.');
    expect(acceptFailureMessage(new ApiFailure(404, 'x'))).toBe('This invitation has ended.');
    expect(acceptFailureMessage(new ApiFailure(503, 'x'))).toMatch(/Try again/);
  });

  it('explains a refused invite by what the sender can do about it', () => {
    expect(inviteFailureMessage(new ApiFailure(403, 'x'))).toBe(
      'Confirm your email first, then invite them.'
    );
    expect(inviteFailureMessage(new ApiFailure(400, 'x'))).toBe(
      'Invite someone other than yourself.'
    );
    expect(inviteFailureMessage(new ApiFailure(409, 'x'))).toMatch(/invited them already/);
    expect(inviteFailureMessage(new Error('Verified, trusted accounts are required'))).not.toMatch(
      /trusted|Verified/
    );
  });
});
